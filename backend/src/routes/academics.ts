import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { type Prisma, FeePlanType } from "../generated/prisma/client.js";
import { ApiError } from "../lib/http.js";
import { authenticate, requireInstitute, requireRoles } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { auditLog } from "../services/audit.js";
import { nonNegativeMoneySchema } from "../lib/feeMath.js";
import { toCsv } from "../lib/csv.js";
import multer from "multer";
import { parse as parseCsv } from "csv-parse/sync";

const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

function getField(row: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    const target = k.toLowerCase().replace(/[\s_-]/g, "");
    for (const rowKey of Object.keys(row)) {
      if (rowKey.toLowerCase().replace(/[\s_-]/g, "") === target) {
        return row[rowKey]?.trim() ?? "";
      }
    }
  }
  return "";
}

function parseAcademicsCsv(buffer: Buffer): Record<string, string>[] {
  try {
    const records = parseCsv(buffer, {
      columns: (header: string[]) => header.map((h) => h.trim()),
      skip_empty_lines: true,
      trim: true,
    }) as Record<string, string>[];
    if (records.length === 0) throw ApiError.badRequest("This file has no data rows.");
    return records;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw ApiError.badRequest("Could not parse this file — make sure it's a valid CSV with a header row.");
  }
}

export const academicsRouter = Router();

academicsRouter.use(authenticate, requireInstitute);

const MANAGE_ROLES = ["OWNER", "ADMIN", "RECEPTION"] as const;
const READ_ROLES = ["OWNER", "ADMIN", "RECEPTION", "FACULTY", "ACCOUNTANT"] as const;

function fetchCourses(instituteId: string, activeOnly = false) {
  return prisma.course.findMany({
    where: { instituteId, isActive: activeOnly ? true : undefined },
    include: {
      _count: { select: { batches: true, students: true, subjects: true, feeStructures: true } },
    },
    orderBy: { name: "asc" },
  });
}

function fetchSubjects(instituteId: string) {
  return prisma.subject.findMany({
    where: { instituteId },
    include: { courses: { include: { course: { select: { id: true, name: true, code: true } } } } },
    orderBy: { name: "asc" },
  });
}

function fetchBatches(instituteId: string, courseId?: string) {
  return prisma.batch.findMany({
    where: { instituteId, courseId },
    include: {
      course: { select: { id: true, name: true, code: true } },
      _count: { select: { lectures: true, students: { where: { leftAt: null } } } },
    },
    orderBy: { startDate: "desc" },
  });
}

const courseCodeSchema = z
  .string()
  .min(2, "Course code must be 2-8 characters")
  .max(8, "Course code must be 2-8 characters")
  .regex(/^[A-Za-z0-9]+$/, "Course code must be alphanumeric");

const subjectCodeSchema = z
  .string()
  .min(1, "Subject code must be 1-6 characters")
  .max(6, "Subject code must be 1-6 characters")
  .regex(/^[A-Za-z0-9]+$/, "Subject code must be alphanumeric");

// ---------------------------------------------------------------------------
// Courses (doubles as "class/standard")
// ---------------------------------------------------------------------------

academicsRouter.get("/courses", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    // ?active=true scopes to courses that can still be picked for new work
    // (enquiries, admissions, fee structures, subjects, batches, lectures,
    // tests). Omit it for management/reporting views that need inactive
    // courses too (Courses tab itself, existing students/records). See
    // changes-phase8.md §8b.
    const activeOnly = req.query.active === "true";
    const courses = await fetchCourses(req.tenantId!, activeOnly);

    res.json(
      courses.map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        durationMonths: c.durationMonths,
        description: c.description,
        isActive: c.isActive,
        feeMode: c.feeMode,
        batchCount: c._count.batches,
        studentCount: c._count.students,
        subjectCount: c._count.subjects,
        // Drives the disabled-with-a-reason state on the feeMode toggle in
        // CoursesTab — see assertFeeModeSwitchAllowed below for why.
        feeModeLocked: c._count.students > 0 || c._count.feeStructures > 0,
      }))
    );
  } catch (err) {
    next(err);
  }
});

/// Guard A (changes-phase8.md §8c). Flipping feeMode on a course that already
/// has people in it is not a pricing change — it silently breaks attendance.
/// StudentSubject rows are written *only* at fee-account creation, so a course
/// running as FLAT with enrolled students but no fee accounts yet would, the
/// moment it became SUBJECT_WISE, require a StudentSubject row nobody has:
/// every roster for that course derives empty, with no error anywhere. Hence
/// the guard checks enrolled students as well as fee accounts — checking fee
/// accounts alone would let exactly that case through.
async function assertFeeModeSwitchAllowed(courseId: string) {
  const [studentCount, accountCount] = await Promise.all([
    prisma.student.count({ where: { courseId } }),
    prisma.feeAccount.count({ where: { student: { courseId } } }),
  ]);

  if (studentCount > 0 || accountCount > 0) {
    throw ApiError.badRequest(
      "This course already has students enrolled, so its fee mode can't be changed. Create a new course for the new pricing model instead."
    );
  }
}

const createCourseSchema = z.object({
  name: z.string().min(1, "Course name is required"),
  code: courseCodeSchema,
  durationMonths: z.number().int().positive().optional(),
  description: z.string().optional(),
  feeMode: z.enum(["FLAT", "SUBJECT_WISE"]).optional(),
});

academicsRouter.post("/courses", requireRoles(...MANAGE_ROLES), validateBody(createCourseSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createCourseSchema>;
    const code = body.code.toUpperCase();
    const instituteId = req.tenantId!;

    const existing = await prisma.course.findUnique({ where: { instituteId_code: { instituteId, code } } });
    if (existing) throw ApiError.conflict("A course with this code already exists");

    const course = await prisma.course.create({
      data: {
        instituteId,
        name: body.name,
        code,
        durationMonths: body.durationMonths,
        description: body.description,
        feeMode: body.feeMode ?? "FLAT",
      },
    });

    await auditLog({
      action: "COURSE_CREATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Course",
      targetId: course.id,
      metadata: { code },
    });

    res.status(201).json(course);
  } catch (err) {
    next(err);
  }
});

