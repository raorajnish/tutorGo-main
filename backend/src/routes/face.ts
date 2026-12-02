import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/http.js";
import { authenticate, requireInstitute, requireModule, requireRoles } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { auditLog } from "../services/audit.js";
import { assertCanActOnLecture, deriveRoster } from "../lib/lectureShared.js";
import { getBlockingWindow } from "../lib/maintenance.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { todayDateOnly } from "../lib/dateOnly.js";
import { removePhotoAsset, signedPhotoUrl, storeProfilePhoto } from "../services/profilePhoto.js";
import sharp from "sharp";
import { analyzeFace, detectFaces, FaceEngineError, type FaceResult } from "../face/engine.js";
import { MATCH_MAX_YAW, decideMatch, median } from "../face/liveness.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { notify } from "../services/notify.js";
import {
  KIOSK_MARGIN,
  MODEL_VERSION,
  NOTICE_VERSION,
  alertAdmins,
  assertFaceStorageReady,
  invalidateFaceCache,
  getFaceConfig,
  identify,
  isFaceModuleActive,
  loadCandidates,
  packEmbedding,
  assertLivenessAction,
  challengeScope,
  issueChallenge,
  loadCandidatesForDuplicateCheck,
  unpackEmbedding,
  signFaceToken,
  signPinToken,
  readPinToken,
} from "../face/service.js";
import { cosine } from "../face/engine.js";

export const faceRouter = Router();

const MAX_BURST = 36;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: MAX_BURST, fields: 10 } });
const ADMINS = ["OWNER", "ADMIN"] as const;

function sha256(s: string) {
  return createHash("sha256").update(s).digest("hex");
}

function engineHttp(err: unknown): never {
  if (err instanceof FaceEngineError) {
    if (err.code === "ENGINE_UNAVAILABLE") throw new ApiError(503, "FACE_ENGINE_UNAVAILABLE", err.message);
    throw new ApiError(422, `FACE_${err.code}`, err.message);
  }
  throw err;
}

// ===========================================================================
// KIOSK (device-authenticated) — registered first so staff auth never sees it
// ===========================================================================

const kiosk = Router();
faceRouter.use("/kiosk", kiosk);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      kioskDevice?: { id: string; instituteId: string; name: string; mode: string };
    }
  }
}

kiosk.post(
  "/pair",
  rateLimit({ max: 10, windowMs: 15 * 60_000, keyPrefix: "kiosk-pair" }),
  validateBody(z.object({ code: z.string().min(6).max(20) })),
  async (req, res, next) => {
    try {
      const code = (req.body.code as string).trim().toUpperCase();
      const device = await prisma.kioskDevice.findFirst({
        where: { pairingHash: sha256(code), pairingExpiresAt: { gt: new Date() }, isActive: true },
        include: { institute: { select: { name: true } } },
      });
      if (!device) throw ApiError.badRequest("That pairing code is invalid or has expired.", "KIOSK_PAIR_INVALID");
      const secret = randomBytes(32).toString("hex");
      await prisma.kioskDevice.update({
        where: { id: device.id },
        data: { secretHash: sha256(secret), pairingHash: null, pairingExpiresAt: null, lastSeenAt: new Date() },
      });
      res.json({ deviceToken: `${device.id}.${secret}`, name: device.name, mode: device.mode, instituteName: device.institute.name });
    } catch (err) {
      next(err);
    }
  }
);

async function kioskAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization ?? "";
    const raw = header.startsWith("Device ") ? header.slice(7) : "";
    const [id, secret] = raw.split(".");
    if (!id || !secret) throw ApiError.unauthorized("Device is not paired", "KIOSK_UNPAIRED");
    const device = await prisma.kioskDevice.findUnique({ where: { id }, include: { institute: { select: { isActive: true, name: true } } } });
    const ok =
      device?.secretHash &&
      timingSafeEqual(Buffer.from(device.secretHash), Buffer.from(sha256(secret))) &&
      device.isActive &&
      device.institute.isActive;
    if (!device || !ok) throw ApiError.unauthorized("Device is not paired", "KIOSK_UNPAIRED");
    const blocking = await getBlockingWindow(device.instituteId);
    if (blocking) {
      throw new ApiError(503, "MAINTENANCE_ACTIVE", blocking.message || "Scheduled maintenance — scanning is paused. Please check back shortly.");
    }
    if (!(await isFaceModuleActive(device.instituteId))) throw new ApiError(403, "MODULE_DISABLED", "Face attendance is not enabled for this institute");
    const config = await getFaceConfig(device.instituteId);
    if (!config.kioskEnabled) throw new ApiError(403, "KIOSK_DISABLED", "Kiosk mode is turned off for this institute");
    if (!device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > 60_000) {
      await prisma.kioskDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
    }
    req.kioskDevice = { id: device.id, instituteId: device.instituteId, name: device.name, mode: device.mode };
    next();
  } catch (err) {
    next(err);
  }
}

kiosk.get("/status", kioskAuth, async (req, res, next) => {
  try {
    const d = req.kioskDevice!;
    const [config, inst] = await Promise.all([getFaceConfig(d.instituteId), prisma.institute.findUnique({ where: { id: d.instituteId }, select: { name: true } })]);
    res.json({ name: d.name, mode: d.mode, instituteName: inst?.name ?? "", studentFaceEnabled: config.studentFaceEnabled });
  } catch (err) {
    next(err);
  }
});

