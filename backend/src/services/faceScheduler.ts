import { prisma } from "../lib/prisma.js";
import { addDays, todayDateOnly } from "../lib/dateOnly.js";
import { deriveRoster } from "../lib/lectureShared.js";
import { purgeExpiredChallenges, invalidateFaceCache } from "../face/service.js";

/**
 * Background jobs for face attendance:
 *
 * 1. Lecture-end sweep — for institutes with student face attendance on, once a
 *    lecture has ended (+ grace), students who never scanned are marked ABSENT
 *    (method AUTO_ABSENT). Deliberately conservative:
 *      - only if at least one student DID scan at a kiosk (so a dead kiosk can't
 *        mark a whole class absent), and
 *      - only if nobody has saved the roster by hand (staff always win).
 * 2. Retention — FaceCheck audit rows older than the institute's retention
 *    window are deleted.
 *
 * Both are idempotent and safe with several app instances: a lecture is claimed
 * with a conditional update before it is touched.
 */

const IST_MS = 5.5 * 60 * 60 * 1000;

function nowIst() {
  return new Date(Date.now() + IST_MS);
}

export async function runLectureSweep(): Promise<{ closed: number; absentMarked: number }> {
  const today = todayDateOnly();
  const ist = nowIst();
  const nowMinutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();

  const lectures = await prisma.lecture.findMany({
    where: {
      autoClosedAt: null,
      cancelledAt: null,
      date: { in: [addDays(today, -1), today] },
      institute: {
        isActive: true,
        faceConfig: { is: { studentFaceEnabled: true, autoAbsentEnabled: true } },
        modules: { some: { isActive: true, module: { code: "FACE_ATTENDANCE" } } },
      },
    },
    include: { institute: { select: { faceConfig: { select: { autoAbsentGraceMinutes: true } } } } },
  });

  let closed = 0;
  let absentMarked = 0;
  for (const l of lectures) {
    const grace = l.institute.faceConfig?.autoAbsentGraceMinutes ?? 10;
    const endMinutes = l.endTime.getUTCHours() * 60 + l.endTime.getUTCMinutes();
    const ended = l.date < today || nowMinutes >= endMinutes + grace;
    if (!ended) continue;

    // Claim it — only one process proceeds.
    const claim = await prisma.lecture.updateMany({ where: { id: l.id, autoClosedAt: null }, data: { autoClosedAt: new Date() } });
    if (claim.count === 0) continue;
    closed++;

    const [kioskScans, humanSaved] = await Promise.all([
      prisma.attendanceRecord.count({ where: { lectureId: l.id, method: "KIOSK_FACE" } }),
      prisma.attendanceRecord.count({ where: { lectureId: l.id, markedById: { not: null } } }),
    ]);
    if (kioskScans === 0 || humanSaved > 0) continue;

    const [roster, existing] = await Promise.all([
      deriveRoster(l.batchId, l.date, l.subjectId),
      prisma.attendanceRecord.findMany({ where: { lectureId: l.id }, select: { studentId: true } }),
    ]);
    const have = new Set(existing.map((e) => e.studentId));
    const missing = roster.filter((s) => !have.has(s.id));
    if (missing.length === 0) continue;
    await prisma.attendanceRecord.createMany({
      data: missing.map((s) => ({ lectureId: l.id, studentId: s.id, status: "ABSENT" as const, method: "AUTO_ABSENT" as const })),
      skipDuplicates: true,
    });
    absentMarked += missing.length;
  }
  return { closed, absentMarked };
}

export async function runRetention(): Promise<number> {
  const day = 86_400_000;
  const configs = await prisma.faceAttendanceConfig.findMany({ select: { instituteId: true, checkRetentionDays: true } });
  let removed = 0;
  for (const c of configs) {
    const r = await prisma.faceCheck.deleteMany({ where: { instituteId: c.instituteId, createdAt: { lt: new Date(Date.now() - c.checkRetentionDays * day) } } });
    removed += r.count;
  }
  // Registrations nobody reviewed within two weeks are dropped (with their snapshot and templates).
  const stale = await prisma.faceEnrollment.findMany({ where: { status: "PENDING", submittedAt: { lt: new Date(Date.now() - 14 * day) } }, select: { id: true, instituteId: true } });
  if (stale.length) {
    await prisma.faceEnrollment.deleteMany({ where: { id: { in: stale.map((e) => e.id) } } }); // templates cascade
    for (const inst of new Set(stale.map((e) => e.instituteId))) invalidateFaceCache(inst);
  }
  // Review snapshots of decided registrations should already be gone; belt and braces.
  await prisma.faceEnrollment.updateMany({ where: { status: { not: "PENDING" }, snapshot: { not: null } }, data: { snapshot: null } });
  removed += stale.length + (await purgeExpiredChallenges());
  const rest = await prisma.faceCheck.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 180 * day) }, institute: { faceConfig: null } } });
  return removed + rest.count;
}

let timer: NodeJS.Timeout | null = null;
let lastRetention = 0;

export function startFaceScheduler(): void {
  if (process.env.FACE_SCHEDULER === "off") {
    console.log("[face] scheduler disabled via FACE_SCHEDULER=off");
    return;
  }
  if (timer) return;

  async function tick() {
    try {
      const { closed, absentMarked } = await runLectureSweep();
      if (closed || absentMarked) console.log(`[face] sweep closed=${closed} absentMarked=${absentMarked}`);
      if (Date.now() - lastRetention > 6 * 60 * 60_000) {
        lastRetention = Date.now();
        const removed = await runRetention();
        if (removed) console.log(`[face] retention removed ${removed} old face-check rows`);
      }
    } catch (err) {
      console.error("[face] scheduler pass failed:", err);
    }
  }

  setTimeout(tick, 20_000);
  timer = setInterval(tick, 60_000);
  timer.unref?.();
}
