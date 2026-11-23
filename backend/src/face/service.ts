import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/http.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { MODEL_VERSION, cosine, embeddingFromBase64, embeddingToBase64 } from "./engine.js";
import { notify } from "../services/notify.js";
import { ACTION_PROMPT, LIVENESS_ACTIONS, PERSONAL_LIVENESS_ACTION, pickAction, verifyAction, detectBlink, type FrameSignal, type LivenessAction } from "./liveness.js";

export { detectBlink, verifyAction, ACTION_PROMPT };
export type { LivenessAction };

export const FACE_DEFAULTS = {
  facultyVerifyEnabled: false,
  studentFaceEnabled: false,
  kioskEnabled: false,
  threshold: 0.363,
  detectScore: 0.9,
  requireLiveness: true,
  blockUnenrolled: false,
  lateAfterMinutes: 10,
  autoAbsentEnabled: true,
  autoAbsentGraceMinutes: 10,
  checkRetentionDays: 180,
  facultySelfEnroll: false,
  facultyPinEnabled: false,
  geofenceEnabled: false,
};

/** Bump when the consent wording shown at registration changes. */
export const NOTICE_VERSION = "2026-11";
export { MODEL_VERSION };

export async function getFaceConfig(instituteId: string) {
  const row = await prisma.faceAttendanceConfig.findUnique({ where: { instituteId } });
  return { ...FACE_DEFAULTS, ...(row ?? {}) };
}

/** Whether SuperAdmin has switched the module on for this institute. */
export async function isFaceModuleActive(instituteId: string): Promise<boolean> {
  const sub = await prisma.instituteModule.findFirst({
    where: { instituteId, isActive: true, module: { code: "FACE_ATTENDANCE" } },
    select: { id: true },
  });
  return !!sub;
}

const SECRET = () => {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error("JWT_SECRET is not set");
  return s;
};

// --- Short-lived signed tokens (stateless, so safe across multiple instances) --

// --- Liveness challenges (random action, single use, stored server-side) -------

const CHALLENGE_TTL_MS = 2 * 60_000;
export type ChallengePurpose = "ENROLL" | "VERIFY" | "KIOSK";

/**
 * Issue a challenge. For ENROLL and VERIFY (personal-device flows) the action
 * is always BLINK — simpler UX, faster capture, and equally effective.
 * KIOSK keeps a random pick from the full set for stronger spoofing resistance
 * on shared hardware.
 */
export async function issueChallenge(input: { instituteId: string; purpose: ChallengePurpose; holderId: string; scope?: string }) {
  const id = randomBytes(24).toString("hex"); // unguessable, unlike a cuid
  const action = input.purpose === "KIOSK" ? pickAction() : PERSONAL_LIVENESS_ACTION;
  await prisma.faceChallenge.create({
    data: { id, instituteId: input.instituteId, purpose: input.purpose, holderId: input.holderId, scope: input.scope ?? null, action, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) },
  });
  return { token: id, action, prompt: ACTION_PROMPT[action] };
}

/**
 * Spend a challenge: atomic, so two requests can't both use it. It is consumed
 * even if the frames then fail the action - a failed attempt needs a fresh,
 * differently-random challenge, which blocks replaying one recording until it passes.
 */
export async function consumeChallenge(
  token: string,
  expect: { instituteId: string; purpose: ChallengePurpose; holderId: string; scope?: string }
): Promise<LivenessAction> {
  const invalid = () => ApiError.badRequest("The liveness challenge expired or was already used — try again", "FACE_CHALLENGE_INVALID");
  if (!/^[0-9a-f]{48}$/.test(token)) throw invalid();
  const row = await prisma.faceChallenge.findUnique({ where: { id: token } });
  if (!row || row.instituteId !== expect.instituteId || row.purpose !== expect.purpose || row.holderId !== expect.holderId || (row.scope ?? undefined) !== expect.scope) {
    throw invalid();
  }
  const claim = await prisma.faceChallenge.updateMany({ where: { id: token, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  if (claim.count === 0) throw invalid();
  if (!(LIVENESS_ACTIONS as readonly string[]).includes(row.action)) throw invalid();
  return row.action as LivenessAction;
}

/** The scope a kiosk challenge was issued for (read from our own row, then re-validated on consume). */
export async function challengeScope(token: string): Promise<string | undefined> {
  if (!/^[0-9a-f]{48}$/.test(token)) return undefined;
  return (await prisma.faceChallenge.findUnique({ where: { id: token }, select: { scope: true } }))?.scope ?? undefined;
}

/** Consume the challenge, then require the frames to actually perform its action. */
export async function assertLivenessAction(
  token: string,
  expect: { instituteId: string; purpose: ChallengePurpose; holderId: string; scope?: string },
  frames: FrameSignal[]
): Promise<void> {
  const action = await consumeChallenge(token, expect);
  if (!verifyAction(action, frames)) {
    throw new ApiError(422, "FACE_LIVENESS_FAILED", `Liveness check failed. ${ACTION_PROMPT[action]}.`);
  }
}

export async function purgeExpiredChallenges(): Promise<number> {
  return (await prisma.faceChallenge.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 60 * 60_000) } } })).count;
}