const nowMinutesIst = () => {
  const ist = new Date(Date.now() + 5.5 * 3_600_000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
};
const minutesOf = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();

// --- Exit PIN: stops anyone standing at the device from unpairing it --------

const pinLimiter = rateLimit({ max: 8, windowMs: 15 * 60_000, keyPrefix: "kiosk-pin" });

async function checkPin(deviceId: string, pin: unknown) {
  const dev = await prisma.kioskDevice.findUnique({ where: { id: deviceId }, select: { pinHash: true } });
  if (!dev?.pinHash) throw ApiError.badRequest("No exit PIN is set for this device. Set one in Settings → Face attendance.", "KIOSK_NO_PIN");
  if (typeof pin !== "string" || !(await verifyPassword(pin, dev.pinHash))) {
    throw ApiError.forbidden("Incorrect PIN", "KIOSK_PIN_INVALID");
  }
}

kiosk.post("/verify-pin", pinLimiter, kioskAuth, async (req, res, next) => {
  try {
    await checkPin(req.kioskDevice!.id, req.body?.pin);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

kiosk.post("/unpair", pinLimiter, kioskAuth, async (req, res, next) => {
  try {
    await checkPin(req.kioskDevice!.id, req.body?.pin);
    await prisma.kioskDevice.update({ where: { id: req.kioskDevice!.id }, data: { secretHash: null } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// --- Scan -------------------------------------------------------------------

type ActiveLecture = { id: string; start: number; end: number; subjectName: string };
const activeCache = new Map<string, { at: number; byStudent: Map<string, ActiveLecture[]>; any: boolean }>();
const ACTIVE_TTL_MS = 30_000;

/** Lectures running now (from 15 min before start to end) and who is on their rosters. Cached 30s per institute. */
async function activeLectures(instituteId: string) {
  const hit = activeCache.get(instituteId);
  if (hit && Date.now() - hit.at < ACTIVE_TTL_MS) return hit;
  const now = nowMinutesIst();
  const lectures = await prisma.lecture.findMany({
    where: { instituteId, date: todayDateOnly(), cancelledAt: null },
    include: { subject: { select: { name: true } } },
  });
  const active = lectures.filter((l) => now >= minutesOf(l.startTime) - 15 && now <= minutesOf(l.endTime));
  const byStudent = new Map<string, ActiveLecture[]>();
  for (const l of active) {
    const roster = await deriveRoster(l.batchId, l.date, l.subjectId);
    for (const st of roster) {
      const list = byStudent.get(st.id) ?? [];
      list.push({ id: l.id, start: minutesOf(l.startTime), end: minutesOf(l.endTime), subjectName: l.subject.name });
      byStudent.set(st.id, list);
    }
  }
  const entry = { at: Date.now(), byStudent, any: active.length > 0 };
  if (activeCache.size > 200) activeCache.delete(activeCache.keys().next().value!);
  activeCache.set(instituteId, entry);
  return entry;
}

/**
 * Kiosk events worth an audit row: unknown faces and failed liveness. Throttled per
 * device+reason (a person standing there shouldn't write a row per second);
 * repeats alert the admins.
 */
const lastKioskLog = new Map<string, number>();
const UNKNOWN_REASON = "unrecognised face at kiosk";
const SPOOF_REASON = "kiosk liveness check failed";
async function recordKioskEvent(instituteId: string, device: { id: string; name: string }, reason: string) {
  const k = `${device.id}:${reason}`;
  const last = lastKioskLog.get(k) ?? 0;
  if (Date.now() - last < 20_000) return;
  lastKioskLog.set(k, Date.now());
  if (lastKioskLog.size > 1000) lastKioskLog.delete(lastKioskLog.keys().next().value!);
  await prisma.faceCheck.create({ data: { instituteId, subject: "STUDENT", deviceId: device.id, result: "FAILED", reason } });
  const recent = await prisma.faceCheck.count({
    where: { instituteId, deviceId: device.id, result: "FAILED", reason, createdAt: { gt: new Date(Date.now() - 10 * 60_000) } },
  });
  const spoof = reason === SPOOF_REASON;
  if (recent >= (spoof ? 4 : 8)) {
    await alertAdmins(instituteId, `${spoof ? "spoof" : "unknown"}:${device.id}`, 60 * 60_000, {
      type: spoof ? "FACE_SPOOF_SUSPECTED" : "FACE_UNKNOWN_REPEATED",
      title: spoof ? `Possible spoofing at "${device.name}"` : `Repeated unrecognised faces at "${device.name}"`,
      body: spoof
        ? `${recent} failed liveness checks in the last 10 minutes. Someone may be holding up a photo or video of another person.`
        : `${recent} unrecognised scan attempts in the last 10 minutes. Someone may be trying to mark attendance for another person, or the camera needs attention.`,
      metadata: { deviceId: device.id },
    });
  }
}

const scanIpLimiter = rateLimit({ max: 600, windowMs: 60_000, keyPrefix: "kiosk-scan-ip" });
const scanDeviceLimiter = rateLimit({ max: 120, windowMs: 60_000, keyPrefix: "kiosk-scan", key: (req) => req.kioskDevice?.id });
const confirmDeviceLimiter = rateLimit({ max: 30, windowMs: 60_000, keyPrefix: "kiosk-confirm", key: (req) => req.kioskDevice?.id });
const KIOSK_MIN_CONFIRM_FRAMES = 8;

/**
 * Stage 1 (one frame, ~1/second): who is this? Never marks anything. A recognised
 * person gets a random liveness challenge; strangers get UNKNOWN straight away.
 */
const lastFallbackScan = new Map<string, number>();

kiosk.post("/scan", scanIpLimiter, kioskAuth, scanDeviceLimiter, upload.single("frame"), async (req, res, next) => {
  try {
    if (!req.file) throw ApiError.badRequest("No frame was uploaded.");
    const dev = req.kioskDevice!;
    const instituteId = dev.instituteId;
    const config = await getFaceConfig(instituteId);

    let face: FaceResult;
    try {
      face = await analyzeFace(req.file.buffer, config.detectScore);
    } catch (err) {
      if (err instanceof FaceEngineError && (err.code === "NO_FACE" || err.code === "MULTIPLE_FACES" || err.code === "INVALID_IMAGE")) {
        return void res.json({ status: err.code });
      }
      return engineHttp(err);
    }
    if (!face.quality.ok) return void res.json({ status: "LOW_QUALITY", hint: face.quality.issues[0] });
    if (Math.abs(face.quality.yaw) > MATCH_MAX_YAW) return void res.json({ status: "LOW_QUALITY", hint: "Look straight at the camera" });

    const wantStudents = config.studentFaceEnabled && (dev.mode === "STUDENT" || dev.mode === "BOTH");
    const wantFaculty = dev.mode === "FACULTY" || dev.mode === "BOTH";

    const active = wantStudents ? await activeLectures(instituteId) : null;
    const rosterCandidates = active && active.byStudent.size ? await loadCandidates(instituteId, { subject: "STUDENT", ids: [...active.byStudent.keys()] }) : [];
    const facultyCandidates = wantFaculty ? await loadCandidates(instituteId, { subject: "FACULTY" }) : [];

    const s = identify(face.embedding, rosterCandidates);
    const f = identify(face.embedding, facultyCandidates);
    const sOk = s.best && s.best.score >= config.threshold && s.best.score - s.second >= KIOSK_MARGIN;
    const fOk = f.best && f.best.score >= config.threshold && f.best.score - f.second >= KIOSK_MARGIN;

    if (!sOk && !fOk) {
      // Is this a known student who simply has no lecture running? Throttle the
      // full-institute fallback scan to once every 3s per device so unknown faces
      // don't trigger a full-pool 1:N match every second.
      if (wantStudents) {
        const nowMs = Date.now();
        const last = lastFallbackScan.get(dev.id) ?? 0;
        if (nowMs - last >= 3_000) {
          lastFallbackScan.set(dev.id, nowMs);
          if (lastFallbackScan.size > 500) lastFallbackScan.delete(lastFallbackScan.keys().next().value!);
          const activeIds = new Set(rosterCandidates.map((c) => c.id));
          const nonRoster = (await loadCandidates(instituteId, { subject: "STUDENT" })).filter((c) => !activeIds.has(c.id));
          const k = identify(face.embedding, nonRoster);
          if (k.best && k.best.score >= config.threshold && k.best.score - k.second >= KIOSK_MARGIN) {
            const st = await prisma.student.findFirst({ where: { id: k.best.id, instituteId, isActive: true }, select: { name: true } });
            if (st) return void res.json({ status: "NO_LECTURE", name: st.name.split(" ")[0] });
          }
        }
      }
      void recordKioskEvent(instituteId, dev, UNKNOWN_REASON).catch(() => {});
      return void res.json({ status: "UNKNOWN" });
    }

    const asFaculty = !!fOk && (!sOk || f.best!.score >= s.best!.score);
    const scope = asFaculty ? `FACULTY:${f.best!.id}` : `STUDENT:${s.best!.id}`;
    if (asFaculty) {
      const user = await prisma.user.findFirst({ where: { id: f.best!.id, instituteId, isActive: true }, select: { id: true, fullName: true } });
      if (!user) return void res.json({ status: "UNKNOWN" });
      const recent = await prisma.faceCheck.findFirst({ where: { instituteId, userId: user.id, deviceId: dev.id, createdAt: { gt: new Date(Date.now() - 5 * 60_000) } } });
      if (recent) return void res.json({ status: "FACULTY", name: user.fullName, alreadyLogged: true });
    } else {
      const outcome = await studentOutcome(dev, config, s.best!.id, active!, null);
      if (outcome) return void res.json(outcome); // NO_LECTURE / ALREADY / UNKNOWN: nothing to prove
    }

    const c = await issueChallenge({ instituteId, purpose: "KIOSK", holderId: dev.id, scope });
    res.json({ status: "CHALLENGE", challenge: c.token, action: c.action, prompt: c.prompt });
  } catch (err) {
    next(err);
  }
});

/**
 * Work out what a recognised student's scan means. With `score` null it only
 * pre-checks (returns a terminal answer, or null when marking would go ahead);
 * with a score it marks attendance and returns the MARKED answer.
 */
async function studentOutcome(
  dev: { id: string; instituteId: string },
  config: Awaited<ReturnType<typeof getFaceConfig>>,
  studentId: string,
  active: Awaited<ReturnType<typeof activeLectures>>,
  score: number | null
): Promise<Record<string, unknown> | null> {
  const instituteId = dev.instituteId;
  const student = await prisma.student.findFirst({ where: { id: studentId, instituteId, isActive: true }, select: { id: true, name: true } });
  if (!student) return { status: "UNKNOWN" };
  const now = nowMinutesIst();
  // Prefer a lecture currently in progress over an upcoming one in its 15-min pre-window.
  const lec = [...(active.byStudent.get(studentId) ?? [])].sort((a, b) => {
    const aLive = a.start <= now && now <= a.end ? 0 : 1;
    const bLive = b.start <= now && now <= b.end ? 0 : 1;
    if (aLive !== bLive) return aLive - bLive;
    return Math.abs(a.start - now) - Math.abs(b.start - now);
  })[0];
  const firstName = student.name.split(" ")[0] ?? student.name;
  if (!lec) return { status: "NO_LECTURE", name: firstName };

  const existing = await prisma.attendanceRecord.findUnique({ where: { lectureId_studentId: { lectureId: lec.id, studentId } } });
  // Anything a person recorded (incl. an explicit ABSENT/LEAVE by staff) is never overwritten by a scan.
  if (existing && (existing.status !== "ABSENT" || existing.markedById)) {
    return { status: "ALREADY", name: firstName, attendance: existing.status, subject: lec.subjectName };
  }
  if (score === null) return null;
  const status = now > lec.start + config.lateAfterMinutes ? "LATE" : "PRESENT";
  await prisma.attendanceRecord.upsert({
    where: { lectureId_studentId: { lectureId: lec.id, studentId } },
    create: { lectureId: lec.id, studentId, status, method: "KIOSK_FACE", faceScore: score, faceDeviceId: dev.id },
    update: { status, method: "KIOSK_FACE", faceScore: score, faceDeviceId: dev.id, markedAt: new Date(), markedById: null },
  });
  return { status: "MARKED", name: firstName, attendance: status, subject: lec.subjectName };
}

/**
 * Stage 2: a short burst of still frames + the challenge from stage 1. The server
 * checks the requested action happened in the frames, and that the SAME person
 * recognised in stage 1 is the one in the burst (median score), then marks.
 */
kiosk.post("/confirm", scanIpLimiter, kioskAuth, confirmDeviceLimiter, upload.array("frames", MAX_BURST), async (req, res, next) => {
  try {
    const dev = req.kioskDevice!;
    const instituteId = dev.instituteId;
    const config = await getFaceConfig(instituteId);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const token = String(req.body?.challenge ?? "");
    if (files.length < KIOSK_MIN_CONFIRM_FRAMES) throw ApiError.badRequest(`Send at least ${KIOSK_MIN_CONFIRM_FRAMES} frames.`);

    const scope = await challengeScope(token);
    const [kind, targetId] = scope?.split(":") ?? [];
    if (!scope || !targetId || (kind !== "STUDENT" && kind !== "FACULTY")) throw ApiError.badRequest("The liveness challenge expired or was already used — try again", "FACE_CHALLENGE_INVALID");

    const analysed = await Promise.all(
      files.map((f) =>
        analyzeFace(f.buffer, config.detectScore).then(
          (r) => r,
          (err) => {
            if (err instanceof FaceEngineError && err.code === "ENGINE_UNAVAILABLE") throw err;
            return null;
          }
        )
      )
    ).catch(engineHttp);
    const faces = analysed.filter((f): f is FaceResult => f !== null);

    // Burn the challenge first: whatever happens next, it can't be tried again.
    try {
      await assertLivenessAction(token, { instituteId, purpose: "KIOSK", holderId: dev.id, scope }, faces.map((f) => ({ eyeOpen: f.quality.eyeOpen, yaw: f.quality.yaw })));
    } catch (err) {
      if (err instanceof ApiError && err.code === "FACE_LIVENESS_FAILED") {
        void recordKioskEvent(instituteId, dev, SPOOF_REASON).catch(() => {});
        return void res.json({ status: "LIVENESS_FAILED", hint: err.message });
      }
      if (err instanceof ApiError && err.code === "FACE_CHALLENGE_INVALID") return void res.json({ status: "CHALLENGE_EXPIRED" });
      throw err;
    }

    const [target] = await loadCandidates(instituteId, { subject: kind, ids: [targetId] });
    const frontal = faces.filter((f) => Math.abs(f.quality.yaw) <= MATCH_MAX_YAW);
    const verdict = target ? decideMatch(frontal.map((f) => target.vectors.reduce((m, v) => Math.max(m, cosine(f.embedding, v)), -1)), config.threshold) : { ok: false, score: -1 };
    if (!verdict.ok) {
      void recordKioskEvent(instituteId, dev, UNKNOWN_REASON).catch(() => {});
      return void res.json({ status: "UNKNOWN" });
    }

    if (kind === "FACULTY") {
      const user = await prisma.user.findFirst({ where: { id: targetId, instituteId, isActive: true }, select: { id: true, fullName: true } });
      if (!user) return void res.json({ status: "UNKNOWN" });
      await prisma.faceCheck.create({ data: { instituteId, subject: "FACULTY", userId: user.id, deviceId: dev.id, result: "PASSED", score: verdict.score, reason: "kiosk check-in" } });
      return void res.json({ status: "FACULTY", name: user.fullName, alreadyLogged: false });
    }
    const active = await activeLectures(instituteId);
    res.json(await studentOutcome(dev, config, targetId, active, verdict.score));
  } catch (err) {
    next(err);
  }
});

// ===========================================================================
// STAFF (user-authenticated, module-gated)
// ===========================================================================

faceRouter.use(authenticate, requireInstitute, requireModule("FACE_ATTENDANCE"), requireRoles("OWNER", "ADMIN", "RECEPTION", "FACULTY"));

faceRouter.get("/config", async (req, res, next) => {
  try {
    const { threshold: _t, detectScore: _d, ...visible } = await getFaceConfig(req.tenantId!);
    void _t;
    void _d;
    res.json(visible);
  } catch (err) {
    next(err);
  }
});

const configSchema = z.object({
  facultyVerifyEnabled: z.boolean().optional(),
  studentFaceEnabled: z.boolean().optional(),
  kioskEnabled: z.boolean().optional(),
  requireLiveness: z.boolean().optional(),
  blockUnenrolled: z.boolean().optional(),
  lateAfterMinutes: z.number().int().min(0).max(120).optional(),
  autoAbsentEnabled: z.boolean().optional(),
  autoAbsentGraceMinutes: z.number().int().min(0).max(60).optional(),
  checkRetentionDays: z.number().int().min(30).max(730).optional(),
  facultySelfEnroll: z.boolean().optional(),
  facultyPinEnabled: z.boolean().optional(),
  geofenceEnabled: z.boolean().optional(),
});

faceRouter.put("/config", requireRoles(...ADMINS), validateBody(configSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof configSchema>;
    const row = await prisma.faceAttendanceConfig.upsert({ where: { instituteId }, create: { instituteId, ...body }, update: body });
    await auditLog({ action: "FACE_CONFIG_UPDATED", instituteId, userId: req.user!.id, targetType: "FaceAttendanceConfig", targetId: instituteId, metadata: body });
    const { threshold: _t, detectScore: _d, instituteId: _i, updatedAt: _u, ...visible } = row;
    void [_t, _d, _i, _u];
    res.json(visible);
  } catch (err) {
    next(err);
  }
});

// ---- People + enrollment status ---------------------------------------------

faceRouter.get("/people", requireRoles("OWNER", "ADMIN", "RECEPTION"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const subject = req.query.subject === "FACULTY" ? "FACULTY" : "STUDENT";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const filter = req.query.enrolled === "yes" ? "yes" : req.query.enrolled === "no" ? "no" : "all";

    const counts = await prisma.faceTemplate.groupBy({
      by: [subject === "STUDENT" ? "studentId" : "userId"],
      where: { instituteId, subject, modelVersion: MODEL_VERSION, status: "APPROVED" },
      _count: { _all: true },
    });
    const pendingRows = await prisma.faceEnrollment.findMany({
      where: { instituteId, subject, status: "PENDING" },
      select: { id: true, studentId: true, userId: true },
    });
    const pendingMap = new Map<string, string>();
    for (const r of pendingRows) {
      const pid = (r.studentId ?? r.userId);
      if (pid) pendingMap.set(pid, r.id);
    }
    const countBy = new Map<string, number>(counts.map((c) => [((c as { studentId?: string; userId?: string }).studentId ?? (c as { userId?: string }).userId)!, c._count._all]));
    // Registered with an older recognition model: matching ignores these, so flag for re-registration.
    const staleRows = await prisma.faceTemplate.groupBy({
      by: [subject === "STUDENT" ? "studentId" : "userId"],
      where: { instituteId, subject, modelVersion: { not: MODEL_VERSION } },
    });
    const stale = new Set<string>(staleRows.map((c) => ((c as { studentId?: string; userId?: string }).studentId ?? (c as { userId?: string }).userId)!));
    const enrolledIds = [...countBy.keys()];
    const enrolledWhere = filter === "yes" ? { in: enrolledIds } : filter === "no" ? { notIn: enrolledIds } : undefined;

    if (subject === "STUDENT") {
      const rows = await prisma.student.findMany({
        where: { instituteId, isActive: true, ...(enrolledWhere ? { id: enrolledWhere } : {}), ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { studentCode: { contains: q, mode: "insensitive" } }] } : {}) },
        orderBy: { name: "asc" },
        take: 200,
        select: { id: true, name: true, studentCode: true, photoUrl: true, photoPublicId: true },
      });
      return void res.json(
        rows.map((r) => ({
          id: r.id,
          name: r.name,
          code: r.studentCode,
          photoUrl: signedPhotoUrl(r.photoUrl, r.photoPublicId),
          templates: countBy.get(r.id) ?? 0,
          pending: pendingMap.has(r.id),
          pendingEnrollmentId: pendingMap.get(r.id) ?? null,
          stale: stale.has(r.id) && !countBy.has(r.id),
        }))
      );
    }
    const rows = await prisma.user.findMany({
      where: { instituteId, role: "FACULTY", isActive: true, ...(enrolledWhere ? { id: enrolledWhere } : {}), ...(q ? { fullName: { contains: q, mode: "insensitive" } } : {}) },
      orderBy: { fullName: "asc" },
      take: 200,
      select: { id: true, fullName: true, email: true, photoUrl: true, photoPublicId: true },
    });
    res.json(
      rows.map((r) => ({
        id: r.id,
        name: r.fullName,
        code: r.email,
        photoUrl: signedPhotoUrl(r.photoUrl, r.photoPublicId),
        templates: countBy.get(r.id) ?? 0,
        pending: pendingMap.has(r.id),
        pendingEnrollmentId: pendingMap.get(r.id) ?? null,
        stale: stale.has(r.id) && !countBy.has(r.id),
      }))
    );
  } catch (err) {
    next(err);
  }
});

// ---- Live camera feedback ---------------------------------------------------

faceRouter.post("/detect", requireRoles(...ADMINS, "RECEPTION"), rateLimit({ max: 240, windowMs: 60_000, keyPrefix: "face-detect", key: (r) => r.user?.id }), upload.single("frame"), async (req, res, next) => {
  try {
    if (!req.file) throw ApiError.badRequest("No frame was uploaded.");
    const r = await detectFaces(req.file.buffer, (await getFaceConfig(req.tenantId!)).detectScore).catch(engineHttp);
    res.json({
      width: r.width,
      height: r.height,
      faceCount: r.faces.length,
      box: r.faces[0]?.box ?? null,
      quality: r.quality && { ok: r.quality.ok, issues: r.quality.issues, yaw: r.quality.yaw, pitch: r.quality.pitch },
    });
  } catch (err) {
    next(err);
  }
});

// ---- Liveness challenge (random action, single use) --------------------------

const challengeSchema = z.discriminatedUnion("purpose", [
  z.object({ purpose: z.literal("ENROLL"), subject: z.enum(["STUDENT", "FACULTY"]), personId: z.string().min(1) }),
  z.object({ purpose: z.literal("VERIFY") }),
]);

faceRouter.post(
  "/challenge",
  rateLimit({ max: 60, windowMs: 10 * 60_000, keyPrefix: "face-challenge", key: (r) => r.user?.id }),
  validateBody(challengeSchema),
  async (req, res, next) => {
    try {
      const b = req.body as z.infer<typeof challengeSchema>;
      const instituteId = req.tenantId!;
      if (b.purpose === "VERIFY") {
        if (req.user!.role !== "FACULTY") throw ApiError.forbidden("Only faculty verify their face before marking attendance.");
        return void res.json(await issueChallenge({ instituteId, purpose: "VERIFY", holderId: req.user!.id }));
      }
      if (req.user!.role === "FACULTY" && !(b.subject === "FACULTY" && b.personId === req.user!.id)) {
        throw ApiError.forbidden("You can only register your own face.");
      }
      res.json(await issueChallenge({ instituteId, purpose: "ENROLL", holderId: req.user!.id, scope: `${b.subject}:${b.personId}` }));
    } catch (err) {
      next(err);
    }
  }
);

/** Small JPEG for the admin to compare with the real person; stored encrypted, only while PENDING. */
async function makeSnapshot(buffer: Buffer): Promise<string> {
  const jpeg = await sharp(buffer, { failOn: "none" }).rotate().resize({ width: SNAPSHOT_WIDTH, withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
  return encrypt(jpeg.toString("base64"), "face-snapshot");
}

// ---- Enrollment -------------------------------------------------------------

const enrollSchema = z.object({
  subject: z.enum(["STUDENT", "FACULTY"]),
  personId: z.string().min(1),
  consent: z.literal("true", { error: "Consent must be recorded before enrolling a face" }),
  consentGivenBy: z.enum(["SELF", "PARENT", "GUARDIAN"]).default("SELF"),
  guardianName: z.string().trim().max(120).optional(),
  guardianRelation: z.string().trim().max(60).optional(),
  setPhoto: z.enum(["true", "false"]).optional(),
  challenge: z.string().min(1, "Start the capture again to get a liveness challenge"),
});
const MIN_ENROLL_FRAMES = 3;
const SNAPSHOT_WIDTH = 360;
/** Who may register a face that is live immediately. Everyone else's registrations wait for an admin. */
const AUTO_APPROVE_ROLES = new Set(["OWNER", "ADMIN"]);
const TEMPLATES_PER_PERSON = 5;

async function clearBiometricData(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  params: { instituteId: string; subject: "STUDENT" | "FACULTY"; who: { studentId: string } | { userId: string } }
) {
  await tx.faceTemplate.deleteMany({ where: { instituteId: params.instituteId, subject: params.subject, ...params.who } });
  await tx.faceEnrollment.deleteMany({ where: { instituteId: params.instituteId, subject: params.subject, ...params.who } });
  await tx.faceConsent.updateMany({
    where: { instituteId: params.instituteId, subject: params.subject, withdrawnAt: null, ...params.who },
    data: { withdrawnAt: new Date() },
  });
}

async function assertNoDuplicateFace(
  instituteId: string,
  subject: "STUDENT" | "FACULTY",
  personId: string,
  embeddings: Float32Array[],
  threshold: number
) {
  const others = [
    ...(await loadCandidatesForDuplicateCheck(instituteId, "STUDENT")),
    ...(await loadCandidatesForDuplicateCheck(instituteId, "FACULTY")),
  ].filter((c) => !(c.subject === subject && c.id === personId));

  for (const emb of embeddings) {
    const { best } = identify(emb, others);
    if (best && best.score >= threshold) {
      throw new ApiError(409, "FACE_DUPLICATE", "This face is already enrolled for someone else in this institute.");
    }
  }
}

faceRouter.post(
  "/enroll",
  // FACULTY may only register themselves, and only if the institute allows it (checked below).
  requireRoles("OWNER", "ADMIN", "RECEPTION", "FACULTY"),
  rateLimit({ max: 300, windowMs: 15 * 60_000, keyPrefix: "face-enroll", key: (r) => r.user?.id }),
  upload.array("frames", MAX_BURST),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      assertFaceStorageReady();
      const parsed = enrollSchema.safeParse(req.body);
      if (!parsed.success) throw ApiError.badRequest(parsed.error.issues.map((i) => i.message).join("; "), "VALIDATION_ERROR");
      const { subject, personId, setPhoto, consentGivenBy, guardianName, guardianRelation, challenge } = parsed.data;
      const selfEnrol = req.user!.role === "FACULTY";
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length < 6) throw ApiError.badRequest("Capture a short burst of frames (at least 6) while blinking.");

      let person: { id: string; name: string; photoPublicId: string | null } | null;
      if (subject === "STUDENT") {
        const s = await prisma.student.findFirst({ where: { id: personId, instituteId, isActive: true }, select: { id: true, name: true, photoPublicId: true } });
        person = s;
      } else {
        const u = await prisma.user.findFirst({ where: { id: personId, instituteId, role: "FACULTY", isActive: true }, select: { id: true, fullName: true, photoPublicId: true } });
        person = u && { id: u.id, name: u.fullName, photoPublicId: u.photoPublicId };
      }
      if (!person) throw ApiError.notFound("Person not found");

      const config = await getFaceConfig(instituteId);

      if (selfEnrol) {
        if (!config.facultySelfEnroll) throw ApiError.forbidden("Self-registration isn't enabled. Ask an administrator to register your face.");
        if (subject !== "FACULTY" || personId !== req.user!.id) throw ApiError.forbidden("You can only register your own face.");
        if (await prisma.faceTemplate.count({ where: { instituteId, subject: "FACULTY", userId: req.user!.id, modelVersion: MODEL_VERSION } })) {
          throw ApiError.forbidden("Your face is already registered. Ask an administrator to re-register it.");
        }
      }

      // Consent: faculty consent for themselves; a student (a minor, in most cases) needs a named parent/guardian.
      if (subject === "FACULTY" && consentGivenBy !== "SELF") throw ApiError.badRequest("Staff consent must be given by the staff member.");
      if (subject === "STUDENT") {
        const st = await prisma.student.findUnique({ where: { id: personId }, select: { dob: true } });
        const years = st?.dob ? (Date.now() - st.dob.getTime()) / (365.25 * 86_400_000) : null;
        if (consentGivenBy !== "SELF" && !guardianName) throw ApiError.badRequest("Enter the parent/guardian's name who gave consent.");
        if (consentGivenBy === "SELF" && (years === null || years < 18)) {
          throw ApiError.badRequest("This student is under 18 (or date of birth is missing) — consent must come from a parent/guardian.");
        }
      }
      // One burst of frames captured while the person blinks. Analyse them all in order.
      const results: { index: number; face?: FaceResult; error?: string }[] = await Promise.all(
        files.map((f, index) =>
          analyzeFace(f.buffer, config.detectScore).then(
            (face) => ({ index, face }),
            (err) => {
              if (err instanceof FaceEngineError && err.code !== "ENGINE_UNAVAILABLE") return { index, error: err.message };
              throw err;
            }
          )
        )
      ).catch(engineHttp);

      const all = results.filter((r): r is { index: number; face: FaceResult } => !!r.face);
      if (all.length < 5) {
        throw new ApiError(422, "FACE_ENROLL_QUALITY", "Couldn't see a clear face. Look at the camera in good light and try again.");
      }
      // Proof of a live person at registration: the random, single-use challenge must be performed in the burst.
      // Always enforced - enrolment is the one moment a photo would be accepted as "the" face forever.
      await assertLivenessAction(
        challenge,
        { instituteId, purpose: "ENROLL", holderId: req.user!.id, scope: `${subject}:${person.id}` },
        all.map((r) => ({ eyeOpen: r.face.quality.eyeOpen, yaw: r.face.quality.yaw }))
      );
      // Keep only well-lit, sharp frames with open eyes, and store the best few as templates.
      const sortedOpen = all.map((r) => r.face.quality.eyeOpen).sort((a, b) => a - b);
      const openRef = sortedOpen[Math.floor(sortedOpen.length * 0.75)]!;
      const good = all
        .filter((r) => r.face.quality.ok && Math.abs(r.face.quality.yaw) <= MATCH_MAX_YAW && r.face.quality.eyeOpen >= openRef * 0.85)
        .sort((a, b) => b.face.quality.blur - a.face.quality.blur)
        .slice(0, TEMPLATES_PER_PERSON);
      if (good.length < MIN_ENROLL_FRAMES) {
        throw new ApiError(422, "FACE_ENROLL_QUALITY", "Photos were too dark, blurry or small. Move closer, add light and try again.");
      }

      // All frames must be the same person (guards against a second face swapping in mid-capture).
      // Each frame must resemble most of the others (median similarity to the rest), at the real match threshold.
      const inconsistent = good.some((g) => median(good.filter((o) => o !== g).map((o) => cosine(g.face.embedding, o.face.embedding))) < config.threshold);
      if (inconsistent) {
        throw new ApiError(422, "FACE_ENROLL_INCONSISTENT", "The photos don't appear to be of the same person. Start again.");
      }

      const approved = AUTO_APPROVE_ROLES.has(req.user!.role);
      const who = subject === "STUDENT" ? { studentId: person.id } : { userId: person.id };
      // A review snapshot only exists while the registration is waiting for an admin.
      const snapshot = approved ? null : await makeSnapshot(files[good[0]!.index]!.buffer);
      const enrollment = await prisma.$transaction(async (tx) => {
        // Serialize duplicate face checks + writes per institute so concurrent
        // enrollments cannot both pass with the same face.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`face-enroll:${instituteId}`}))`;
        await assertNoDuplicateFace(
          instituteId,
          subject,
          person!.id,
          good.map((g) => g.face.embedding),
          config.threshold
        );

        await clearBiometricData(tx, { instituteId, subject, who });
        const created = await tx.faceEnrollment.create({
          data: {
            instituteId,
            subject,
            ...who,
            status: approved ? "APPROVED" : "PENDING",
            snapshot,
            submittedById: req.user!.id,
            ...(approved ? { reviewedById: req.user!.id, reviewedAt: new Date() } : {}),
          },
        });
        await tx.faceTemplate.createMany({
          data: good.map((g) => ({
            instituteId,
            subject,
            studentId: subject === "STUDENT" ? person!.id : null,
            userId: subject === "FACULTY" ? person!.id : null,
            embedding: packEmbedding(g.face.embedding, person!.id),
            quality: g.face.detection.score,
            enrolledById: req.user!.id,
            modelVersion: MODEL_VERSION,
            consentAt: new Date(),
            status: created.status,
            enrollmentId: created.id,
          })),
        });
        await tx.faceConsent.create({
          data: {
            instituteId,
            subject,
            studentId: subject === "STUDENT" ? person!.id : null,
            userId: subject === "FACULTY" ? person!.id : null,
            givenBy: consentGivenBy,
            guardianName: consentGivenBy === "SELF" ? null : guardianName,
            guardianRelation: consentGivenBy === "SELF" ? null : guardianRelation ?? consentGivenBy.toLowerCase(),
            noticeVersion: NOTICE_VERSION,
            recordedById: req.user!.id,
          },
        });
        return created;
      });
      invalidateFaceCache(instituteId);
      if (!approved) {
        void alertAdmins(instituteId, `enrol-review:${person.id}`, 10 * 60_000, {
          type: "FACE_ENROLLMENT_PENDING",
          title: selfEnrol ? `${person.name} registered their own face - review needed` : `Face registration for ${person.name} needs approval`,
          body: "Open Settings → Face attendance → Pending approvals and compare the photo with the real person before approving.",
          metadata: { enrollmentId: enrollment.id, subject, personId: person.id },
        }).catch(() => {});
      }

      let photoUrl: string | null = null;
      if (setPhoto === "true" && approved) {
        // Use the most frontal frame as the profile picture.
        const front = [...good].sort((a, b) => Math.abs(a.face.quality.yaw) - Math.abs(b.face.quality.yaw))[0]!;
        const asset = await storeProfilePhoto(files[front.index]!.buffer, instituteId);
        if (subject === "STUDENT") await prisma.student.update({ where: { id: person.id }, data: { photoUrl: asset.url, photoPublicId: asset.publicId } });
        else await prisma.user.update({ where: { id: person.id }, data: { photoUrl: asset.url, photoPublicId: asset.publicId } });
        await removePhotoAsset(person.photoPublicId);
        photoUrl = signedPhotoUrl(asset.url, asset.publicId);
      }

      await auditLog({ action: approved ? "FACE_ENROLLED" : "FACE_ENROLL_SUBMITTED", instituteId, userId: req.user!.id, targetType: subject, targetId: person.id, metadata: { templates: good.length, enrollmentId: enrollment.id, status: enrollment.status } });
      res.status(201).json({ templates: good.length, photoUrl, status: enrollment.status, enrollmentId: enrollment.id });
    } catch (err) {
      next(err);
    }
  }
);

faceRouter.delete("/enroll/:subject/:personId", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const subject = req.params.subject === "FACULTY" ? "FACULTY" : "STUDENT";
    const personId = req.params.personId as string;
    const who = subject === "STUDENT" ? { studentId: personId } : { userId: personId };
    await prisma.$transaction((tx) => clearBiometricData(tx, { instituteId, subject, who }));
    invalidateFaceCache(instituteId);
    await auditLog({ action: "FACE_UNENROLLED", instituteId, userId: req.user!.id, targetType: subject, targetId: personId });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// ---- Faculty verification (gate for marking attendance) ---------------------

faceRouter.get("/me", async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const config = await getFaceConfig(instituteId);
    const isFaculty = req.user!.role === "FACULTY";
    const [enrolled, pendingReview, userRow] = isFaculty
      ? await Promise.all([
          prisma.faceTemplate.count({ where: { instituteId, subject: "FACULTY", userId: req.user!.id, status: "APPROVED", modelVersion: MODEL_VERSION } }).then((n) => n > 0),
          prisma.faceEnrollment.count({ where: { instituteId, subject: "FACULTY", userId: req.user!.id, status: "PENDING" } }).then((n) => n > 0),
          prisma.user.findUnique({ where: { id: req.user!.id }, select: { attendancePinHash: true } }),
        ])
      : [false, false, null];
    const hasPin = !!userRow?.attendancePinHash;
    res.json({
      required: isFaculty && config.facultyVerifyEnabled,
      pinRequired: isFaculty && (config as typeof config & { facultyPinEnabled?: boolean }).facultyPinEnabled,
      hasPin,
      geofenceRequired: isFaculty && (config as typeof config & { geofenceEnabled?: boolean }).geofenceEnabled,
      enrolled,
      pendingReview,
      selfEnrollAllowed: isFaculty && config.facultySelfEnroll && !enrolled && !pendingReview,
      blockUnenrolled: config.blockUnenrolled,
      requireLiveness: config.requireLiveness,
    });
  } catch (err) {
    next(err);
  }
});

const verifyLimiter = rateLimit({ max: 30, windowMs: 10 * 60_000, keyPrefix: "face-verify", key: (r) => r.user?.id });

faceRouter.post("/verify", requireRoles("FACULTY"), verifyLimiter, upload.array("frames", MAX_BURST), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const user = req.user!;
    const config = await getFaceConfig(instituteId);
    const lectureId = String(req.body.lectureId ?? "");
    const lecture = await prisma.lecture.findUnique({ where: { id: lectureId } });
    if (!lecture || lecture.instituteId !== instituteId) throw ApiError.notFound("Lecture not found");
    assertCanActOnLecture(req, lecture.facultyId);
    if (!config.facultyVerifyEnabled) throw ApiError.badRequest("Face verification isn't required for this institute.", "FACE_NOT_REQUIRED");

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];

    const recentFails = await prisma.faceCheck.count({ where: { instituteId, userId: user.id, result: "FAILED", createdAt: { gt: new Date(Date.now() - 10 * 60_000) } } });
    if (recentFails >= 6) throw ApiError.tooManyRequests("Too many failed face checks. Ask an administrator to mark this lecture's attendance.", "FACE_LOCKED");

    const [self] = await loadCandidates(instituteId, { subject: "FACULTY", ids: [user.id] });
    if (!self) {
      if (config.blockUnenrolled) {
        await prisma.faceCheck.create({ data: { instituteId, subject: "FACULTY", userId: user.id, lectureId, result: "FAILED", reason: "not enrolled" } });
        throw new ApiError(403, "FACE_NOT_ENROLLED", "Your face isn't registered yet. Ask an administrator to enroll you.");
      }
      await prisma.faceCheck.create({ data: { instituteId, subject: "FACULTY", userId: user.id, lectureId, result: "OVERRIDE", reason: "not enrolled — allowed by policy" } });
      void alertAdmins(instituteId, `unenrolled:${user.id}`, 24 * 60 * 60_000, {
        type: "FACE_FACULTY_UNENROLLED",
        title: `${user.fullName} marked attendance without face verification`,
        body: "Their face isn't registered, so verification was skipped (allowed by your settings). Register their face in Settings → Face attendance.",
        metadata: { userId: user.id, lectureId },
      }).catch(() => {});
      return void res.json({ faceToken: signFaceToken(user.id, lectureId, 0), score: 0, enrolled: false });
    }

    if (files.length < 6) throw ApiError.badRequest("Capture a short burst of frames (at least 6) while blinking.");

    const fail = async (reason: string, status = 422, code = "FACE_VERIFY_FAILED") => {
      await prisma.faceCheck.create({ data: { instituteId, subject: "FACULTY", userId: user.id, lectureId, result: "FAILED", reason } });
      throw new ApiError(status, code, reason);
    };

    // Frames are analysed in order (the blink check needs the sequence).
    const analysed = await Promise.all(
      files.map((f) =>
        analyzeFace(f.buffer, config.detectScore).then(
          (r) => r,
          (err) => {
            if (err instanceof FaceEngineError && err.code === "ENGINE_UNAVAILABLE") throw err;
            return null; // no / several faces in this frame — just skip it
          }
        )
      )
    ).catch(engineHttp);
    const faces = analysed.filter((f): f is FaceResult => f !== null);
    if (faces.length < 5) return fail("Couldn't see your face clearly. Look at the camera in good light and try again.");

    // Liveness first, and the challenge is spent whether or not it passes.
    if (config.requireLiveness) {
      try {
        await assertLivenessAction(String(req.body.challenge ?? ""), { instituteId, purpose: "VERIFY", holderId: user.id }, faces.map((f) => ({ eyeOpen: f.quality.eyeOpen, yaw: f.quality.yaw })));
      } catch (err) {
        if (err instanceof ApiError && err.code === "FACE_LIVENESS_FAILED") return fail(err.message, 422, "FACE_LIVENESS_FAILED");
        throw err;
      }
    }

    // Decision: median of per-frame best scores over the front-facing frames (a turn or blink can't fail a real match,
    // and one lucky frame can't pass a wrong face). The median is also the score stored on the attendance record.
    const frontal = faces.filter((f) => Math.abs(f.quality.yaw) <= MATCH_MAX_YAW);
    const verdict = decideMatch(frontal.map((f) => self.vectors.reduce((m, v) => Math.max(m, cosine(f.embedding, v)), -1)), config.threshold);
    if (!verdict.ok) return fail("Face did not match. Look straight at the camera in good light.");
    const score = verdict.score;

    await prisma.faceCheck.create({ data: { instituteId, subject: "FACULTY", userId: user.id, lectureId, result: "PASSED", score } });
    res.json({ faceToken: signFaceToken(user.id, lectureId, score), score, enrolled: true });
  } catch (err) {
    next(err);
  }
});

