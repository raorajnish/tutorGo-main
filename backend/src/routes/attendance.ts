  import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/http.js";
import { authenticate, requireInstitute, requireModule, requireRoles } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import {
  assertCanActOnLecture,
  assertCanMarkAttendance,
  assertCanUpdateLecture,
  deriveRoster,
  deriveRosterCountsForLectures,
  lectureInclude,
  serializeLecture,
  timeSchema,
  toTimeDate,
  toTimeString,
} from "../lib/lectureShared.js";
import { toDateOnly, todayDateOnly } from "../lib/dateOnly.js";
import { toCsv } from "../lib/csv.js";
import { notifyBatch } from "../services/studentNotify.js";
import { auditLog } from "../services/audit.js";
import { faceGate, isFaceModuleActive, getFaceConfig } from "../face/service.js";

export const attendanceRouter = Router();

attendanceRouter.use(authenticate, requireInstitute, requireModule("ATTENDANCE"));

const SCHEDULE_ROLES = ["OWNER", "ADMIN", "RECEPTION", "FACULTY"] as const;
const STATUS_ENUM = z.enum(["PRESENT", "ABSENT", "LEAVE", "LATE", "HOLIDAY", "PRESENT_BIOMETRIC"]);

function facultyScope(req: { user?: { role: string; id: string } }): string | undefined {
  return req.user!.role === "FACULTY" ? req.user!.id : undefined;
}

function parseDateQuery(raw: unknown, label = "date"): Date | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`Invalid ${label} parameter`);
  return toDateOnly(d);
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function verifyAndRecordGeofence(
  req: { user?: { role: string }; tenantId?: string },
  lecture: {
    id: string;
    geoOutOfZone: boolean | null;
    room: { geoEnabled: boolean; geoLat: number | null; geoLng: number | null; geoRadiusM: number | null } | null;
  },
  body: { geoLat?: number; geoLng?: number; geoOutOfZone?: boolean; geofenceReason?: string }
): Promise<boolean> {
  const instituteId = req.tenantId!;
  if (req.user!.role !== "FACULTY" || !(await isFaceModuleActive(instituteId))) return false;

  const faceCfg = await getFaceConfig(instituteId);
  if (!(faceCfg as typeof faceCfg & { geofenceEnabled?: boolean }).geofenceEnabled) return false;

  let zones: Array<{ lat: number; lng: number; radiusM: number }> = [];
  if (lecture.room?.geoEnabled && lecture.room.geoLat != null && lecture.room.geoLng != null) {
    zones = [{ lat: lecture.room.geoLat, lng: lecture.room.geoLng, radiusM: lecture.room.geoRadiusM ?? 200 }];
  } else {
    zones = await prisma.instituteGeofence.findMany({
      where: { instituteId, isActive: true },
      select: { lat: true, lng: true, radiusM: true },
    });
  }

  let outOfZone = false;
  if (zones.length > 0) {
    if (body.geoLat !== undefined && body.geoLng !== undefined) {
      outOfZone = !zones.some((z) => haversineMeters(body.geoLat!, body.geoLng!, z.lat, z.lng) <= z.radiusM);
    } else {
      outOfZone = true;
    }
  }

  if (outOfZone) {
    if (!body.geofenceReason || body.geofenceReason.trim() === "") {
      throw ApiError.badRequest(
        "Please provide a reason for marking attendance outside the permitted zone.",
        "GEO_REASON_REQUIRED"
      );
    }
    await prisma.lecture.update({
      where: { id: lecture.id },
      data: { geoOutOfZone: true, geofenceReason: body.geofenceReason.trim() },
    });
    return true;
  }

  if (lecture.geoOutOfZone) {
    await prisma.lecture.update({
      where: { id: lecture.id },
      data: { geoOutOfZone: false, geofenceReason: null },
    });
  }
  return false;
}

async function assertNoLectureClashes(params: {
  instituteId: string;
  date: Date;
  startTime: string;
  endTime: string;
  batchId: string;
  facultyId: string;
  roomId?: string | null;
  excludeLectureId?: string;
}) {
  const startDt = toTimeDate(params.startTime);
  const endDt = toTimeDate(params.endTime);
  const clashes = await prisma.lecture.findMany({
    where: {
      instituteId: params.instituteId,
      date: params.date,
      cancelledAt: null,
      id: params.excludeLectureId ? { not: params.excludeLectureId } : undefined,
      startTime: { lt: endDt },
      endTime: { gt: startDt },
      OR: [
        { batchId: params.batchId },
        { facultyId: params.facultyId },
        ...(params.roomId ? [{ roomId: params.roomId }] : []),
      ],
    },
    include: lectureInclude,
  });

  for (const l of clashes) {
    if (l.batchId === params.batchId) {
      throw ApiError.conflict(
        `Batch "${l.batch.name}" already has a session (${l.subject.name}) scheduled from ${toTimeString(l.startTime)} to ${toTimeString(l.endTime)} on this date.`
      );
    }
    if (l.facultyId === params.facultyId) {
      throw ApiError.conflict(
        `Faculty member ${l.faculty.fullName} is already teaching ${l.subject.name} (Batch "${l.batch.name}") from ${toTimeString(l.startTime)} to ${toTimeString(l.endTime)} on this date.`
      );
    }
    if (params.roomId && l.roomId === params.roomId && l.room) {
      throw ApiError.conflict(
        `Room "${l.room.name}" is already occupied from ${toTimeString(l.startTime)} to ${toTimeString(l.endTime)} by Batch "${l.batch.name}" (${l.subject.name}).`
      );
    }
  }
}

async function loadFaceEnrichment(instituteId: string, lectureIds: string[]) {
  const faceOn = lectureIds.length > 0 && (await isFaceModuleActive(instituteId));
  if (!faceOn) return { faceOn: false as const, faceChecks: [], kioskCounts: [] };

  const [faceChecks, kioskCounts] = await Promise.all([
    prisma.faceCheck.findMany({
      where: { instituteId, subject: "FACULTY", deviceId: null, lectureId: { in: lectureIds }, result: { in: ["PASSED", "OVERRIDE"] } },
      orderBy: { createdAt: "desc" },
      select: { lectureId: true, result: true, score: true, createdAt: true },
    }),
    prisma.attendanceRecord.groupBy({ by: ["lectureId"], where: { lectureId: { in: lectureIds }, method: "KIOSK_FACE" }, _count: true }),
  ]);
  return { faceOn: true as const, faceChecks, kioskCounts };
}