export function signFaceToken(userId: string, lectureId: string, score: number): string {
  return jwt.sign({ purpose: "face-verify", sub: userId, lectureId, score }, SECRET(), { expiresIn: "15m" });
}
export function readFaceToken(token: string | undefined, userId: string, lectureId: string): { score: number } | null {
  if (!token) return null;
  try {
    const p = jwt.verify(token, SECRET()) as { purpose?: string; sub?: string; lectureId?: string; score?: number };
    if (p.purpose !== "face-verify" || p.sub !== userId || p.lectureId !== lectureId) return null;
    return { score: p.score ?? 0 };
  } catch {
    return null;
  }
}

export function signPinToken(userId: string, lectureId: string): string {
  return jwt.sign({ sub: userId, lec: lectureId, type: "pin" }, SECRET(), { expiresIn: "15m" });
}

export function readPinToken(raw: string | undefined, userId: string, lectureId: string): { userId: string; lectureId: string } | null {
  if (!raw) return null;
  try {
    const p = jwt.verify(raw, SECRET()) as { sub?: string; lec?: string; type?: string };
    if (p.type !== "pin" || p.sub !== userId || p.lec !== lectureId) return null;
    return { userId: p.sub!, lectureId: p.lec! };
  } catch {
    return null;
  }
}

// --- Templates ---------------------------------------------------------------

export interface Candidate {
  subject: "STUDENT" | "FACULTY";
  id: string; // studentId or userId
  vectors: Float32Array[];
}

/** Purpose string bound into the ciphertext: a template can't be moved to another person's row. */
export const templatePurpose = (subjectId: string) => `face-template:${subjectId}`;

export function packEmbedding(v: Float32Array, subjectId: string): string {
  return encrypt(embeddingToBase64(v), templatePurpose(subjectId));
}

export function unpackEmbedding(row: { id: string; embedding: string; studentId: string | null; userId: string | null }): Float32Array {
  const subjectId = row.studentId ?? row.userId;
  try {
    if (!subjectId) throw new Error("template has no owner");
    return embeddingFromBase64(decrypt(row.embedding, templatePurpose(subjectId)));
  } catch (err) {
    // Fail closed: never skip a bad template (that would silently change who can match) and never fall back to plaintext.
    console.error(`[face] cannot decrypt template ${row.id}:`, err instanceof Error ? err.message : err);
    throw new ApiError(503, "BIOMETRIC_UNAVAILABLE", "Face data can't be read right now. Contact support.");
  }
}

// Decrypting every template on every scan doesn't scale (a kiosk scans about once
// a second). Keep decrypted vectors in memory per institute+subject; explicitly
// invalidated on any enrol/remove/deactivate, with a short TTL as a safety net
// for multi-instance deployments where another process changed the data.
const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 40;
const templateCache = new Map<string, { at: number; byId: Map<string, Float32Array[]> }>();

export function invalidateFaceCache(instituteId: string): void {
  for (const key of templateCache.keys()) if (key.startsWith(`${instituteId}:`)) templateCache.delete(key);
}

const inFlight = new Map<string, Promise<Map<string, Float32Array[]>>>();

async function readTemplates(instituteId: string, subject: "STUDENT" | "FACULTY", includePending: boolean) {
  const rows = await prisma.faceTemplate.findMany({
    // Older model versions are ignored (they'd compare meaninglessly); unreviewed
    // templates are ignored for matching and only considered by the duplicate check.
    where: { instituteId, subject, modelVersion: MODEL_VERSION, status: includePending ? { in: ["APPROVED", "PENDING"] } : "APPROVED" },
    select: { id: true, studentId: true, userId: true, embedding: true },
  });
  const byId = new Map<string, Float32Array[]>();
  for (const r of rows) {
    const id = (subject === "STUDENT" ? r.studentId : r.userId)!;
    const list = byId.get(id) ?? [];
    list.push(unpackEmbedding(r));
    byId.set(id, list);
  }
  return byId;
}