const updateCourseSchema = z.object({
  name: z.string().min(1).optional(),
  code: courseCodeSchema.optional(),
  durationMonths: z.number().int().positive().nullable().optional(),
  description: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  feeMode: z.enum(["FLAT", "SUBJECT_WISE"]).optional(),
});

academicsRouter.patch("/courses/:id", requireRoles(...MANAGE_ROLES), validateBody(updateCourseSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof updateCourseSchema>;

    const course = await prisma.course.findUnique({ where: { id: req.params.id as string } });
    if (!course || course.instituteId !== instituteId) throw ApiError.notFound("Course not found");

    if (body.code) {
      const code = body.code.toUpperCase();
      const clash = await prisma.course.findUnique({ where: { instituteId_code: { instituteId, code } } });
      if (clash && clash.id !== course.id) throw ApiError.conflict("A course with this code already exists");
    }

    if (body.feeMode && body.feeMode !== course.feeMode) await assertFeeModeSwitchAllowed(course.id);

    const updated = await prisma.course.update({
      where: { id: course.id },
      data: { ...body, code: body.code ? body.code.toUpperCase() : undefined },
    });

    await auditLog({
      action: "COURSE_UPDATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Course",
      targetId: updated.id,
      metadata: body,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Subjects (many-to-many with Course via CourseSubject)
// ---------------------------------------------------------------------------

academicsRouter.get("/subjects", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    const subjects = await fetchSubjects(req.tenantId!);

    res.json(
      subjects.map((s) => ({
        id: s.id,
        name: s.name,
        shortCode: s.shortCode,
        isActive: s.isActive,
        courses: s.courses.map((cs) => cs.course),
      }))
    );
  } catch (err) {
    next(err);
  }
});

const subjectSchema = z.object({
  name: z.string().min(1, "Subject name is required"),
  shortCode: subjectCodeSchema,
  courseIds: z.array(z.string()).default([]),
});

academicsRouter.post("/subjects", requireRoles(...MANAGE_ROLES), validateBody(subjectSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof subjectSchema>;
    const shortCode = body.shortCode.toUpperCase();
    const instituteId = req.tenantId!;
    const uniqueCourseIds = [...new Set(body.courseIds)];

    const existing = await prisma.subject.findUnique({ where: { instituteId_shortCode: { instituteId, shortCode } } });
    if (existing) throw ApiError.conflict("A subject with this code already exists");

    if (uniqueCourseIds.length > 0) {
      const count = await prisma.course.count({ where: { id: { in: uniqueCourseIds }, instituteId } });
      if (count !== uniqueCourseIds.length) throw ApiError.badRequest("One or more selected courses were not found");
    }

    const subject = await prisma.subject.create({
      data: {
        instituteId,
        name: body.name,
        shortCode,
        courses: { create: uniqueCourseIds.map((courseId) => ({ courseId })) },
      },
      include: { courses: { include: { course: { select: { id: true, name: true, code: true } } } } },
    });

    await auditLog({
      action: "SUBJECT_CREATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Subject",
      targetId: subject.id,
      metadata: { shortCode, courseIds: uniqueCourseIds },
    });

    res.status(201).json({
      id: subject.id,
      name: subject.name,
      shortCode: subject.shortCode,
      isActive: subject.isActive,
      courses: subject.courses.map((cs) => cs.course),
    });
  } catch (err) {
    next(err);
  }
});

const updateSubjectSchema = z.object({
  name: z.string().min(1).optional(),
  shortCode: subjectCodeSchema.optional(),
  courseIds: z.array(z.string()).optional(),
  isActive: z.boolean().optional(),
});

academicsRouter.patch("/subjects/:id", requireRoles(...MANAGE_ROLES), validateBody(updateSubjectSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof updateSubjectSchema>;
    const uniqueCourseIds = body.courseIds ? [...new Set(body.courseIds)] : undefined;

    const subject = await prisma.subject.findUnique({ where: { id: req.params.id as string } });
    if (!subject || subject.instituteId !== instituteId) throw ApiError.notFound("Subject not found");

    if (body.shortCode) {
      const shortCode = body.shortCode.toUpperCase();
      const clash = await prisma.subject.findUnique({ where: { instituteId_shortCode: { instituteId, shortCode } } });
      if (clash && clash.id !== subject.id) throw ApiError.conflict("A subject with this code already exists");
    }

    if (uniqueCourseIds) {
      const count = await prisma.course.count({ where: { id: { in: uniqueCourseIds }, instituteId } });
      if (count !== uniqueCourseIds.length) throw ApiError.badRequest("One or more selected courses were not found");
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (uniqueCourseIds) {
        await tx.courseSubject.deleteMany({ where: { subjectId: subject.id } });
        if (uniqueCourseIds.length > 0) {
          await tx.courseSubject.createMany({
            data: uniqueCourseIds.map((courseId) => ({ subjectId: subject.id, courseId })),
          });
        }
      }

      return tx.subject.update({
        where: { id: subject.id },
        data: {
          name: body.name,
          shortCode: body.shortCode ? body.shortCode.toUpperCase() : undefined,
          isActive: body.isActive,
        },
        include: { courses: { include: { course: { select: { id: true, name: true, code: true } } } } },
      });
    });

    await auditLog({
      action: "SUBJECT_UPDATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Subject",
      targetId: updated.id,
      metadata: body,
    });

    res.json({
      id: updated.id,
      name: updated.name,
      shortCode: updated.shortCode,
      isActive: updated.isActive,
      courses: updated.courses.map((cs) => cs.course),
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Batches
// ---------------------------------------------------------------------------

academicsRouter.get("/batches", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;
    const batches = await fetchBatches(req.tenantId!, courseId);

    res.json(
      batches.map((b) => ({
        id: b.id,
        name: b.name,
        course: b.course,
        startDate: b.startDate,
        endDate: b.endDate,
        isActive: b.isActive,
        enrolledCount: b._count.students,
        lectureCount: b._count.lectures,
      }))
    );
  } catch (err) {
    next(err);
  }
});

const batchSchema = z.object({
  name: z.string().min(1, "Batch name is required"),
  courseId: z.string().min(1, "Course is required"),
  startDate: z.coerce.date(),
  endDate: z.coerce.date().nullable().optional(),
});

academicsRouter.post("/batches", requireRoles(...MANAGE_ROLES), validateBody(batchSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof batchSchema>;
    const instituteId = req.tenantId!;

    if (body.endDate && body.endDate < body.startDate) {
      throw ApiError.badRequest("End date must be on or after start date");
    }

    const course = await prisma.course.findUnique({ where: { id: body.courseId } });
    if (!course || course.instituteId !== instituteId) throw ApiError.badRequest("Course not found");

    const batch = await prisma.batch.create({
      data: {
        instituteId,
        courseId: body.courseId,
        name: body.name,
        startDate: body.startDate,
        endDate: body.endDate ?? null,
      },
      include: { course: { select: { id: true, name: true, code: true } } },
    });

    await auditLog({
      action: "BATCH_CREATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Batch",
      targetId: batch.id,
      metadata: { name: batch.name, courseId: batch.courseId },
    });

    res.status(201).json({ ...batch, enrolledCount: 0, lectureCount: 0 });
  } catch (err) {
    next(err);
  }
});

const updateBatchSchema = z.object({
  name: z.string().min(1).optional(),
  courseId: z.string().min(1).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().nullable().optional(),
  isActive: z.boolean().optional(),
});

academicsRouter.patch("/batches/:id", requireRoles(...MANAGE_ROLES), validateBody(updateBatchSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof updateBatchSchema>;

    const batch = await prisma.batch.findUnique({ where: { id: req.params.id as string } });
    if (!batch || batch.instituteId !== instituteId) throw ApiError.notFound("Batch not found");

    const resolvedStart = body.startDate ?? batch.startDate;
    const resolvedEnd = body.endDate !== undefined ? body.endDate : batch.endDate;
    if (resolvedEnd && resolvedEnd < resolvedStart) {
      throw ApiError.badRequest("End date must be on or after start date");
    }

    if (body.courseId) {
      const course = await prisma.course.findUnique({ where: { id: body.courseId } });
      if (!course || course.instituteId !== instituteId) throw ApiError.badRequest("Course not found");
    }

    const updated = await prisma.batch.update({
      where: { id: batch.id },
      data: body,
      include: {
        course: { select: { id: true, name: true, code: true } },
        _count: { select: { lectures: true, students: { where: { leftAt: null } } } },
      },
    });

    await auditLog({
      action: "BATCH_UPDATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "Batch",
      targetId: updated.id,
      metadata: body,
    });

    res.json({
      id: updated.id,
      name: updated.name,
      course: updated.course,
      startDate: updated.startDate,
      endDate: updated.endDate,
      isActive: updated.isActive,
      enrolledCount: updated._count.students,
      lectureCount: updated._count.lectures,
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Fee structures (reusable, course-scoped fee templates — see fees.ts for
// how they're attached to a student's FeeAccount)
// ---------------------------------------------------------------------------

function serializeFeeStructure(s: {
  id: string;
  name: string;
  planType: string;
  courseFee: unknown;
  installmentCount: number | null;
  monthlyAmount: unknown;
  billingDay: number | null;
  isActive: boolean;
  isDefault: boolean;
  course: { id: string; name: string; code: string; feeMode?: string };
  subjectLines?: { subjectId: string; amount: unknown; subject: { id: string; name: string; shortCode: string } }[];
}) {
  return {
    id: s.id,
    name: s.name,
    planType: s.planType,
    course: s.course,
    courseFee: s.courseFee !== null ? String(s.courseFee) : null,
    installmentCount: s.installmentCount,
    monthlyAmount: s.monthlyAmount !== null ? String(s.monthlyAmount) : null,
    billingDay: s.billingDay,
    isActive: s.isActive,
    isDefault: s.isDefault,
    // Present (possibly empty) only for SUBJECT_WISE structures; FLAT ones
    // return null so the frontend can branch without guessing from length.
    subjectLines:
      s.course.feeMode === "SUBJECT_WISE"
        ? (s.subjectLines ?? []).map((l) => ({
            subjectId: l.subjectId,
            subjectName: l.subject.name,
            subjectShortCode: l.subject.shortCode,
            amount: String(l.amount),
          }))
        : null,
  };
}

/// Guard C (changes-phase8.md §8c). A SUBJECT_WISE structure must price every
/// subject its course offers — ₹0 for complementary ones. A missing line is
/// silent and permanent: no student ever receives a StudentSubject for that
/// subject, so every lecture of it derives an empty roster forever, from one
/// omission on a form months earlier.
async function assertSubjectLinesCoverCourse(
  courseId: string,
  lines: { subjectId: string; amount: number }[]
) {
  const courseSubjects = await prisma.courseSubject.findMany({
    where: { courseId },
    include: { subject: { select: { id: true, name: true } } },
  });

  if (courseSubjects.length === 0) {
    throw ApiError.badRequest("Add subjects to this course before creating a subject-wise fee structure for it.");
  }

  const priced = new Set(lines.map((l) => l.subjectId));
  const missing = courseSubjects.filter((cs) => !priced.has(cs.subjectId));
  if (missing.length > 0) {
    throw ApiError.badRequest(
      `Every subject on this course needs a price (use 0 for complementary ones). Missing: ${missing
        .map((m) => m.subject.name)
        .join(", ")}`
    );
  }

  const allowed = new Set(courseSubjects.map((cs) => cs.subjectId));
  const foreign = lines.filter((l) => !allowed.has(l.subjectId));
  if (foreign.length > 0) throw ApiError.badRequest("One or more priced subjects aren't taught on this course");
}

/** At most one default per course — flips every other structure in the
 * course off before the caller sets the new one on, inside the same
 * transaction as that write so the invariant never gets a chance to break. */
async function clearOtherDefaults(tx: Prisma.TransactionClient, courseId: string, keepId?: string) {
  await tx.feeStructure.updateMany({
    where: { courseId, isDefault: true, ...(keepId ? { id: { not: keepId } } : {}) },
    data: { isDefault: false },
  });
}

const feeStructureInclude = {
  course: { select: { id: true, name: true, code: true, feeMode: true } },
  subjectLines: {
    include: { subject: { select: { id: true, name: true, shortCode: true } } },
    orderBy: { subject: { name: "asc" } },
  },
} as const;

academicsRouter.get("/fee-structures", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;
    const structures = await prisma.feeStructure.findMany({
      where: { instituteId: req.tenantId!, courseId },
      include: feeStructureInclude,
      orderBy: { name: "asc" },
    });
    res.json(structures.map(serializeFeeStructure));
  } catch (err) {
    next(err);
  }
});

const feeStructureSchema = z
  .object({
    name: z.string().min(1, "Name is required"),
    courseId: z.string().min(1, "Course is required"),
    planType: z.enum(["ONE_TIME", "RECURRING"]),
    courseFee: nonNegativeMoneySchema().optional(),
    installmentCount: z.number().int().positive().optional(),
    monthlyAmount: nonNegativeMoneySchema().optional(),
    billingDay: z.number().int().min(1).max(28).optional(),
    isDefault: z.boolean().optional(),
    /// Only for a SUBJECT_WISE course; 0 marks a complementary subject.
    subjectLines: z
      .array(z.object({ subjectId: z.string().min(1), amount: nonNegativeMoneySchema() }))
      .optional(),
  })
  .superRefine((body, ctx) => {
    if (body.planType === "ONE_TIME" && !body.installmentCount) {
      ctx.addIssue({ code: "custom", message: "Installment count is required for a one-time plan", path: ["installmentCount"] });
    }
    if (body.planType === "RECURRING" && !body.billingDay) {
      ctx.addIssue({ code: "custom", message: "Billing day is required for a recurring plan", path: ["billingDay"] });
    }
  });

academicsRouter.post("/fee-structures", requireRoles(...MANAGE_ROLES), validateBody(feeStructureSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof feeStructureSchema>;
    const instituteId = req.tenantId!;

    const course = await prisma.course.findUnique({ where: { id: body.courseId } });
    if (!course || course.instituteId !== instituteId) throw ApiError.badRequest("Course not found");

    const subjectWise = course.feeMode === "SUBJECT_WISE";

    if (subjectWise) {
      // A sum of per-subject prices is a term total, so it belongs to
      // ONE_TIME. Allowing RECURRING would leave FeeStructureSubjectLine.amount
      // meaning "whole term" on one plan type and "per month" on the other —
      // one column with two meanings is how silent pricing bugs start.
      if (body.planType !== "ONE_TIME") {
        throw ApiError.badRequest("Subject-wise courses use one-time plans — a per-subject monthly rate isn't supported.");
      }
      await assertSubjectLinesCoverCourse(body.courseId, body.subjectLines ?? []);
    } else if (body.subjectLines?.length) {
      throw ApiError.badRequest("Per-subject pricing is only available on a subject-wise course");
    }

    // First structure for a course defaults itself — SetupFeeAccountModal
    // needs something to pre-select, and there's nothing to conflict with
    // yet. Later ones stay non-default unless the caller explicitly asks.
    const existingCount = await prisma.feeStructure.count({ where: { courseId: body.courseId } });
    const makeDefault = existingCount === 0 || body.isDefault === true;

    const structure = await prisma.$transaction(async (tx) => {
      if (makeDefault) await clearOtherDefaults(tx, body.courseId);
      return tx.feeStructure.create({
        data: {
          instituteId,
          courseId: body.courseId,
          name: body.name,
          planType: body.planType,
          // On a subject-wise structure the per-student total is the sum of
          // the subjects they pick, so there is no single courseFee to store.
          courseFee: body.planType === "ONE_TIME" && !subjectWise ? body.courseFee : undefined,
          installmentCount: body.planType === "ONE_TIME" ? body.installmentCount : undefined,
          monthlyAmount: body.planType === "RECURRING" ? body.monthlyAmount : undefined,
          billingDay: body.planType === "RECURRING" ? body.billingDay : undefined,
          isDefault: makeDefault,
          subjectLines: subjectWise
            ? { create: (body.subjectLines ?? []).map((l) => ({ subjectId: l.subjectId, amount: l.amount })) }
            : undefined,
        },
        include: feeStructureInclude,
      });
    });

    await auditLog({
      action: "FEE_STRUCTURE_CREATED",
      instituteId,
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      targetType: "FeeStructure",
      targetId: structure.id,
      metadata: { courseId: structure.courseId, planType: structure.planType, isDefault: structure.isDefault },
    });

    res.status(201).json(serializeFeeStructure(structure));
  } catch (err) {
    next(err);
  }
});

const updateFeeStructureSchema = z.object({
  name: z.string().min(1).optional(),
  courseFee: nonNegativeMoneySchema().optional(),
  installmentCount: z.number().int().positive().optional(),
  monthlyAmount: nonNegativeMoneySchema().optional(),
  billingDay: z.number().int().min(1).max(28).optional(),
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  subjectLines: z
    .array(z.object({ subjectId: z.string().min(1), amount: nonNegativeMoneySchema() }))
    .optional(),
});

academicsRouter.patch(
  "/fee-structures/:id",
  requireRoles(...MANAGE_ROLES),
  validateBody(updateFeeStructureSchema),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      const body = req.body as z.infer<typeof updateFeeStructureSchema>;

      const structure = await prisma.feeStructure.findUnique({
        where: { id: req.params.id as string },
        include: { course: { select: { feeMode: true } } },
      });
      if (!structure || structure.instituteId !== instituteId) throw ApiError.notFound("Fee structure not found");

      // Turning the default OFF directly isn't allowed — a course always has
      // exactly one once it has any structures, so "off" only ever happens by
      // another structure taking over via clearOtherDefaults below.
      if (body.isDefault === false) throw ApiError.badRequest("Set another structure as default instead of turning this one off.");

      const subjectWise = structure.course.feeMode === "SUBJECT_WISE";
      if (structure.planType === "ONE_TIME" && (body.monthlyAmount !== undefined || body.billingDay !== undefined)) {
        throw ApiError.badRequest("Monthly amount and billing day only apply to recurring fee structures");
      }
      if (structure.planType === "RECURRING" && (body.courseFee !== undefined || body.installmentCount !== undefined)) {
        throw ApiError.badRequest("Course fee and installment count only apply to one-time fee structures");
      }
      if (subjectWise && body.courseFee !== undefined) {
        throw ApiError.badRequest("Course fee is calculated from subject lines on a subject-wise course");
      }
      if (body.subjectLines) {
        if (!subjectWise) throw ApiError.badRequest("Per-subject pricing is only available on a subject-wise course");
        await assertSubjectLinesCoverCourse(structure.courseId, body.subjectLines);
      }

      const { subjectLines, ...scalars } = body;

      const updated = await prisma.$transaction(async (tx) => {
        if (body.isDefault) await clearOtherDefaults(tx, structure.courseId, structure.id);

        // Replace wholesale rather than diffing: the payload is always the
        // course's full subject list (guard C enforces that), so a delete-then-
        // create is both simpler and can't leave a stale line behind. Editing
        // prices here never touches students already enrolled — their
        // StudentSubject.amount is a snapshot taken at enrollment.
        if (subjectLines) {
          await tx.feeStructureSubjectLine.deleteMany({ where: { feeStructureId: structure.id } });
          await tx.feeStructureSubjectLine.createMany({
            data: subjectLines.map((l) => ({ feeStructureId: structure.id, subjectId: l.subjectId, amount: l.amount })),
          });
        }

        return tx.feeStructure.update({
          where: { id: structure.id },
          data: scalars,
          include: feeStructureInclude,
        });
      });

      await auditLog({
        action: "FEE_STRUCTURE_UPDATED",
        instituteId,
        organizationId: req.user!.organizationId,
        userId: req.user!.id,
        targetType: "FeeStructure",
        targetId: updated.id,
        metadata: body,
      });

      res.json(serializeFeeStructure(updated));
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Import & Export Routes for Academics (Courses, Batches, Fee Structures)
// ---------------------------------------------------------------------------

type ImportRowResult = { line: number; status: "CREATED" | "SKIPPED" | "ERROR"; name?: string; reason?: string };

function formatImportResult(dryRun: boolean, createdCount: number, results: ImportRowResult[]) {
  results.sort((a, b) => a.line - b.line);
  return {
    dryRun,
    created: createdCount,
    skipped: results.filter((r) => r.status === "SKIPPED").length,
    errors: results.filter((r) => r.status === "ERROR").length,
    rows: results,
  };
}

function hasAtMostTwoDecimals(n: number) {
  return Number.isFinite(n) && n >= 0 && Math.abs(Math.round(n * 100) - n * 100) < 1e-6;
}

academicsRouter.get("/courses/export.csv", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    const courses = await fetchCourses(req.tenantId!);

    const rows = [
      ["Course Name", "Code", "Description", "Active", "Students Enrolled", "Batches", "Subjects"],
      ...courses.map((c) => [
        c.name,
        c.code,
        c.description ?? "",
        c.isActive ? "Yes" : "No",
        String(c._count.students),
        String(c._count.batches),
        String(c._count.subjects),
      ]),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="courses.csv"');
    res.send(toCsv(rows));
  } catch (err) {
    next(err);
  }
});

academicsRouter.get("/courses/import/template.csv", requireRoles(...READ_ROLES), (_req, res) => {
  const rows = [
    ["Course Name", "Code", "Description"],
    ["Class 10 Science & Maths", "C10SM", "Comprehensive curriculum for Class 10 board exams"],
    ["Class 12 Physics & Chemistry", "C12PCM", "Senior secondary science coaching"],
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="course-import-template.csv"');
  res.send(toCsv(rows));
});

academicsRouter.post(
  "/courses/import",
  requireRoles(...MANAGE_ROLES),
  importUpload.single("file"),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      type CourseInput = { name: string; code: string; description?: string };
      let rawItems: { line: number; data: CourseInput }[] = [];

      if (req.file) {
        const records = parseAcademicsCsv(req.file.buffer);
        rawItems = records.map((r, i) => ({
          line: i + 2,
          data: {
            name: getField(r, ["courseName", "name", "course"]),
            code: getField(r, ["courseCode", "code"]),
            description: getField(r, ["description", "desc"]) || undefined,
          },
        }));
      } else if (Array.isArray(req.body?.records)) {
        rawItems = (req.body.records as Record<string, unknown>[]).map((r, i) => ({
          line: i + 1,
          data: {
            name: String(r.name ?? "").trim(),
            code: String(r.code ?? "").trim(),
            description: r.description ? String(r.description).trim() : undefined,
          },
        }));
      } else {
        throw ApiError.badRequest("No file or records provided for import.");
      }

      const existing = await prisma.course.findMany({ where: { instituteId }, select: { code: true } });
      const existingCodes = new Set(existing.map((c) => c.code.toUpperCase()));
      const seenInFile = new Set<string>();
      const results: ImportRowResult[] = [];
      const toCreate: { line: number; name: string; code: string; description?: string }[] = [];

      for (const item of rawItems) {
        const { line, data } = item;
        const name = data.name;
        const code = data.code.toUpperCase();

        if (!name) {
          results.push({ line, status: "ERROR", name: "Row " + line, reason: "Course name is required" });
          continue;
        }
        if (!code || !/^[A-Za-z0-9]{2,8}$/.test(code)) {
          results.push({ line, status: "ERROR", name, reason: "Course code must be 2-8 alphanumeric characters" });
          continue;
        }
        if (existingCodes.has(code) || seenInFile.has(code)) {
          results.push({ line, status: "SKIPPED", name, reason: `Course code "${code}" already exists` });
          continue;
        }
        seenInFile.add(code);
        toCreate.push({ line, name, code, description: data.description });
      }

      const dryRun = req.body?.dryRun === "true";
      if (!dryRun && toCreate.length > 0) {
        await prisma.$transaction(
          toCreate.map((c) =>
            prisma.course.create({
              data: { instituteId, name: c.name, code: c.code, description: c.description },
            })
          )
        );
        await auditLog({
          action: "COURSES_IMPORTED",
          instituteId,
          organizationId: req.user!.organizationId,
          userId: req.user!.id,
          targetType: "Course",
          metadata: { importedCount: toCreate.length },
        });
      }

      for (const p of toCreate) results.push({ line: p.line, status: "CREATED", name: p.name });
      res.status(dryRun ? 200 : 201).json(formatImportResult(dryRun, toCreate.length, results));
    } catch (err) {
      next(err);
    }
  }
);

academicsRouter.get("/subjects/export.csv", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    const subjects = await fetchSubjects(req.tenantId!);

    const rows = [
      ["Subject Name", "Short Code", "Linked Courses", "Active"],
      ...subjects.map((s) => [
        s.name,
        s.shortCode,
        s.courses.map((cs) => `${cs.course.name} (${cs.course.code})`).join("; "),
        s.isActive ? "Yes" : "No",
      ]),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="subjects.csv"');
    res.send(toCsv(rows));
  } catch (err) {
    next(err);
  }
});

academicsRouter.get("/subjects/import/template.csv", requireRoles(...READ_ROLES), (_req, res) => {
  const rows = [
    ["Subject Name", "Subject Code", "Course Codes"],
    ["Mathematics", "MATH", "C10SM; C12PCM"],
    ["Physics", "PHYS", "C12PCM"],
    ["English", "ENG", "C10SM"],
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="subject-import-template.csv"');
  res.send(toCsv(rows));
});

academicsRouter.post(
  "/subjects/import",
  requireRoles(...MANAGE_ROLES),
  importUpload.single("file"),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      type SubjectInput = { name: string; shortCode: string; courseCodes: string[] };
      let rawItems: { line: number; data: SubjectInput }[] = [];

      if (req.file) {
        const records = parseAcademicsCsv(req.file.buffer);
        rawItems = records.map((r, i) => {
          const rawCodes = getField(r, ["courseCodes", "courseCode", "courses", "course"]);
          return {
            line: i + 2,
            data: {
              name: getField(r, ["subjectName", "name", "subject"]),
              shortCode: getField(r, ["subjectCode", "shortCode", "code"]),
              courseCodes: rawCodes
                ? rawCodes.split(/[;,|]+/).map((c) => c.trim().toUpperCase()).filter(Boolean)
                : [],
            },
          };
        });
      } else if (Array.isArray(req.body?.records)) {
        rawItems = (req.body.records as Record<string, any>[]).map((r, i) => ({
          line: i + 1,
          data: {
            name: String(r.name ?? "").trim(),
            shortCode: String(r.shortCode ?? r.code ?? "").trim(),
            courseCodes: Array.isArray(r.courseCodes)
              ? r.courseCodes.map((c: any) => String(c).trim().toUpperCase())
              : typeof r.courseCodes === "string"
              ? r.courseCodes.split(/[;,|]+/).map((c: string) => c.trim().toUpperCase()).filter(Boolean)
              : [],
          },
        }));
      } else {
        throw ApiError.badRequest("No file or records provided for import.");
      }

      const courses = await prisma.course.findMany({ where: { instituteId } });
      const courseMap = new Map(courses.map((c) => [c.code.toUpperCase(), c.id]));

      const existingSubjects = await prisma.subject.findMany({
        where: { instituteId },
        select: { shortCode: true },
      });
      const existingShortCodes = new Set(existingSubjects.map((s) => s.shortCode.toUpperCase()));

      const results: ImportRowResult[] = [];
      const seenInFile = new Set<string>();
      const toCreate: { line: number; name: string; shortCode: string; courseIds: string[] }[] = [];

      for (const item of rawItems) {
        const { line, data } = item;
        const name = data.name;
        const shortCode = data.shortCode.toUpperCase();

        if (!name) {
          results.push({ line, status: "ERROR", name: "Row " + line, reason: "Subject name is required" });
          continue;
        }

        if (!shortCode || !/^[A-Za-z0-9]{1,6}$/.test(shortCode)) {
          results.push({ line, status: "ERROR", name, reason: "Subject code must be 1-6 alphanumeric characters" });
          continue;
        }

        if (existingShortCodes.has(shortCode) || seenInFile.has(shortCode)) {
          results.push({ line, status: "SKIPPED", name, reason: `Subject code "${shortCode}" already exists` });
          continue;
        }

        const courseIds: string[] = [];
        let invalidCourse: string | null = null;
        for (const code of [...new Set(data.courseCodes)]) {
          const id = courseMap.get(code);
          if (!id) {
            invalidCourse = code;
            break;
          }
          courseIds.push(id);
        }

        if (invalidCourse) {
          results.push({ line, status: "ERROR", name, reason: `Course code "${invalidCourse}" not found` });
          continue;
        }

        seenInFile.add(shortCode);
        toCreate.push({ line, name, shortCode, courseIds });
      }

      const dryRun = req.body?.dryRun === "true";
      if (!dryRun && toCreate.length > 0) {
        await prisma.$transaction(
          toCreate.map((p) =>
            prisma.subject.create({
              data: {
                instituteId,
                name: p.name,
                shortCode: p.shortCode,
                courses: {
                  create: p.courseIds.map((courseId) => ({ courseId })),
                },
              },
            })
          )
        );
        await auditLog({
          action: "SUBJECTS_IMPORTED",
          instituteId,
          organizationId: req.user!.organizationId,
          userId: req.user!.id,
          targetType: "Subject",
          metadata: { importedCount: toCreate.length },
        });
      }

      for (const p of toCreate) results.push({ line: p.line, status: "CREATED", name: p.name });
      res.status(dryRun ? 200 : 201).json(formatImportResult(dryRun, toCreate.length, results));
    } catch (err) {
      next(err);
    }
  }
);