async function buildLectureSummaries(
  lectures: Array<Parameters<typeof serializeLecture>[0] & { batchId: string; subjectId: string }>
) {
  const ids = lectures.map((l) => l.id);
  const [counts, rosterCounts] = await Promise.all([
    ids.length > 0
      ? prisma.attendanceRecord.groupBy({ by: ["lectureId", "status"], where: { lectureId: { in: ids } }, _count: true })
      : Promise.resolve([]),
    deriveRosterCountsForLectures(lectures),
  ]);

  return lectures.map((l) => {
    const lectureCounts = counts.filter((c) => c.lectureId === l.id);
    const byStatus = (st: string) => lectureCounts.find((c) => c.status === st)?._count ?? 0;
    const markedCount = lectureCounts.reduce((sum, c) => sum + c._count, 0);
    const expected = rosterCounts.get(l.id) ?? 0;
    return {
      ...serializeLecture(l),
      markedCount,
      expected,
      present: byStatus("PRESENT") + byStatus("PRESENT_BIOMETRIC") + byStatus("LATE"),
      absent: byStatus("ABSENT"),
      leave: byStatus("LEAVE"),
      late: byStatus("LATE"),
      holiday: byStatus("HOLIDAY"),
      unmarked: Math.max(0, expected - markedCount),
    };
  });
}

async function loadLecture(id: string, instituteId: string) {
  const lecture = await prisma.lecture.findUnique({ where: { id }, include: lectureInclude });
  if (!lecture || lecture.instituteId !== instituteId) throw ApiError.notFound("Lecture not found");
  return lecture;
}

/// Faculty scheduling their own lecture may only pick a course/subject they're
/// assigned to teach — OWNER/ADMIN/RECEPTION scheduling on a faculty's behalf
/// are never restricted by that faculty's assignments (an admin can override).
async function assertFacultyAssignment(facultyId: string, courseId: string, subjectId: string) {
  const rows = await prisma.facultyAssignment.findMany({ where: { facultyId, courseId } });
  if (rows.length === 0) throw ApiError.forbidden("You are not assigned to teach this course");
  const subjectScoped = rows.filter((r) => r.subjectId !== null);
  if (subjectScoped.length > 0 && !subjectScoped.some((r) => r.subjectId === subjectId)) {
    throw ApiError.forbidden("You are not assigned to teach this subject in this course");
  }
}

attendanceRouter.get("/faculty", requireRoles(...SCHEDULE_ROLES), async (req, res, next) => {
  try {
    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;

    const faculty = await prisma.user.findMany({
      where: {
        instituteId: req.tenantId!,
        role: "FACULTY",
        isActive: true,
        teachingAssignments: courseId ? { some: { courseId } } : undefined,
      },
      select: { id: true, fullName: true },
      orderBy: { fullName: "asc" },
    });
    res.json(faculty);
  } catch (err) {
    next(err);
  }
});


// ---------------------------------------------------------------------------
// Faculty teaching assignments (which courses/subjects a faculty can teach)
// ---------------------------------------------------------------------------

async function resolveAssignments(facultyId: string, instituteId: string) {
  const rows = await prisma.facultyAssignment.findMany({
    where: { facultyId },
    include: {
      course: { select: { id: true, name: true, code: true, instituteId: true } },
      subject: { select: { id: true, name: true, shortCode: true } },
    },
  });

  const byCourse = new Map<
    string,
    { course: { id: string; name: string; code: string; instituteId: string }; subjectIds: string[] | null }
  >();
  for (const row of rows) {
    if (row.course.instituteId !== instituteId) continue;
    const existing = byCourse.get(row.courseId);
    if (row.subjectId === null) {
      byCourse.set(row.courseId, { course: row.course, subjectIds: null });
    } else if (existing?.subjectIds !== null) {
      const subjectIds = existing?.subjectIds ?? [];
      byCourse.set(row.courseId, { course: row.course, subjectIds: [...subjectIds, row.subjectId] });
    }
  }

  const courseIds = [...byCourse.keys()];
  const courseSubjects = await prisma.courseSubject.findMany({
    where: { courseId: { in: courseIds } },
    include: { subject: { select: { id: true, name: true, shortCode: true } } },
  });

  return courseIds.map((courseId) => {
    const entry = byCourse.get(courseId)!;
    const allLinked = courseSubjects.filter((cs) => cs.courseId === courseId).map((cs) => cs.subject);
    const allSubjects = entry.subjectIds === null;
    const subjects = allSubjects ? allLinked : allLinked.filter((s) => entry.subjectIds!.includes(s.id));
    const { instituteId: _instituteId, ...course } = entry.course;
    return { course, allSubjects, subjects };
  });
}

attendanceRouter.get("/faculty/:id/assignments", async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const facultyId = req.params.id as string;
    if (req.user!.role !== "OWNER" && req.user!.role !== "ADMIN" && facultyId !== req.user!.id) {
      throw ApiError.forbidden("You can only view your own assignments");
    }

    const faculty = await prisma.user.findUnique({ where: { id: facultyId } });
    if (!faculty || faculty.instituteId !== instituteId || faculty.role !== "FACULTY") {
      throw ApiError.notFound("Faculty not found");
    }

    res.json(await resolveAssignments(facultyId, instituteId));
  } catch (err) {
    next(err);
  }
});

const assignmentsSchema = z.object({
  assignments: z.array(
    z.object({
      courseId: z.string().min(1),
      subjectIds: z.array(z.string()).default([]),
    })
  ),
});