async function cachedTemplates(instituteId: string, subject: "STUDENT" | "FACULTY") {
  const key = `${instituteId}:${subject}`;
  const hit = templateCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.byId;
  // One load at a time per key, so a burst of scans doesn't decrypt the same rows N times.
  let pending = inFlight.get(key);
  if (!pending) {
    pending = readTemplates(instituteId, subject, false)
      .then((byId) => {
        if (templateCache.size >= CACHE_MAX_ENTRIES) templateCache.delete(templateCache.keys().next().value!);
        templateCache.set(key, { at: Date.now(), byId });
        return byId;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

/** Uncached, includes PENDING enrolments: used only for the "already enrolled as someone else" check. */
export async function loadCandidatesForDuplicateCheck(instituteId: string, subject: "STUDENT" | "FACULTY"): Promise<Candidate[]> {
  const byId = await readTemplates(instituteId, subject, true);
  return [...byId].map(([id, vectors]) => ({ subject, id, vectors }));
}

export async function loadCandidates(
  instituteId: string,
  where: { subject: "STUDENT" | "FACULTY"; ids?: string[] }
): Promise<Candidate[]> {
  const byId = await cachedTemplates(instituteId, where.subject);
  const ids = where.ids ?? [...byId.keys()];
  const out: Candidate[] = [];
  for (const id of ids) {
    const vectors = byId.get(id);
    if (vectors?.length) out.push({ subject: where.subject, id, vectors });
  }
  return out;
}

/** Best cosine similarity of a probe against every template of a candidate. */
export function bestScore(probe: Float32Array, c: Candidate): number {
  let best = -1;
  for (const v of c.vectors) best = Math.max(best, cosine(probe, v));
  return best;
}

/** 1:N — best candidate plus the runner-up (margin guards against near-ties between look-alikes). */
export function identify(probe: Float32Array, candidates: Candidate[]) {
  let best: { id: string; score: number } | null = null;
  let second = -1;
  for (const c of candidates) {
    const score = bestScore(probe, c);
    if (!best || score > best.score) {
      if (best) second = Math.max(second, best.score);
      best = { id: c.id, score };
    } else second = Math.max(second, score);
  }
  return { best, second };
}

/** Minimum gap between best and second-best match accepted at a kiosk. */
export const KIOSK_MARGIN = 0.05;

/**
 * Server-side gate for marking attendance. Applies ONLY to a FACULTY user, only
 * when SuperAdmin enabled the module AND the institute turned on faculty
 * verification and/or PIN verification — in every other case it's a no-op
 * returning MANUAL, so existing behaviour is untouched.
 *
 * Token check order:
 *  1. If facultyVerifyEnabled → require x-face-token.
 *  2. If facultyPinEnabled → require x-pin-token (independent of face).
 */
export async function faceGate(
  req: { user?: { id: string; role: string }; tenantId?: string; headers: Record<string, string | string[] | undefined> },
  lectureId: string
): Promise<{ method: "MANUAL" | "FACULTY_FACE"; faceScore: number | null }> {
  const manual = { method: "MANUAL" as const, faceScore: null };
  if (!req.user || req.user.role !== "FACULTY" || !req.tenantId) return manual;
  if (!(await isFaceModuleActive(req.tenantId))) return manual;
  const cfg = await getFaceConfig(req.tenantId);

  let result: { method: "MANUAL" | "FACULTY_FACE"; faceScore: number | null } = manual;

  // --- Face verification ---
  if (cfg.facultyVerifyEnabled) {
    const raw = req.headers["x-face-token"];
    const tok = readFaceToken(Array.isArray(raw) ? raw[0] : raw, req.user.id, lectureId);
    if (!tok) {
      throw new ApiError(403, "FACE_VERIFICATION_REQUIRED", "Verify your face before marking attendance for this lecture.");
    }
    result = tok.score > 0 ? { method: "FACULTY_FACE", faceScore: tok.score } : manual;
  }

  // --- PIN verification (independent) ---
  if ((cfg as typeof cfg & { facultyPinEnabled?: boolean }).facultyPinEnabled) {
    const rawPin = req.headers["x-pin-token"];
    const pinTok = readPinToken(Array.isArray(rawPin) ? rawPin[0] : rawPin, req.user.id, lectureId);
    if (!pinTok) {
      throw new ApiError(403, "PIN_VERIFICATION_REQUIRED", "Enter your attendance PIN before marking attendance for this lecture.");
    }
  }

  return result;
}

// --- Admin alerts ------------------------------------------------------------

const alertedAt = new Map<string, number>();

/** In-app notification to the institute's admins (and its Owner), at most once per `dedupeMs` per key. */
export async function alertAdmins(
  instituteId: string,
  key: string,
  dedupeMs: number,
  n: { type: string; title: string; body: string; metadata?: Record<string, unknown> }
): Promise<void> {
  const k = `${instituteId}:${key}`;
  const last = alertedAt.get(k);
  if (last && Date.now() - last < dedupeMs) return;
  alertedAt.set(k, Date.now());
  if (alertedAt.size > 2000) alertedAt.delete(alertedAt.keys().next().value!);
  try {
    const [admins, inst] = await Promise.all([
      prisma.user.findMany({ where: { instituteId, role: "ADMIN", isActive: true }, select: { id: true } }),
      prisma.institute.findUnique({ where: { id: instituteId }, select: { organization: { select: { ownerId: true } } } }),
    ]);
    const ids = new Set(admins.map((a) => a.id));
    if (inst?.organization.ownerId) ids.add(inst.organization.ownerId);
    await Promise.all([...ids].map((userId) => notify({ instituteId, userId, ...n })));
  } catch (err) {
    console.warn("[face] could not send admin alert:", err instanceof Error ? err.message : err);
  }
}

/** Encryption must work before we accept an enrolment — fail with a clear 503, not a 500 mid-request. */
export function assertFaceStorageReady(): void {
  try {
    decrypt(encrypt("ok"));
  } catch {
    throw new ApiError(503, "BIOMETRIC_UNAVAILABLE", "Face storage isn't configured on the server (ENCRYPTION_KEY). Contact support.");
  }
}