// ---- Faculty attendance PIN endpoints ----------------------------------------

const setPinSchema = z.object({
  facultyId: z.string().optional(),
  pin: z.string().regex(/^\d{4,8}$/, "PIN must be between 4 and 8 digits"),
  password: z.string().optional(),
});

faceRouter.get("/attendance-pin", requireRoles("OWNER", "ADMIN", "FACULTY"), async (req, res, next) => {
  try {
    const userRecord = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { attendancePinHash: true },
    });
    res.json({ hasPin: !!userRecord?.attendancePinHash });
  } catch (err) {
    next(err);
  }
});

faceRouter.post("/attendance-pin", requireRoles("OWNER", "ADMIN", "FACULTY"), validateBody(setPinSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof setPinSchema>;
    let targetUserId = req.user!.id;

    if (body.facultyId && body.facultyId !== req.user!.id) {
      if (req.user!.role !== "OWNER" && req.user!.role !== "ADMIN") {
        throw ApiError.forbidden("Only admins can set a PIN for another user");
      }
      targetUserId = body.facultyId;
    } else {
      // Setting own PIN — faculty must confirm with their account password
      if (req.user!.role === "FACULTY" || body.password) {
        if (!body.password) {
          throw ApiError.badRequest("Account password is required to set or change your attendance PIN.", "PASSWORD_REQUIRED");
        }
        const selfUser = await prisma.user.findUnique({
          where: { id: req.user!.id },
          select: { passwordHash: true },
        });
        if (!selfUser) throw ApiError.unauthorized("User not found");
        const ok = await verifyPassword(body.password, selfUser.passwordHash);
        if (!ok) {
          throw ApiError.badRequest("Incorrect account password.", "INVALID_PASSWORD");
        }
      }
      targetUserId = req.user!.id;
    }

    const targetUser = await prisma.user.findFirst({
      where: { id: targetUserId, instituteId, isActive: true },
    });
    if (!targetUser) throw ApiError.notFound("User not found");

    const hash = await hashPassword(body.pin);
    await prisma.user.update({
      where: { id: targetUser.id },
      data: { attendancePinHash: hash },
    });

    await auditLog({
      action: "FACULTY_PIN_UPDATED",
      instituteId,
      userId: req.user!.id,
      targetType: "User",
      targetId: targetUser.id,
    });

    res.json({ ok: true, message: "Attendance PIN updated successfully" });
  } catch (err) {
    next(err);
  }
});