academicsRouter.get("/batches/export.csv", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    const batches = await fetchBatches(req.tenantId!);

    const rows = [
      ["Batch Name", "Course", "Course Code", "Students Enrolled", "Active"],
      ...batches.map((b) => [
        b.name,
        b.course.name,
        b.course.code,
        String(b._count.students),
        b.isActive ? "Yes" : "No",
      ]),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="batches.csv"');
    res.send(toCsv(rows));
  } catch (err) {
    next(err);
  }
});

academicsRouter.get("/batches/import/template.csv", requireRoles(...READ_ROLES), (_req, res) => {
  const rows = [
    ["Batch Name", "Course Code", "Start Date", "End Date"],
    ["Batch A - Morning", "C10SM", "2026-04-01", "2027-03-31"],
    ["Batch B - Evening", "C10SM", "2026-04-01", ""],
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="batch-import-template.csv"');
  res.send(toCsv(rows));
});

academicsRouter.post(
  "/batches/import",
  requireRoles(...MANAGE_ROLES),
  importUpload.single("file"),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      type BatchInput = { name: string; courseCode: string; startDateStr: string; endDateStr: string };
      let rawItems: { line: number; data: BatchInput }[] = [];

      if (req.file) {
        const records = parseAcademicsCsv(req.file.buffer);
        rawItems = records.map((r, i) => ({
          line: i + 2,
          data: {
            name: getField(r, ["batchName", "name", "batch"]),
            courseCode: getField(r, ["courseCode", "course"]),
            startDateStr: getField(r, ["startDate", "start"]),
            endDateStr: getField(r, ["endDate", "end"]),
          },
        }));
      } else if (Array.isArray(req.body?.records)) {
        rawItems = (req.body.records as Record<string, unknown>[]).map((r, i) => ({
          line: i + 1,
          data: {
            name: String(r.name ?? "").trim(),
            courseCode: String(r.courseCode ?? "").trim(),
            startDateStr: r.startDate ? String(r.startDate).trim() : "",
            endDateStr: r.endDate ? String(r.endDate).trim() : "",
          },
        }));
      } else {
        throw ApiError.badRequest("No file or records provided for import.");
      }

      const courses = await prisma.course.findMany({ where: { instituteId }, select: { id: true, code: true } });
      const courseMap = new Map(courses.map((c) => [c.code.toUpperCase(), c.id]));

      const results: ImportRowResult[] = [];
      const toCreate: { line: number; name: string; courseId: string; startDate: Date; endDate: Date | null }[] = [];

      for (const item of rawItems) {
        const { line, data } = item;
        const name = data.name;
        if (!name) {
          results.push({ line, status: "ERROR", name: "Row " + line, reason: "Batch name is required" });
          continue;
        }
        const courseId = courseMap.get(data.courseCode.toUpperCase());
        if (!courseId) {
          results.push({ line, status: "ERROR", name, reason: `Course code "${data.courseCode}" not found` });
          continue;
        }
        const startDate = data.startDateStr ? new Date(data.startDateStr) : new Date();
        if (Number.isNaN(startDate.getTime())) {
          results.push({ line, status: "ERROR", name, reason: "Invalid start date" });
          continue;
        }
        let endDate: Date | null = null;
        if (data.endDateStr) {
          endDate = new Date(data.endDateStr);
          if (Number.isNaN(endDate.getTime())) {
            results.push({ line, status: "ERROR", name, reason: "Invalid end date" });
            continue;
          }
          if (endDate < startDate) {
            results.push({ line, status: "ERROR", name, reason: "End date must be on or after start date" });
            continue;
          }
        }
        toCreate.push({ line, name, courseId, startDate, endDate });
      }

      const dryRun = req.body?.dryRun === "true";
      if (!dryRun && toCreate.length > 0) {
        await prisma.$transaction(
          toCreate.map((b) =>
            prisma.batch.create({
              data: { instituteId, courseId: b.courseId, name: b.name, startDate: b.startDate, endDate: b.endDate },
            })
          )
        );
        await auditLog({
          action: "BATCHES_IMPORTED",
          instituteId,
          organizationId: req.user!.organizationId,
          userId: req.user!.id,
          targetType: "Batch",
          metadata: { importedCount: toCreate.length },
        });
      }

      for (const p of toCreate) results.push({ line: p.line, status: "CREATED", name: p.name });
      res.status(dryRun ? 200 : 201).json(formatImportResult(dryRun, toCreate.length, results));
    } catch (err) {
      next(err);
    }
  }
);