attendanceRouter.put(
  "/faculty/:id/assignments",
  requireRoles("OWNER", "ADMIN"),
  validateBody(assignmentsSchema),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      const facultyId = req.params.id as string;
      const body = req.body as z.infer<typeof assignmentsSchema>;

      const faculty = await prisma.user.findUnique({ where: { id: facultyId } });
      if (!faculty || faculty.instituteId !== instituteId || faculty.role !== "FACULTY") {
        throw ApiError.notFound("Faculty not found");
      }

      const courseIds = body.assignments.map((a) => a.courseId);
      if (courseIds.length > 0) {
        const courses = await prisma.course.findMany({ where: { id: { in: courseIds }, instituteId } });
        if (courses.length !== new Set(courseIds).size) throw ApiError.badRequest("One or more courses were not found");
      }

      // One query for every course-subject link this request could possibly
      // need, instead of one findMany per assignment — grouped by courseId in
      // memory so each assignment's subjectIds still validates against only
      // its own course's links.
      const allLinks = await prisma.courseSubject.findMany({ where: { courseId: { in: courseIds } } });
      const linkedSubjectIdsByCourse = new Map<string, Set<string>>();
      for (const link of allLinks) {
        if (!linkedSubjectIdsByCourse.has(link.courseId)) linkedSubjectIdsByCourse.set(link.courseId, new Set());
        linkedSubjectIdsByCourse.get(link.courseId)!.add(link.subjectId);
      }
      for (const a of body.assignments) {
        if (a.subjectIds.length === 0) continue;
        const linked = linkedSubjectIdsByCourse.get(a.courseId) ?? new Set();
        if (!a.subjectIds.every((id) => linked.has(id))) {
          throw ApiError.badRequest("One or more subjects are not linked to their course");
        }
      }

      // Flattened to one row array so the whole set is a single createMany
      // instead of one create/createMany per assignment.
      const rows = body.assignments.flatMap((a) =>
        a.subjectIds.length === 0
          ? [{ facultyId, courseId: a.courseId, subjectId: null as string | null }]
          : a.subjectIds.map((subjectId) => ({ facultyId, courseId: a.courseId, subjectId }))
      );

      await prisma.$transaction(async (tx) => {
        await tx.facultyAssignment.deleteMany({ where: { facultyId } });
        if (rows.length > 0) await tx.facultyAssignment.createMany({ data: rows });
      });

      res.json(await resolveAssignments(facultyId, instituteId));
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Lecture scheduling
// ---------------------------------------------------------------------------

attendanceRouter.get("/lectures", requireRoles(...SCHEDULE_ROLES), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const date = parseDateQuery(req.query.date);
    const batchId = typeof req.query.batchId === "string" ? req.query.batchId : undefined;
    const scope = typeof req.query.scope === "string" ? req.query.scope : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    let dateFilter: { gte?: Date; lt?: Date } | Date | undefined;
    if (scope === "upcoming") dateFilter = { gte: todayDateOnly() };
    else if (scope === "history") dateFilter = { lt: todayDateOnly() };
    else if (date) dateFilter = date;

    const lectures = await prisma.lecture.findMany({
      where: {
        instituteId,
        batchId,
        facultyId: facultyScope(req),
        date: dateFilter,
        // A cancelled lecture isn't "upcoming" in any actionable sense —
        // excluded here, but still shown in history/day views for context.
        cancelledAt: scope === "upcoming" ? null : undefined,
      },
      include: lectureInclude,
      orderBy: scope === "upcoming" ? [{ date: "asc" }, { startTime: "asc" }] : [{ date: "desc" }, { startTime: "asc" }],
      take: limit,
    });

    const ids = lectures.map((l) => l.id);
    const [counts, face] = await Promise.all([
      ids.length > 0
        ? prisma.attendanceRecord.groupBy({ by: ["lectureId", "status"], where: { lectureId: { in: ids } }, _count: true })
        : Promise.resolve([]),
      loadFaceEnrichment(instituteId, ids),
    ]);

    res.json(
      lectures.map((l) => {
        const markedCount = counts
          .filter((c) => c.lectureId === l.id)
          .reduce((sum, c) => sum + c._count, 0);
        const base = { ...serializeLecture(l), markedCount };
        if (!face.faceOn) return base;
        const fc = face.faceChecks.find((c) => c.lectureId === l.id);
        return {
          ...base,
          faceVerification: fc ? { result: fc.result, score: fc.score, at: fc.createdAt } : null,
          kioskMarked: face.kioskCounts.find((k) => k.lectureId === l.id)?._count ?? 0,
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

const noteSchema = z.string().max(300, "Note must be 300 characters or fewer");

const createLectureSchema = z.object({
  batchId: z.string().min(1, "Batch is required"),
  subjectId: z.string().min(1, "Subject is required"),
  date: z.coerce.date(),
  startTime: timeSchema,
  endTime: timeSchema,
  facultyId: z.string().optional(),
  roomId: z.string().optional().nullable(),
  note: noteSchema.optional(),
});

/**
 * Fans a lecture event out to the batch's students (changes-phase10.md §10.6).
 *
 * A TEST-kind lecture is announced as the test it actually is — same trigger,
 * richer title, and the test id in metadata so the portal can deep-link to the
 * full paper details rather than showing a bare timetable row. That's why
 * "test details" needs no trigger of its own.
 *
 * Vars match WHATSAPP_PARAM_ORDER for these two types exactly — the order is
 * positional once a template is approved by Meta, so the keys are not free to
 * drift here (see services/dispatch.ts).
 */
async function notifyLecture(
  lecture: {
    id: string;
    kind: string;
    testId: string | null;
    date: Date;
    startTime: Date;
    endTime: Date;
    instituteId: string;
    batchId: string;
    cancelReason: string | null;
    batch: { name: string; course: { name: string } };
    subject: { name: string };
    faculty: { fullName: string };
    test?: { title: string } | null;
  },
  type: "LECTURE_SCHEDULED" | "LECTURE_CANCELLED",
  titlePrefix: string
) {
  const isTest = lecture.kind === "TEST";

  await notifyBatch({
    instituteId: lecture.instituteId,
    batchId: lecture.batchId,
    type,
    title: isTest ? `${titlePrefix} — ${lecture.test?.title ?? "Test"}` : `${titlePrefix} — ${lecture.subject.name}`,
    vars: {
      subject: lecture.subject.name,
      batch: lecture.batch.name,
      course: lecture.batch.course.name,
      date: lecture.date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
      startTime: toTimeString(lecture.startTime),
      endTime: toTimeString(lecture.endTime),
      cancelReason: lecture.cancelReason ?? "",
      note: "",
    },
    metadata: { lectureId: lecture.id, testId: lecture.testId },
  });
}

attendanceRouter.post("/lectures", requireRoles(...SCHEDULE_ROLES), validateBody(createLectureSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createLectureSchema>;
    const instituteId = req.tenantId!;

    const facultyId = body.facultyId ?? (req.user!.role === "FACULTY" ? req.user!.id : undefined);
    if (!facultyId) throw ApiError.badRequest("Faculty is required");
    assertCanActOnLecture(req, facultyId);

    const batch = await prisma.batch.findUnique({ where: { id: body.batchId } });
    if (!batch || batch.instituteId !== instituteId) throw ApiError.badRequest("Batch not found");

    const subjectLink = await prisma.courseSubject.findUnique({
      where: { courseId_subjectId: { courseId: batch.courseId, subjectId: body.subjectId } },
    });
    if (!subjectLink) throw ApiError.badRequest("Selected subject is not linked to this batch's course");

    const faculty = await prisma.user.findUnique({ where: { id: facultyId } });
    if (!faculty || faculty.instituteId !== instituteId || faculty.role !== "FACULTY") {
      throw ApiError.badRequest("Faculty not found");
    }

    if (req.user!.role === "FACULTY") {
      await assertFacultyAssignment(facultyId, batch.courseId, body.subjectId);
    }

    if (body.endTime <= body.startTime) throw ApiError.badRequest("End time must be after start time");

    if (body.roomId) {
      const room = await prisma.room.findUnique({ where: { id: body.roomId } });
      if (!room || room.instituteId !== instituteId) throw ApiError.badRequest("Room not found");
    }

    // Validate clashes across Room, Faculty, and Batch
    await assertNoLectureClashes({
      instituteId,
      date: body.date,
      startTime: body.startTime,
      endTime: body.endTime,
      batchId: body.batchId,
      facultyId,
      roomId: body.roomId || null,
    });

    const lecture = await prisma.lecture.create({
      data: {
        instituteId,
        batchId: body.batchId,
        subjectId: body.subjectId,
        facultyId,
        roomId: body.roomId || null,
        date: body.date,
        startTime: toTimeDate(body.startTime),
        endTime: toTimeDate(body.endTime),
        note: body.note,
      },
      include: lectureInclude,
    });

    await auditLog({
      action: "LECTURE_CREATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Lecture",
      targetId: lecture.id,
      metadata: { batchId: lecture.batchId, subjectId: lecture.subjectId, facultyId: lecture.facultyId },
    });

    // Tell the batch it's been scheduled — in-app for students with a portal
    // login, WhatsApp to parents where a template is connected. Awaited so a
    // template misconfiguration surfaces in logs rather than as an unhandled
    // rejection, but its failure never fails the scheduling itself (see
    // notifyBatch — every channel is best-effort by construction).
    await notifyLecture(lecture, "LECTURE_SCHEDULED", "Lecture scheduled");

    res.status(201).json({ ...serializeLecture(lecture), markedCount: 0 });
  } catch (err) {
    next(err);
  }
});

const bulkLectureItemSchema = z.object({
  subjectId: z.string().min(1, "Subject is required"),
  date: z.coerce.date(),
  startTime: timeSchema,
  endTime: timeSchema,
  facultyId: z.string().optional(),
  roomId: z.string().optional().nullable(),
  note: noteSchema.optional(),
});

const bulkCreateLecturesSchema = z.object({
  batchId: z.string().min(1, "Batch is required"),
  items: z.array(bulkLectureItemSchema).min(1, "At least one lecture is required").max(25, "Maximum 25 lectures at once"),
});

attendanceRouter.post("/lectures/bulk", requireRoles(...SCHEDULE_ROLES), validateBody(bulkCreateLecturesSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof bulkCreateLecturesSchema>;
    const instituteId = req.tenantId!;

    const batch = await prisma.batch.findUnique({ where: { id: body.batchId } });
    if (!batch || batch.instituteId !== instituteId) throw ApiError.badRequest("Batch not found");

    const resolvedItems: Array<{
      subjectId: string;
      facultyId: string;
      roomId: string | null;
      date: Date;
      startTime: string;
      endTime: string;
      note?: string;
    }> = [];

    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i]!;
      const label = `Lecture #${i + 1}`;
      const facultyId = item.facultyId ?? (req.user!.role === "FACULTY" ? req.user!.id : undefined);
      if (!facultyId) throw new ApiError(400, "BAD_REQUEST", `${label}: Faculty is required`, { index: i });
      assertCanActOnLecture(req, facultyId);

      if (item.endTime <= item.startTime) {
        throw new ApiError(400, "BAD_REQUEST", `${label}: End time must be after start time`, { index: i });
      }

      const subjectLink = await prisma.courseSubject.findUnique({
        where: { courseId_subjectId: { courseId: batch.courseId, subjectId: item.subjectId } },
      });
      if (!subjectLink) {
        throw new ApiError(400, "BAD_REQUEST", `${label}: Selected subject is not linked to this batch's course`, { index: i });
      }

      const faculty = await prisma.user.findUnique({ where: { id: facultyId } });
      if (!faculty || faculty.instituteId !== instituteId || faculty.role !== "FACULTY") {
        throw new ApiError(400, "BAD_REQUEST", `${label}: Faculty not found`, { index: i });
      }

      if (req.user!.role === "FACULTY") {
        await assertFacultyAssignment(facultyId, batch.courseId, item.subjectId);
      }

      if (item.roomId) {
        const room = await prisma.room.findUnique({ where: { id: item.roomId } });
        if (!room || room.instituteId !== instituteId) {
          throw new ApiError(400, "BAD_REQUEST", `${label}: Room not found`, { index: i });
        }
      }

      resolvedItems.push({
        subjectId: item.subjectId,
        facultyId,
        roomId: item.roomId || null,
        date: item.date,
        startTime: item.startTime,
        endTime: item.endTime,
        note: item.note,
      });
    }

    // Intra-payload overlap check (all items share the same batch).
    for (let i = 0; i < resolvedItems.length; i++) {
      const a = resolvedItems[i]!;
      const aDate = a.date.toISOString().slice(0, 10);
      for (let j = i + 1; j < resolvedItems.length; j++) {
        const b = resolvedItems[j]!;
        if (b.date.toISOString().slice(0, 10) !== aDate) continue;
        if (a.startTime < b.endTime && a.endTime > b.startTime) {
          throw new ApiError(
            409,
            "CONFLICT",
            `Lecture #${j + 1} (${b.startTime}–${b.endTime}) overlaps Lecture #${i + 1} (${a.startTime}–${a.endTime}) for this batch.`,
            { index: j, conflictWithIndex: i }
          );
        }
      }
    }

    // Validate DB clashes across Room, Faculty, and Batch before creating anything.
    for (let i = 0; i < resolvedItems.length; i++) {
      const item = resolvedItems[i]!;
      try {
        await assertNoLectureClashes({
          instituteId,
          date: item.date,
          startTime: item.startTime,
          endTime: item.endTime,
          batchId: body.batchId,
          facultyId: item.facultyId,
          roomId: item.roomId,
        });
      } catch (err) {
        if (err instanceof ApiError) {
          throw new ApiError(err.status, err.code, `Lecture #${i + 1}: ${err.message}`, { index: i });
        }
        throw err;
      }
    }

    const created = await prisma.$transaction(
      resolvedItems.map((item) =>
        prisma.lecture.create({
          data: {
            instituteId,
            batchId: body.batchId,
            subjectId: item.subjectId,
            facultyId: item.facultyId,
            roomId: item.roomId,
            date: item.date,
            startTime: toTimeDate(item.startTime),
            endTime: toTimeDate(item.endTime),
            note: item.note,
          },
          include: lectureInclude,
        })
      )
    );

    await Promise.all(
      created.map(async (lecture) => {
        await auditLog({
          action: "LECTURE_CREATED",
          instituteId,
          organizationId: req.user!.organizationId,
          userId: req.user!.id,
          targetType: "Lecture",
          targetId: lecture.id,
          metadata: { batchId: lecture.batchId, subjectId: lecture.subjectId, facultyId: lecture.facultyId, bulk: true },
        });
        await notifyLecture(lecture, "LECTURE_SCHEDULED", "Lecture scheduled");
      })
    );

    res.status(201).json(created.map((l) => ({ ...serializeLecture(l), markedCount: 0 })));
  } catch (err) {
    next(err);
  }
});

const updateLectureSchema = z.object({
  batchId: z.string().min(1).optional(),
  subjectId: z.string().min(1).optional(),
  date: z.coerce.date().optional(),
  startTime: timeSchema.optional(),
  endTime: timeSchema.optional(),
  facultyId: z.string().optional(),
  roomId: z.string().optional().nullable(),
  note: noteSchema.nullable().optional(),
});

attendanceRouter.patch("/lectures/:id", requireRoles(...SCHEDULE_ROLES), validateBody(updateLectureSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof updateLectureSchema>;
    const lecture = await loadLecture(req.params.id as string, instituteId);
    const windowHours = lecture.institute?.facultyUpdateWindowHours ?? 48;
    assertCanUpdateLecture(req, lecture, windowHours);
    if (body.facultyId) assertCanActOnLecture(req, body.facultyId);
    if (lecture.cancelledAt) throw ApiError.badRequest("This lecture has been cancelled");

    const resolvedBatchId = body.batchId ?? lecture.batch.id;
    const resolvedSubjectId = body.subjectId ?? lecture.subject.id;
    const resolvedFacultyId = body.facultyId ?? lecture.facultyId;
    const resolvedRoomId = body.roomId !== undefined ? (body.roomId || null) : lecture.roomId;
    const resolvedDate = body.date ?? lecture.date;
    const resolvedStartTime = body.startTime ?? toTimeString(lecture.startTime);
    const resolvedEndTime = body.endTime ?? toTimeString(lecture.endTime);

    if (resolvedEndTime <= resolvedStartTime) {
      throw ApiError.badRequest("End time must be after start time");
    }

    if (body.batchId || body.subjectId || req.user!.role === "FACULTY") {
      const resolvedBatch = await prisma.batch.findUnique({ where: { id: resolvedBatchId } });
      if (!resolvedBatch || resolvedBatch.instituteId !== instituteId) throw ApiError.badRequest("Batch not found");

      if (body.batchId || body.subjectId) {
        const subjectLink = await prisma.courseSubject.findUnique({
          where: { courseId_subjectId: { courseId: resolvedBatch.courseId, subjectId: resolvedSubjectId } },
        });
        if (!subjectLink) throw ApiError.badRequest("Selected subject is not linked to this batch's course");
      }

      if (req.user!.role === "FACULTY") {
        await assertFacultyAssignment(lecture.facultyId, resolvedBatch.courseId, resolvedSubjectId);
      }
    }

    if (body.facultyId) {
      const faculty = await prisma.user.findUnique({ where: { id: resolvedFacultyId } });
      if (!faculty || faculty.instituteId !== instituteId || faculty.role !== "FACULTY") {
        throw ApiError.badRequest("Faculty not found");
      }
    }

    if (body.roomId) {
      const room = await prisma.room.findUnique({ where: { id: body.roomId } });
      if (!room || room.instituteId !== instituteId) throw ApiError.badRequest("Room not found");
    }

    await assertNoLectureClashes({
      instituteId,
      date: resolvedDate,
      startTime: resolvedStartTime,
      endTime: resolvedEndTime,
      batchId: resolvedBatchId,
      facultyId: resolvedFacultyId,
      roomId: resolvedRoomId,
      excludeLectureId: lecture.id,
    });

    const updated = await prisma.lecture.update({
      where: { id: lecture.id },
      data: {
        batchId: body.batchId,
        subjectId: body.subjectId,
        date: body.date,
        startTime: body.startTime ? toTimeDate(body.startTime) : undefined,
        endTime: body.endTime ? toTimeDate(body.endTime) : undefined,
        facultyId: body.facultyId,
        roomId: body.roomId !== undefined ? (body.roomId || null) : undefined,
        note: body.note,
      },
      include: lectureInclude,
    });

    await auditLog({
      action: "LECTURE_UPDATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Lecture",
      targetId: lecture.id,
      metadata: body,
    });

    res.json(serializeLecture(updated));
  } catch (err) {
    next(err);
  }
});

attendanceRouter.delete("/lectures/:id", requireRoles(...SCHEDULE_ROLES), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const lecture = await loadLecture(req.params.id as string, instituteId);
    const windowHours = lecture.institute?.facultyUpdateWindowHours ?? 48;
    assertCanUpdateLecture(req, lecture, windowHours);

    const recordCount = await prisma.attendanceRecord.count({ where: { lectureId: lecture.id } });
    if (recordCount > 0) {
      throw ApiError.conflict("This lecture already has recorded attendance and can't be deleted");
    }

    await prisma.lecture.delete({ where: { id: lecture.id } });
    await auditLog({
      action: "LECTURE_DELETED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Lecture",
      targetId: lecture.id,
    });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

const cancelLectureSchema = z.object({
  reason: z.string().min(1, "A reason is required").max(300, "Reason must be 300 characters or fewer"),
});

attendanceRouter.post(
  "/lectures/:id/cancel",
  requireRoles(...SCHEDULE_ROLES),
  validateBody(cancelLectureSchema),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      const body = req.body as z.infer<typeof cancelLectureSchema>;
      const lecture = await loadLecture(req.params.id as string, instituteId);
      assertCanActOnLecture(req, lecture.facultyId);
      if (lecture.cancelledAt) throw ApiError.badRequest("This lecture is already cancelled");

      const updated = await prisma.lecture.update({
        where: { id: lecture.id },
        data: { cancelledAt: new Date(), cancelReason: body.reason },
        include: lectureInclude,
      });

      await auditLog({
        action: "LECTURE_CANCELLED",
        instituteId,
        organizationId: req.user!.organizationId,
        userId: req.user!.id,
        targetType: "Lecture",
        targetId: lecture.id,
        metadata: { reason: body.reason },
      });

      await notifyLecture(updated, "LECTURE_CANCELLED", "Lecture cancelled");

      res.json(serializeLecture(updated));
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Roster + marking
// ---------------------------------------------------------------------------

attendanceRouter.get("/lectures/:id/roster", requireRoles(...SCHEDULE_ROLES), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const lecture = await loadLecture(req.params.id as string, instituteId);
    // Viewing the roster is read-only — faculty may view their own past
    // lectures even after the 48h edit window closes (writes remain gated by
    // assertCanMarkAttendance on POST /mark and /mark-all-present).
    assertCanActOnLecture(req, lecture.facultyId);
    const roster = await deriveRoster(lecture.batchId, lecture.date, lecture.subjectId);

    const records = await prisma.attendanceRecord.findMany({ where: { lectureId: lecture.id } });
    const markedByIds = [...new Set(records.map((r) => r.markedById).filter((id): id is string => !!id))];
    const markers = await prisma.user.findMany({ where: { id: { in: markedByIds } }, select: { id: true, fullName: true } });
    const markerNames = new Map(markers.map((m) => [m.id, m.fullName]));
    const byStudent = new Map(records.map((r) => [r.studentId, r]));

    res.json(
      roster.map((s) => {
        const record = byStudent.get(s.id);
        return {
          student: s,
          status: record?.status ?? null,
          markedAt: record?.markedAt ?? null,
          method: record?.method ?? null,
          faceScore: record?.faceScore ?? null,
          markedByName: (record?.markedById && markerNames.get(record.markedById)) ?? null,
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

const markSchema = z.object({
  records: z
    .array(z.object({ studentId: z.string().min(1), status: STATUS_ENUM }))
    .min(1, "At least one record is required"),
  geoLat: z.number().min(-90).max(90).optional(),
  geoLng: z.number().min(-180).max(180).optional(),
  geoOutOfZone: z.boolean().optional(),
  geofenceReason: z.string().trim().max(300).optional(),
});

attendanceRouter.post("/lectures/:id/mark", requireRoles(...SCHEDULE_ROLES), validateBody(markSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof markSchema>;
    const lecture = await loadLecture(req.params.id as string, instituteId);
    const windowHours = lecture.institute?.facultyUpdateWindowHours ?? 48;
    assertCanActOnLecture(req, lecture.facultyId);
    assertCanMarkAttendance(req, lecture, windowHours);
    if (lecture.cancelledAt) throw ApiError.badRequest("This lecture was cancelled — attendance can't be marked");
    const gate = await faceGate(req, lecture.id);
    const geoOutOfZone = await verifyAndRecordGeofence(req, lecture, body);

    const dedupedRecords = [...new Map(body.records.map((r) => [r.studentId, r])).values()];
    const roster = await deriveRoster(lecture.batchId, lecture.date, lecture.subjectId);
    const rosterIds = new Set(roster.map((s) => s.id));
    for (const r of dedupedRecords) {
      if (!rosterIds.has(r.studentId)) throw ApiError.badRequest("One or more students are not on this lecture's roster");
    }

    // A record the kiosk (or the lecture-end sweep) wrote, which staff leave
    // unchanged, keeps its provenance (method / score / device); saving only
    // adds "who confirmed it". Anything staff actually change becomes theirs.
    const existing = new Map(
      (await prisma.attendanceRecord.findMany({ where: { lectureId: lecture.id }, select: { studentId: true, status: true, method: true } })).map((e) => [e.studentId, e])
    );

    await prisma.$transaction(
      dedupedRecords.map((r) => {
        const ex = existing.get(r.studentId);
        const unchanged = ex && ex.status === r.status && (ex.method === "KIOSK_FACE" || ex.method === "AUTO_ABSENT");
        return prisma.attendanceRecord.upsert({
          where: { lectureId_studentId: { lectureId: lecture.id, studentId: r.studentId } },
          create: { lectureId: lecture.id, studentId: r.studentId, status: r.status, markedById: req.user!.id, method: gate.method, faceScore: gate.faceScore },
          update: unchanged
            ? { markedById: req.user!.id }
            : { status: r.status, markedById: req.user!.id, markedAt: new Date(), method: gate.method, faceScore: gate.faceScore, faceDeviceId: null },
        });
      })
    );

    await auditLog({
      action: "ATTENDANCE_MARKED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Lecture",
      targetId: lecture.id,
      metadata: { recordCount: dedupedRecords.length, method: gate.method, geoOutOfZone },
    });

    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

const markAllPresentSchema = z.object({
  geoLat: z.number().min(-90).max(90).optional(),
  geoLng: z.number().min(-180).max(180).optional(),
  geoOutOfZone: z.boolean().optional(),
  geofenceReason: z.string().trim().max(300).optional(),
}).optional();

attendanceRouter.post("/lectures/:id/mark-all-present", requireRoles(...SCHEDULE_ROLES), validateBody(markAllPresentSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = (req.body ?? {}) as NonNullable<z.infer<typeof markAllPresentSchema>>;
    const lecture = await loadLecture(req.params.id as string, instituteId);
    const windowHours = lecture.institute?.facultyUpdateWindowHours ?? 48;
    assertCanActOnLecture(req, lecture.facultyId);
    assertCanMarkAttendance(req, lecture, windowHours);
    if (lecture.cancelledAt) throw ApiError.badRequest("This lecture was cancelled — attendance can't be marked");
    const gate = await faceGate(req, lecture.id);
    const geoOutOfZone = await verifyAndRecordGeofence(req, lecture, body);

    const roster = await deriveRoster(lecture.batchId, lecture.date, lecture.subjectId);
    const existing = await prisma.attendanceRecord.findMany({
      where: { lectureId: lecture.id },
      select: { studentId: true, method: true },
    });
    // Only skip students already marked by staff or kiosk; AUTO_ABSENT rows
    // should be overridden when staff explicitly mark everyone present.
    const keepExisting = new Set(existing.filter((r) => r.method !== "AUTO_ABSENT").map((r) => r.studentId));
    const toMark = roster.filter((s) => !keepExisting.has(s.id));

    if (toMark.length > 0) {
      await prisma.$transaction(
        toMark.map((s) =>
          prisma.attendanceRecord.upsert({
            where: { lectureId_studentId: { lectureId: lecture.id, studentId: s.id } },
            create: { lectureId: lecture.id, studentId: s.id, status: "PRESENT", markedById: req.user!.id, method: gate.method, faceScore: gate.faceScore },
            update: { status: "PRESENT", markedById: req.user!.id, markedAt: new Date(), method: gate.method, faceScore: gate.faceScore, faceDeviceId: null },
          })
        )
      );
    }

    await auditLog({
      action: "ATTENDANCE_MARKED_ALL_PRESENT",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Lecture",
      targetId: lecture.id,
      metadata: { markedCount: toMark.length, method: gate.method, geoOutOfZone },
    });

    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Daily summary
// ---------------------------------------------------------------------------

attendanceRouter.get("/summary", requireRoles(...SCHEDULE_ROLES), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const date = parseDateQuery(req.query.date) ?? todayDateOnly();

    const lectures = await prisma.lecture.findMany({
      where: { instituteId, date, facultyId: facultyScope(req) },
      include: lectureInclude,
      orderBy: { startTime: "asc" },
    });

    res.json(await buildLectureSummaries(lectures));
  } catch (err) {
    next(err);
  }
});

/** Same query and per-lecture math as GET /summary — the export mirrors
 * whatever date is on screen. OWNER/ADMIN only (changes-phase10.md §10.5),
 * tighter than /summary itself, which any staff role with the module can view. */
attendanceRouter.get("/summary/export.csv", requireRoles("OWNER", "ADMIN"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const date = parseDateQuery(req.query.date) ?? todayDateOnly();

    const lectures = await prisma.lecture.findMany({
      where: { instituteId, date },
      include: lectureInclude,
      orderBy: { startTime: "asc" },
    });

    const summary = await buildLectureSummaries(lectures);

    const rows = [
      ["Time", "Batch", "Course", "Subject", "Faculty", "Expected", "Present", "Absent", "Leave", "Late", "Holiday", "Unmarked"],
      ...summary.map((s) => [
        s.startTime,
        s.batch.name,
        s.batch.course.name,
        s.subject.name,
        s.faculty.fullName,
        String(s.expected),
        String(s.present),
        String(s.absent),
        String(s.leave),
        String(s.late),
        String(s.holiday),
        String(s.unmarked),
      ]),
    ];

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="attendance-${date.toISOString().slice(0, 10)}.csv"`);
    res.send(toCsv(rows));
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Past lectures history (server-side paginated & filterable)
// ---------------------------------------------------------------------------

function buildHistoryWhere(
  query: Record<string, unknown>,
  instituteId: string,
  facultyId?: string
) {
  const batchId = typeof query.batchId === "string" && query.batchId ? query.batchId : undefined;
  const subjectId = typeof query.subjectId === "string" && query.subjectId ? query.subjectId : undefined;
  const search = typeof query.search === "string" && query.search.trim() ? query.search.trim() : undefined;
  const fromDate = parseDateQuery(query.from, "from");
  const toDate = parseDateQuery(query.to, "to");
  const status = typeof query.status === "string" ? query.status : undefined;

  let dateFilter: { gte?: Date; lte?: Date };
  if (fromDate && toDate) {
    dateFilter = { gte: fromDate, lte: toDate };
  } else if (fromDate) {
    dateFilter = { gte: fromDate, lte: todayDateOnly() };
  } else if (toDate) {
    dateFilter = { lte: toDate };
  } else {
    dateFilter = { lte: todayDateOnly() };
  }

  const searchFilter = search
    ? {
        OR: [
          { batch: { name: { contains: search, mode: "insensitive" as const } } },
          { subject: { name: { contains: search, mode: "insensitive" as const } } },
          { subject: { shortCode: { contains: search, mode: "insensitive" as const } } },
          { faculty: { fullName: { contains: search, mode: "insensitive" as const } } },
          { room: { name: { contains: search, mode: "insensitive" as const } } },
        ],
      }
    : {};

  let statusFilter = {};
  if (status === "cancelled") {
    statusFilter = { cancelledAt: { not: null } };
  } else if (status === "unmarked") {
    statusFilter = { cancelledAt: null, attendanceRecords: { none: {} } };
  } else if (status === "marked") {
    statusFilter = { cancelledAt: null, attendanceRecords: { some: {} } };
  } else if (status === "active") {
    statusFilter = { cancelledAt: null };
  }

  return {
    instituteId,
    facultyId,
    batchId,
    subjectId,
    date: dateFilter,
    ...searchFilter,
    ...statusFilter,
  };
}

attendanceRouter.get("/history", requireRoles(...SCHEDULE_ROLES), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 10));
    const skip = (page - 1) * limit;

    const facultyIdParam = typeof req.query.facultyId === "string" && req.query.facultyId ? req.query.facultyId : undefined;
    const facultyId = facultyScope(req) ?? facultyIdParam;
    const where = buildHistoryWhere(req.query as Record<string, unknown>, instituteId, facultyId);

    const [total, lectures] = await prisma.$transaction([
      prisma.lecture.count({ where }),
      prisma.lecture.findMany({
        where,
        include: lectureInclude,
        orderBy: [{ date: "desc" }, { startTime: "desc" }],
        skip,
        take: limit,
      }),
    ]);

    const ids = lectures.map((l) => l.id);
    const [summaries, face] = await Promise.all([
      buildLectureSummaries(lectures),
      loadFaceEnrichment(instituteId, ids),
    ]);

    const items = summaries.map((base) => {
      if (!face.faceOn) return base;
      const fc = face.faceChecks.find((c) => c.lectureId === base.id);
      return {
        ...base,
        faceVerification: fc ? { result: fc.result, score: fc.score, at: fc.createdAt } : null,
        kioskMarked: face.kioskCounts.find((k) => k.lectureId === base.id)?._count ?? 0,
      };
    });

    res.json({
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (err) {
    next(err);
  }
});

attendanceRouter.get("/history/export.csv", requireRoles("OWNER", "ADMIN"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const facultyId = typeof req.query.facultyId === "string" && req.query.facultyId ? req.query.facultyId : undefined;
    const where = buildHistoryWhere(req.query as Record<string, unknown>, instituteId, facultyId);

    const lectures = await prisma.lecture.findMany({
      where,
      include: lectureInclude,
      orderBy: [{ date: "desc" }, { startTime: "desc" }],
      take: 500,
    });

    const summary = await buildLectureSummaries(lectures);

    const rows = [
      ["Date", "Time", "Batch", "Course", "Subject", "Faculty", "Room", "Status", "Expected", "Present", "Absent", "Leave", "Late", "Unmarked"],
      ...summary.map((s) => [
        s.date.toISOString().slice(0, 10),
        `${s.startTime}-${s.endTime}`,
        s.batch.name,
        s.batch.course.name,
        s.subject.name,
        s.faculty.fullName,
        s.room?.name ?? "—",
        s.cancelled ? "Cancelled" : "Active",
        String(s.expected),
        String(s.present),
        String(s.absent),
        String(s.leave),
        String(s.late),
        String(s.unmarked),
      ]),
    ];

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="past-lectures-export.csv"`);
    res.send(toCsv(rows));
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Stats (for dashboard widgets / the faculty lecture-history view)
// ---------------------------------------------------------------------------

attendanceRouter.get("/stats", requireRoles(...SCHEDULE_ROLES), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const facultyId = facultyScope(req);
    const today = todayDateOnly();

    const [total, todayCount, upcomingCount] = await Promise.all([
      prisma.lecture.count({ where: { instituteId, facultyId } }),
      prisma.lecture.count({ where: { instituteId, facultyId, date: today } }),
      prisma.lecture.count({ where: { instituteId, facultyId, date: { gt: today } } }),
    ]);

    res.json({ total, today: todayCount, upcoming: upcomingCount });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Geofences
// ---------------------------------------------------------------------------

const geofenceSchema = z.object({
  label: z.string().min(1, "Label is required").max(100),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusM: z.number().int().min(50).max(5000).default(200),
  isActive: z.boolean().optional(),
});

const updateGeofenceSchema = geofenceSchema.partial();

attendanceRouter.get("/geofences", requireRoles("OWNER", "ADMIN", "FACULTY", "RECEPTION"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const includeInactive = req.query.includeInactive === "true";
    const geofences = await prisma.instituteGeofence.findMany({
      where: { instituteId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: { createdAt: "desc" },
    });
    res.json(geofences);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.post("/geofences", requireRoles("OWNER", "ADMIN"), validateBody(geofenceSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof geofenceSchema>;
    const geofence = await prisma.instituteGeofence.create({
      data: {
        instituteId,
        label: body.label.trim(),
        lat: body.lat,
        lng: body.lng,
        radiusM: body.radiusM ?? 200,
        isActive: body.isActive ?? true,
      },
    });
    res.status(201).json(geofence);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.patch("/geofences/:id", requireRoles("OWNER", "ADMIN"), validateBody(updateGeofenceSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const id = req.params.id as string;
    const body = req.body as z.infer<typeof updateGeofenceSchema>;
    const row = await prisma.instituteGeofence.findUnique({ where: { id } });
    if (!row || row.instituteId !== instituteId) throw ApiError.notFound("Geofence not found");

    const updated = await prisma.instituteGeofence.update({
      where: { id },
      data: {
        label: body.label ? body.label.trim() : undefined,
        lat: body.lat !== undefined ? body.lat : undefined,
        lng: body.lng !== undefined ? body.lng : undefined,
        radiusM: body.radiusM !== undefined ? body.radiusM : undefined,
        isActive: body.isActive !== undefined ? body.isActive : undefined,
      },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.delete("/geofences/:id", requireRoles("OWNER", "ADMIN"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const id = req.params.id as string;
    const row = await prisma.instituteGeofence.findUnique({ where: { id } });
    if (!row || row.instituteId !== instituteId) throw ApiError.notFound("Geofence not found");

    await prisma.instituteGeofence.delete({ where: { id } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