const verifyPinLimiter = rateLimit({ max: 10, windowMs: 10 * 60_000, keyPrefix: "pin-verify", key: (r) => r.user?.id });

const verifyPinSchema = z.object({
  lectureId: z.string().min(1),
  pin: z.string().regex(/^\d{4,8}$/, "PIN must be between 4 and 8 digits"),
});

faceRouter.post("/verify-attendance-pin", requireRoles("FACULTY"), verifyPinLimiter, validateBody(verifyPinSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const user = req.user!;
    const body = req.body as z.infer<typeof verifyPinSchema>;

    const lecture = await prisma.lecture.findUnique({ where: { id: body.lectureId } });
    if (!lecture || lecture.instituteId !== instituteId) throw ApiError.notFound("Lecture not found");
    assertCanActOnLecture(req, lecture.facultyId);

    const userRecord = await prisma.user.findUnique({
      where: { id: user.id },
      select: { attendancePinHash: true },
    });

    if (!userRecord?.attendancePinHash) {
      throw ApiError.badRequest("Attendance PIN has not been set yet. Contact an administrator to configure your PIN.", "PIN_NOT_SET");
    }

    const matches = await verifyPassword(body.pin, userRecord.attendancePinHash);
    if (!matches) {
      throw new ApiError(422, "PIN_VERIFY_FAILED", "Incorrect attendance PIN.");
    }

    const pinToken = signPinToken(user.id, lecture.id);
    res.json({ pinToken });
  } catch (err) {
    next(err);
  }
});