academicsRouter.get("/fee-structures/export.csv", requireRoles(...READ_ROLES), async (req, res, next) => {
  try {
    const structures = await prisma.feeStructure.findMany({
      where: { instituteId: req.tenantId! },
      include: { course: { select: { name: true, code: true } } },
      orderBy: { name: "asc" },
    });

    const rows = [
      ["Plan Name", "Course", "Course Code", "Plan Type", "Course Fee", "Monthly Amount", "Installments", "Billing Day", "Default", "Active"],
      ...structures.map((s) => [
        s.name,
        s.course.name,
        s.course.code,
        s.planType,
        s.courseFee ? String(s.courseFee) : "0",
        s.monthlyAmount ? String(s.monthlyAmount) : "0",
        s.installmentCount ? String(s.installmentCount) : "",
        s.billingDay ? String(s.billingDay) : "",
        s.isDefault ? "Yes" : "No",
        s.isActive ? "Yes" : "No",
      ]),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="fee-structures.csv"');
    res.send(toCsv(rows));
  } catch (err) {
    next(err);
  }
});

academicsRouter.get("/fee-structures/import/template.csv", requireRoles(...READ_ROLES), (_req, res) => {
  const rows = [
    ["Plan Name", "Course Code", "Plan Type", "Course Fee", "Monthly Amount", "Installments", "Billing Day"],
    ["Standard Annual Fee Plan", "C10SM", "ONE_TIME", "25000", "0", "4", ""],
    ["Monthly Recurring Plan", "C10SM", "RECURRING", "0", "2500", "", "5"],
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="fee-structure-import-template.csv"');
  res.send(toCsv(rows));
});

academicsRouter.post(
  "/fee-structures/import",
  requireRoles(...MANAGE_ROLES),
  importUpload.single("file"),
  async (req, res, next) => {
    try {
      const instituteId = req.tenantId!;
      type StructureInput = {
        name: string;
        courseCode: string;
        planType: string;
        courseFee: number;
        monthlyAmount: number;
        installmentCount: number;
        billingDay: number;
      };
      let rawItems: { line: number; data: StructureInput }[] = [];

      if (req.file) {
        const records = parseAcademicsCsv(req.file.buffer);
        rawItems = records.map((r, i) => ({
          line: i + 2,
          data: {
            name: getField(r, ["planName", "name"]),
            courseCode: getField(r, ["courseCode", "course"]),
            planType: getField(r, ["planType", "type"]).toUpperCase() || "ONE_TIME",
            courseFee: Number(getField(r, ["courseFee", "fee"]) || "0"),
            monthlyAmount: Number(getField(r, ["monthlyAmount", "monthly"]) || "0"),
            installmentCount: Number(getField(r, ["installments", "installmentCount"]) || "1"),
            billingDay: Number(getField(r, ["billingDay"]) || "5"),
          },
        }));
      } else if (Array.isArray(req.body?.records)) {
        rawItems = (req.body.records as Record<string, unknown>[]).map((r, i) => ({
          line: i + 1,
          data: {
            name: String(r.name ?? "").trim(),
            courseCode: String(r.courseCode ?? "").trim(),
            planType: String(r.planType ?? "ONE_TIME").trim().toUpperCase(),
            courseFee: Number(r.courseFee ?? 0),
            monthlyAmount: Number(r.monthlyAmount ?? 0),
            installmentCount: Number(r.installmentCount ?? 1),
            billingDay: Number(r.billingDay ?? 5),
          },
        }));
      } else {
        throw ApiError.badRequest("No file or records provided for import.");
      }

      const courses = await prisma.course.findMany({
        where: { instituteId },
        select: { id: true, code: true, feeMode: true },
      });
      const courseMap = new Map(courses.map((c) => [c.code.toUpperCase(), c]));

      const results: ImportRowResult[] = [];
      const toCreate: {
        line: number;
        name: string;
        courseId: string;
        planType: FeePlanType;
        courseFee?: number;
        installmentCount?: number;
        monthlyAmount?: number;
        billingDay?: number;
      }[] = [];

      for (const item of rawItems) {
        const { line, data } = item;
        const name = data.name;
        if (!name) {
          results.push({ line, status: "ERROR", name: "Row " + line, reason: "Plan name is required" });
          continue;
        }
        const course = courseMap.get(data.courseCode.toUpperCase());
        if (!course) {
          results.push({ line, status: "ERROR", name, reason: `Course code "${data.courseCode}" not found` });
          continue;
        }
        if (course.feeMode === "SUBJECT_WISE") {
          results.push({ line, status: "ERROR", name, reason: "Subject-wise courses require per-subject pricing and cannot be bulk-imported" });
          continue;
        }
        if (data.planType !== "ONE_TIME" && data.planType !== "RECURRING") {
          results.push({ line, status: "ERROR", name, reason: `Invalid plan type "${data.planType}" — must be ONE_TIME or RECURRING` });
          continue;
        }
        if (data.planType === "ONE_TIME") {
          if (!hasAtMostTwoDecimals(data.courseFee)) {
            results.push({ line, status: "ERROR", name, reason: "Invalid course fee amount" });
            continue;
          }
          if (!Number.isInteger(data.installmentCount) || data.installmentCount < 1) {
            results.push({ line, status: "ERROR", name, reason: "Installment count must be a positive integer" });
            continue;
          }
          toCreate.push({
            line,
            name,
            courseId: course.id,
            planType: "ONE_TIME",
            courseFee: data.courseFee,
            installmentCount: data.installmentCount,
          });
        } else {
          if (!hasAtMostTwoDecimals(data.monthlyAmount)) {
            results.push({ line, status: "ERROR", name, reason: "Invalid monthly amount" });
            continue;
          }
          if (!Number.isInteger(data.billingDay) || data.billingDay < 1 || data.billingDay > 28) {
            results.push({ line, status: "ERROR", name, reason: "Billing day must be between 1 and 28" });
            continue;
          }
          toCreate.push({
            line,
            name,
            courseId: course.id,
            planType: "RECURRING",
            monthlyAmount: data.monthlyAmount,
            billingDay: data.billingDay,
          });
        }
      }

      const dryRun = req.body?.dryRun === "true";
      if (!dryRun && toCreate.length > 0) {
        await prisma.$transaction(
          toCreate.map((s) =>
            prisma.feeStructure.create({
              data: {
                instituteId,
                courseId: s.courseId,
                name: s.name,
                planType: s.planType,
                courseFee: s.courseFee,
                installmentCount: s.installmentCount,
                monthlyAmount: s.monthlyAmount,
                billingDay: s.billingDay,
              },
            })
          )
        );
        await auditLog({
          action: "FEE_STRUCTURES_IMPORTED",
          instituteId,
          organizationId: req.user!.organizationId,
          userId: req.user!.id,
          targetType: "FeeStructure",
          metadata: { importedCount: toCreate.length },
        });
      }

      for (const p of toCreate) results.push({ line: p.line, status: "CREATED", name: p.name });
      res.status(dryRun ? 200 : 201).json(formatImportResult(dryRun, toCreate.length, results));
    } catch (err) {
      next(err);
    }
  }
);
