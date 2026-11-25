import { z } from "zod";
import { prisma } from "./prisma.js";
import { ApiError } from "./http.js";
import { addDays, toDateOnly, todayDateOnly } from "./dateOnly.js";

/// Attendance statuses that mean "this student was actually in the room" —
/// the gate for entering test marks (marks for an absentee are always a
/// data-entry mistake).
export const PRESENT_STATUSES = ["PRESENT", "PRESENT_BIOMETRIC", "LATE"] as const;

export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Time must be in HH:mm format");

/** @db.Time columns round-trip as a Date pinned to 1970-01-01 UTC. */
export function toTimeDate(hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(1970, 0, 1, h, m));
}

export function toTimeString(d: Date): string {
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export const lectureInclude = {
  batch: { include: { course: { select: { id: true, name: true, code: true } } } },
  subject: { select: { id: true, name: true, shortCode: true } },
  faculty: { select: { id: true, fullName: true } },
  room: { select: { id: true, name: true, code: true, capacity: true, building: true, geoEnabled: true, geoLat: true, geoLng: true, geoRadiusM: true } },
  test: { select: { id: true, title: true, totalMarks: true } },
  institute: { select: { id: true, facultyUpdateWindowHours: true } },
} as const;

export function serializeLecture(l: {
  id: string;
  kind: string;
  testId: string | null;
  date: Date;
  startTime: Date;
  endTime: Date;
  cancelledAt: Date | null;
  cancelReason: string | null;
  note: string | null;
  geoOutOfZone?: boolean | null;
  geofenceReason?: string | null;
  batch: { id: string; name: string; course: { id: string; name: string; code: string } };
  subject: { id: string; name: string; shortCode: string };
  faculty: { id: string; fullName: string };
  room?: { id: string; name: string; code: string | null; capacity: number | null; building: string | null; geoEnabled?: boolean; geoLat?: number | null; geoLng?: number | null; geoRadiusM?: number | null } | null;
  test?: { id: string; title: string; totalMarks: number } | null;
}) {
  return {
    id: l.id,
    kind: l.kind,
    testId: l.testId,
    testTitle: l.test?.title ?? null,
    date: l.date,
    startTime: toTimeString(l.startTime),
    endTime: toTimeString(l.endTime),
    cancelled: l.cancelledAt !== null,
    cancelReason: l.cancelReason,
    note: l.note,
    geoOutOfZone: l.geoOutOfZone ?? false,
    geofenceReason: l.geofenceReason ?? null,
    batch: { id: l.batch.id, name: l.batch.name, course: l.batch.course },
    subject: { id: l.subject.id, name: l.subject.name, shortCode: l.subject.shortCode },
    faculty: l.faculty,
    room: l.room ? {
      id: l.room.id,
      name: l.room.name,
      code: l.room.code,
      capacity: l.room.capacity,
      building: l.room.building,
      geoEnabled: l.room.geoEnabled ?? false,
      geoLat: l.room.geoLat ?? null,
      geoLng: l.room.geoLng ?? null,
      geoRadiusM: l.room.geoRadiusM ?? 200,
    } : null,
  };
}

/// The roster is derived per-read from StudentBatch rows active on `date`, so
/// it never goes stale when a student is later moved between batches.
///
/// `subjectId` (the lecture's own subject) narrows the roster further, but
/// **only on a SUBJECT_WISE course**: there, a student appears solely on the
/// subjects they actually enrolled in, so someone who opted out of Biology is
/// absent from Biology lectures while still on every other subject's. On a
/// FLAT course the argument is ignored entirely and the result is byte-for-byte
/// what it has always been. Callers should always pass `lecture.subjectId` —
/// the mode check lives here, not at the call sites. See changes-phase8.md §8c.
export async function deriveRoster(batchId: string, date: Date, subjectId?: string) {
  let subjectScoped = false;
  if (subjectId) {
    const batch = await prisma.batch.findUnique({
      where: { id: batchId },
      select: { course: { select: { feeMode: true } } },
    });
    subjectScoped = batch?.course.feeMode === "SUBJECT_WISE";
  }

  const rows = await prisma.studentBatch.findMany({
    where: {
      batchId,
      joinedAt: { lte: date },
      OR: [{ leftAt: null }, { leftAt: { gte: date } }],
      ...(subjectScoped
        ? {
            student: {
              subjects: {
                // Date-windowed rather than `isActive`, deliberately: dropping a
                // subject sets leftAt to that day, and a student who *was*
                // enrolled must still appear on rosters from before they left —
                // otherwise their existing attendance records would belong to
                // lectures whose roster says they were never there. Exactly the
                // filter StudentBatch itself uses, one level down.
                some: {
                  subjectId,
                  joinedAt: { lte: date },
                  OR: [{ leftAt: null }, { leftAt: { gte: date } }],
                },
              },
            },
          }
        : {}),
    },
    include: { student: { select: { id: true, name: true, studentCode: true } } },
    orderBy: [{ student: { name: "asc" } }, { joinedAt: "desc" }],
  });

  // Deduplicate by student.id in case a student has multiple enrollment records
  // (e.g. boundary day between batch reassignment or historical re-enrollment)
  const seen = new Set<string>();
  const roster: Array<{ id: string; name: string; studentCode: string }> = [];
  for (const r of rows) {
    if (!seen.has(r.student.id)) {
      seen.add(r.student.id);
      roster.push(r.student);
    }
  }
  return roster;
}

export function assertCanActOnLecture(req: { user?: { role: string; id: string } }, facultyId: string) {
  if (req.user!.role === "FACULTY" && facultyId !== req.user!.id) {
    throw ApiError.forbidden("You can only manage your own sessions");
  }
}

/**
 * Calculates the exact UTC instant (in epoch ms) when a lecture ends in IST.
 * lectureDate is Date in IST calendar day.
 * endTime is @db.Time (1970-01-01 UTC with hours and minutes).
 */
export function getLectureEndTimestamp(lectureDate: Date, endTime?: Date | null): number {
  const y = lectureDate.getUTCFullYear();
  const m = lectureDate.getUTCMonth();
  const d = lectureDate.getUTCDate();
  const h = endTime ? endTime.getUTCHours() : 23;
  const min = endTime ? endTime.getUTCMinutes() : 59;
  // Convert IST (UTC+5:30) to epoch ms
  return Date.UTC(y, m, d, h, min) - 5.5 * 60 * 60 * 1000;
}

/**
 * Checks if the update/marking window has expired for faculty.
 * windowHours: institute-level configured window in hours (defaults to 48 hours).
 */
export function isLectureWindowExpired(
  lecture: { date: Date; endTime?: Date | null },
  windowHours: number = 48,
  now: Date = new Date()
): boolean {
  const endMs = getLectureEndTimestamp(lecture.date, lecture.endTime);
  const windowMs = windowHours * 60 * 60 * 1000;
  return now.getTime() > endMs + windowMs;
}

/** Checks if the attendance marking window for a lecture has passed for FACULTY. */
export function isAttendanceWindowExpired(
  lectureDate: Date,
  endTime?: Date | null,
  windowHours: number = 48,
  now: Date = new Date()
): boolean {
  return isLectureWindowExpired({ date: lectureDate, endTime }, windowHours, now);
}

export function assertCanMarkAttendance(
  req: { user?: { role: string } },
  lecture: { date: Date; endTime?: Date | null },
  windowHours: number = 48
) {
  if (req.user?.role === "FACULTY" && isLectureWindowExpired(lecture, windowHours)) {
    throw ApiError.forbidden(
      `The attendance marking window for this lecture closed ${windowHours} hours after the session ended. Contact an administrator to record backdated attendance.`
    );
  }
}

export function assertCanUpdateLecture(
  req: { user?: { role: string; id: string } },
  lecture: { facultyId: string; date: Date; endTime?: Date | null },
  windowHours: number = 48
) {
  assertCanActOnLecture(req, lecture.facultyId);
  if (req.user?.role === "FACULTY" && isLectureWindowExpired(lecture, windowHours)) {
    throw ApiError.forbidden(
      `The window to modify this lecture closed ${windowHours} hours after the session ended. Contact an administrator to make changes.`
    );
  }
}