// ---- Enrolment review (pending -> approved / rejected) ------------------------

faceRouter.get("/enrollments", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const status = req.query.status === "REJECTED" ? "REJECTED" : req.query.status === "APPROVED" ? "APPROVED" : "PENDING";
    const rows = await prisma.faceEnrollment.findMany({ where: { instituteId, status }, orderBy: { submittedAt: "asc" }, take: 100 });
    const studentIds = rows.map((r) => r.studentId).filter((x): x is string => !!x);
    const userIds = [...rows.map((r) => r.userId), ...rows.map((r) => r.submittedById)].filter((x): x is string => !!x);
    const [students, users] = await Promise.all([
      prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, name: true, studentCode: true, photoUrl: true, photoPublicId: true } }),
      prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, photoUrl: true, photoPublicId: true } }),
    ]);
    const stu = new Map(students.map((x) => [x.id, x]));
    const usr = new Map(users.map((x) => [x.id, x]));
    res.json(
      rows.map((r) => {
        const person = r.studentId ? stu.get(r.studentId) : r.userId ? usr.get(r.userId) : undefined;
        const submitter = usr.get(r.submittedById);
        return {
          id: r.id,
          subject: r.subject,
          personId: r.studentId ?? r.userId,
          name: (person && ("name" in person ? person.name : person.fullName)) ?? "—",
          code: person && "studentCode" in person ? person.studentCode : null,
          // The photo already on file, to compare against the capture.
          profilePhotoUrl: person ? signedPhotoUrl(person.photoUrl, person.photoPublicId) : null,
          hasSnapshot: !!r.snapshot,
          submittedBy: submitter?.fullName ?? "—",
          selfSubmitted: r.userId !== null && r.submittedById === r.userId,
          submittedAt: r.submittedAt,
          rejectionReason: r.rejectionReason,
          canReview: r.submittedById !== req.user!.id && r.userId !== req.user!.id,
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

faceRouter.get("/enrollments/:id/snapshot", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const row = await prisma.faceEnrollment.findFirst({ where: { id: req.params.id as string, instituteId: req.tenantId! }, select: { id: true, snapshot: true, studentId: true, userId: true, subject: true } });
    if (!row?.snapshot) throw ApiError.notFound("No snapshot - it is only kept while the registration is pending.");
    let jpeg: Buffer;
    try {
      jpeg = Buffer.from(decrypt(row.snapshot, "face-snapshot"), "base64");
    } catch {
      throw new ApiError(503, "BIOMETRIC_UNAVAILABLE", "Face data can't be read right now. Contact support.");
    }
    await auditLog({ action: "FACE_SNAPSHOT_VIEWED", instituteId: req.tenantId!, userId: req.user!.id, targetType: row.subject, targetId: row.studentId ?? row.userId ?? row.id });
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "no-store");
    res.send(jpeg);
  } catch (err) {
    next(err);
  }
});

async function loadReviewable(req: Request) {
  const instituteId = req.tenantId!;
  const e = await prisma.faceEnrollment.findFirst({ where: { id: req.params.id as string, instituteId } });
  if (!e) throw ApiError.notFound("Registration not found");
  if (e.status !== "PENDING") throw ApiError.conflict("This registration has already been reviewed.", "FACE_ENROLLMENT_REVIEWED");
  // Four eyes: the person who submitted it, or the person it is for, can't approve it.
  if (e.submittedById === req.user!.id || e.userId === req.user!.id) {
    throw ApiError.forbidden("Another administrator must review this registration.", "FACE_SELF_REVIEW");
  }
  return e;
}

async function notifyQuietly(instituteId: string, userId: string | null, title: string, body: string) {
  if (!userId) return;
  await notify({ instituteId, userId, type: "FACE_ENROLLMENT_REVIEWED", title, body }).catch(() => {});
}

faceRouter.post("/enrollments/:id/approve", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const e = await loadReviewable(req);
    const personId = (e.studentId ?? e.userId)!;
    const mine = await prisma.faceTemplate.findMany({ where: { enrollmentId: e.id }, select: { id: true, embedding: true, studentId: true, userId: true } });
    if (mine.length === 0) throw ApiError.conflict("This registration has no face data - ask for it to be redone.", "FACE_ENROLLMENT_EMPTY");
    const vectors = mine.map((m) => unpackEmbedding(m));
    const config = await getFaceConfig(instituteId);

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`face-enroll:${instituteId}`}))`;
      await assertNoDuplicateFace(instituteId, e.subject, personId, vectors, config.threshold);
      await tx.faceEnrollment.update({
        where: { id: e.id },
        data: { status: "APPROVED", snapshot: null, reviewedById: req.user!.id, reviewedAt: new Date(), rejectionReason: null },
      });
      await tx.faceTemplate.updateMany({ where: { enrollmentId: e.id }, data: { status: "APPROVED" } });
    });
    invalidateFaceCache(instituteId);
    await auditLog({ action: "FACE_ENROLL_APPROVED", instituteId, userId: req.user!.id, targetType: e.subject, targetId: personId, metadata: { enrollmentId: e.id } });
    await notifyQuietly(instituteId, e.submittedById, "Face registration approved", "The registered face is now active.");
    if (e.userId && e.userId !== e.submittedById) await notifyQuietly(instituteId, e.userId, "Face registration approved", "Your registered face is now active.");
    res.json({ status: "APPROVED" });
  } catch (err) {
    next(err);
  }
});

faceRouter.post("/enrollments/:id/reject", requireRoles(...ADMINS), validateBody(z.object({ reason: z.string().trim().min(3).max(300) })), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const e = await loadReviewable(req);
    const reason = (req.body as { reason: string }).reason;
    const who = e.studentId ? { studentId: e.studentId } : { userId: e.userId };
    await prisma.$transaction([
      prisma.faceTemplate.deleteMany({ where: { enrollmentId: e.id } }),
      prisma.faceEnrollment.update({ where: { id: e.id }, data: { status: "REJECTED", snapshot: null, reviewedById: req.user!.id, reviewedAt: new Date(), rejectionReason: reason } }),
      // Nothing is stored any more, so the consent that covered it ends too.
      prisma.faceConsent.updateMany({ where: { instituteId, subject: e.subject, withdrawnAt: null, ...who }, data: { withdrawnAt: new Date() } }),
    ]);
    invalidateFaceCache(instituteId);
    await auditLog({ action: "FACE_ENROLL_REJECTED", instituteId, userId: req.user!.id, targetType: e.subject, targetId: (e.studentId ?? e.userId)!, metadata: { enrollmentId: e.id, reason } });
    await notifyQuietly(instituteId, e.submittedById, "Face registration rejected", reason);
    if (e.userId && e.userId !== e.submittedById) await notifyQuietly(instituteId, e.userId, "Face registration rejected", reason);
    res.json({ status: "REJECTED" });
  } catch (err) {
    next(err);
  }
});

// ---- Kiosk device management ------------------------------------------------

function newPairingCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

const deviceSelect = { pinHash: true, id: true, name: true, mode: true, isActive: true, lastSeenAt: true, createdAt: true, secretHash: true, pairingExpiresAt: true } as const;
const serializeDevice = (d: { pinHash: string | null; id: string; name: string; mode: string; isActive: boolean; lastSeenAt: Date | null; createdAt: Date; secretHash: string | null; pairingExpiresAt: Date | null }) => ({
  id: d.id,
  name: d.name,
  mode: d.mode,
  isActive: d.isActive,
  lastSeenAt: d.lastSeenAt,
  createdAt: d.createdAt,
  hasPin: d.pinHash !== null,
  paired: d.secretHash !== null,
  pairingPending: !!d.pairingExpiresAt && d.pairingExpiresAt > new Date(),
});

faceRouter.get("/devices", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const rows = await prisma.kioskDevice.findMany({ where: { instituteId: req.tenantId! }, orderBy: { createdAt: "desc" }, select: deviceSelect });
    res.json(rows.map(serializeDevice));
  } catch (err) {
    next(err);
  }
});

const pinSchema = z.string().regex(/^\d{4,8}$/, "PIN must be 4–8 digits");
const deviceSchema = z.object({ name: z.string().trim().min(1).max(60), mode: z.enum(["STUDENT", "FACULTY", "BOTH"]), pin: pinSchema });

faceRouter.post("/devices", requireRoles(...ADMINS), validateBody(deviceSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    if ((await prisma.kioskDevice.count({ where: { instituteId } })) >= 20) throw ApiError.badRequest("Device limit reached (20).");
    const code = newPairingCode();
    const d = await prisma.kioskDevice.create({
      data: { instituteId, name: req.body.name, mode: req.body.mode, pinHash: await hashPassword(req.body.pin), pairingHash: sha256(code), pairingExpiresAt: new Date(Date.now() + 15 * 60_000) },
      select: deviceSelect,
    });
    await auditLog({ action: "KIOSK_CREATED", instituteId, userId: req.user!.id, targetType: "KioskDevice", targetId: d.id });
    res.status(201).json({ ...serializeDevice(d), pairingCode: code });
  } catch (err) {
    next(err);
  }
});

faceRouter.post("/devices/:id/pairing-code", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const dev = await prisma.kioskDevice.findFirst({ where: { id: req.params.id as string, instituteId } });
    if (!dev) throw ApiError.notFound("Device not found");
    const code = newPairingCode();
    // Re-pairing invalidates the old device secret.
    await prisma.kioskDevice.update({ where: { id: dev.id }, data: { pairingHash: sha256(code), pairingExpiresAt: new Date(Date.now() + 15 * 60_000), secretHash: null } });
    res.json({ pairingCode: code });
  } catch (err) {
    next(err);
  }
});

faceRouter.patch(
  "/devices/:id",
  requireRoles(...ADMINS),
  validateBody(z.object({ isActive: z.boolean().optional(), name: z.string().trim().min(1).max(60).optional(), mode: z.enum(["STUDENT", "FACULTY", "BOTH"]).optional(), pin: pinSchema.optional() })),
  async (req, res, next) => {
    try {
      const dev = await prisma.kioskDevice.findFirst({ where: { id: req.params.id as string, instituteId: req.tenantId! } });
      if (!dev) throw ApiError.notFound("Device not found");
      const { pin, ...rest } = req.body as { pin?: string; isActive?: boolean; name?: string; mode?: string };
      const d = await prisma.kioskDevice.update({ where: { id: dev.id }, data: { ...rest, ...(pin ? { pinHash: await hashPassword(pin) } : {}) }, select: deviceSelect });
      res.json(serializeDevice(d));
    } catch (err) {
      next(err);
    }
  }
);

faceRouter.delete("/devices/:id", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const dev = await prisma.kioskDevice.findFirst({ where: { id: req.params.id as string, instituteId: req.tenantId! } });
    if (!dev) throw ApiError.notFound("Device not found");
    await prisma.kioskDevice.delete({ where: { id: dev.id } });
    await auditLog({ action: "KIOSK_REMOVED", instituteId: req.tenantId!, userId: req.user!.id, targetType: "KioskDevice", targetId: dev.id });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// ---- Reports ----------------------------------------------------------------

faceRouter.get("/report", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const since = new Date(Date.now() - days * 86_400_000);
    const config = await getFaceConfig(instituteId);
    const borderlineBelow = config.threshold + 0.07;
    const kioskWhere = { method: "KIOSK_FACE" as const, markedAt: { gte: since }, lecture: { instituteId } };

    const [students, enrolledStudents, faculty, enrolledFaculty, staleStudents, kioskAgg, perDevice, borderline, checks, unknownPerDevice, failingFaculty, autoAbsent, devices] = await Promise.all([
      prisma.student.count({ where: { instituteId, isActive: true } }),
      prisma.faceTemplate.groupBy({ by: ["studentId"], where: { instituteId, subject: "STUDENT", modelVersion: MODEL_VERSION, status: "APPROVED" } }).then((r) => r.length),
      prisma.user.count({ where: { instituteId, role: "FACULTY", isActive: true } }),
      prisma.faceTemplate.groupBy({ by: ["userId"], where: { instituteId, subject: "FACULTY", modelVersion: MODEL_VERSION, status: "APPROVED" } }).then((r) => r.length),
      prisma.faceTemplate.groupBy({ by: ["studentId"], where: { instituteId, subject: "STUDENT", modelVersion: { not: MODEL_VERSION } } }).then((r) => r.length),
      prisma.attendanceRecord.aggregate({ where: kioskWhere, _count: { _all: true }, _avg: { faceScore: true } }),
      prisma.attendanceRecord.groupBy({ by: ["faceDeviceId"], where: kioskWhere, _count: { _all: true }, _avg: { faceScore: true } }),
      prisma.attendanceRecord.findMany({
        where: { ...kioskWhere, faceScore: { lt: borderlineBelow } },
        orderBy: { faceScore: "asc" },
        take: 20,
        select: { faceScore: true, markedAt: true, faceDeviceId: true, student: { select: { name: true, studentCode: true } }, lecture: { select: { subject: { select: { name: true } } } } },
      }),
      prisma.faceCheck.groupBy({ by: ["result"], where: { instituteId, subject: "FACULTY", deviceId: null, createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.faceCheck.groupBy({ by: ["deviceId"], where: { instituteId, result: "FAILED", reason: "unrecognised face at kiosk", createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.faceCheck.groupBy({ by: ["userId"], where: { instituteId, subject: "FACULTY", deviceId: null, result: "FAILED", createdAt: { gte: since } }, _count: { _all: true }, orderBy: { _count: { userId: "desc" } }, take: 5 }),
      prisma.attendanceRecord.count({ where: { method: "AUTO_ABSENT", markedAt: { gte: since }, lecture: { instituteId } } }),
      prisma.kioskDevice.findMany({ where: { instituteId }, select: { id: true, name: true } }),
    ]);

    const deviceName = new Map(devices.map((d) => [d.id, d.name]));
    const byResult = Object.fromEntries(checks.map((c) => [c.result, c._count._all])) as Record<string, number>;
    const verifyTotal = (byResult.PASSED ?? 0) + (byResult.FAILED ?? 0) + (byResult.OVERRIDE ?? 0);
    const userIds = failingFaculty.map((f) => f.userId).filter((id): id is string => !!id);
    const names = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));

    const unknownBy = new Map(unknownPerDevice.map((u) => [u.deviceId ?? "", u._count._all]));
    const deviceRows = devices.map((d) => {
      const m = perDevice.find((p) => p.faceDeviceId === d.id);
      return { id: d.id, name: d.name, scans: m?._count._all ?? 0, avgScore: m?._avg.faceScore ?? null, unknown: unknownBy.get(d.id) ?? 0 };
    });

    res.json({
      days,
      coverage: { students, enrolledStudents, staleStudents, faculty, enrolledFaculty },
      kiosk: { marks: kioskAgg._count._all, avgScore: kioskAgg._avg.faceScore, autoAbsent, borderlineBelow, devices: deviceRows },
      borderline: borderline.map((b) => ({ student: b.student.name, code: b.student.studentCode, subject: b.lecture.subject.name, score: b.faceScore, at: b.markedAt, device: b.faceDeviceId ? deviceName.get(b.faceDeviceId) ?? null : null })),
      faculty: {
        passed: byResult.PASSED ?? 0,
        failed: byResult.FAILED ?? 0,
        overridden: byResult.OVERRIDE ?? 0,
        overrideRate: verifyTotal ? (byResult.OVERRIDE ?? 0) / verifyTotal : 0,
        topFailures: failingFaculty.map((f) => ({ name: (f.userId && names.get(f.userId)) ?? "—", failures: f._count._all })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// ---- Data export & erasure (per person) -------------------------------------

async function personScope(req: Request, subject: "STUDENT" | "FACULTY", personId: string) {
  const instituteId = req.tenantId!;
  if (subject === "STUDENT") {
    const p = await prisma.student.findFirst({ where: { id: personId, instituteId }, select: { id: true, name: true, studentCode: true, photoPublicId: true } });
    if (!p) throw ApiError.notFound("Student not found");
    return { instituteId, id: p.id, name: p.name, ref: p.studentCode, photoPublicId: p.photoPublicId, tpl: { studentId: p.id }, who: { studentId: p.id } };
  }
  const u = await prisma.user.findFirst({ where: { id: personId, instituteId, role: "FACULTY" }, select: { id: true, fullName: true, email: true, photoPublicId: true } });
  if (!u) throw ApiError.notFound("Staff member not found");
  return { instituteId, id: u.id, name: u.fullName, ref: u.email, photoPublicId: u.photoPublicId, tpl: { userId: u.id }, who: { userId: u.id } };
}

faceRouter.get("/person/:subject/:personId/export", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const subject = req.params.subject === "FACULTY" ? "FACULTY" : "STUDENT";
    const p = await personScope(req, subject, req.params.personId as string);
    const [templates, consents, checks, faceMarks] = await Promise.all([
      prisma.faceTemplate.findMany({ where: { instituteId: p.instituteId, subject, ...p.tpl }, select: { createdAt: true, modelVersion: true, quality: true } }),
      prisma.faceConsent.findMany({ where: { instituteId: p.instituteId, subject, ...p.who }, orderBy: { recordedAt: "desc" } }),
      subject === "FACULTY" ? prisma.faceCheck.findMany({ where: { instituteId: p.instituteId, userId: p.id }, orderBy: { createdAt: "desc" }, take: 1000, select: { createdAt: true, result: true, score: true, reason: true } }) : Promise.resolve([]),
      subject === "STUDENT" ? prisma.attendanceRecord.count({ where: { studentId: p.id, method: "KIOSK_FACE" } }) : Promise.resolve(0),
    ]);
    await auditLog({ action: "FACE_DATA_EXPORTED", instituteId: p.instituteId, userId: req.user!.id, targetType: subject, targetId: p.id });
    res.setHeader("Content-Disposition", `attachment; filename="face-data-${p.ref}.json"`);
    res.json({
      exportedAt: new Date(),
      person: { type: subject, name: p.name, reference: p.ref },
      note: "Face signatures are stored encrypted and are not included in this export; only their existence and metadata are listed.",
      storedFaceSignatures: templates,
      consents,
      faceChecks: checks,
      attendanceMarkedByFaceScan: faceMarks,
    });
  } catch (err) {
    next(err);
  }
});

faceRouter.delete("/person/:subject/:personId/data", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const subject = req.params.subject === "FACULTY" ? "FACULTY" : "STUDENT";
    const p = await personScope(req, subject, req.params.personId as string);
    await prisma.$transaction(async (tx) => {
      await clearBiometricData(tx, { instituteId: p.instituteId, subject, who: p.who });
      if (subject === "FACULTY") {
        await tx.faceCheck.deleteMany({ where: { instituteId: p.instituteId, userId: p.id } });
      } else {
        await tx.attendanceRecord.updateMany({ where: { studentId: p.id, faceScore: { not: null } }, data: { faceScore: null } });
      }
    });
    if (req.query.photo === "true") {
      await removePhotoAsset(p.photoPublicId);
      if (subject === "STUDENT") await prisma.student.update({ where: { id: p.id }, data: { photoUrl: null, photoPublicId: null } });
      else await prisma.user.update({ where: { id: p.id }, data: { photoUrl: null, photoPublicId: null } });
    }
    invalidateFaceCache(p.instituteId);
    await auditLog({ action: "FACE_DATA_ERASED", instituteId: p.instituteId, userId: req.user!.id, targetType: subject, targetId: p.id, metadata: { photo: req.query.photo === "true" } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// ---- Audit view -------------------------------------------------------------

faceRouter.get("/checks", requireRoles(...ADMINS), async (req, res, next) => {
  try {
    const rows = await prisma.faceCheck.findMany({
      where: { instituteId: req.tenantId! },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { user: { select: { fullName: true } }, device: { select: { name: true } } },
    });
    res.json(rows.map((r) => ({ id: r.id, at: r.createdAt, subject: r.subject, name: r.user?.fullName ?? null, result: r.result, score: r.score, reason: r.reason, device: r.device?.name ?? null, lectureId: r.lectureId })));
  } catch (err) {
    next(err);
  }
});

