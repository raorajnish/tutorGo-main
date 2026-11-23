import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/http.js";
import { authenticate, requireInstitute, requireRoles } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

export const feedbackRouter = Router();

feedbackRouter.use(authenticate, requireInstitute);

const feedbackSchema = z.object({
  isAnonymous: z.boolean().default(false),
  rating: z.number().int().min(1).max(5).optional().nullable(),
  category: z.enum(["TEACHING", "FACILITIES", "ADMIN", "OTHER"]).optional().nullable(),
  message: z.string().trim().min(5, "Message must be at least 5 characters").max(1000, "Message cannot exceed 1000 characters"),
});

// Student submits feedback
feedbackRouter.post("/", requireRoles("STUDENT"), validateBody(feedbackSchema), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const body = req.body as z.infer<typeof feedbackSchema>;

    const student = await prisma.student.findFirst({
      where: { userId: req.user!.id, instituteId },
      select: { id: true },
    });

    if (!student) {
      throw ApiError.forbidden("Student profile not found for this account");
    }

    const created = await prisma.instituteFeedback.create({
      data: {
        instituteId,
        studentId: student.id,
        isAnonymous: body.isAnonymous,
        rating: body.rating ?? null,
        category: body.category ?? null,
        message: body.message,
      },
      select: {
        id: true,
        isAnonymous: true,
        rating: true,
        category: true,
        message: true,
        createdAt: true,
      },
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

// Student views their own past feedback
feedbackRouter.get("/my", requireRoles("STUDENT"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const student = await prisma.student.findFirst({
      where: { userId: req.user!.id, instituteId },
      select: { id: true },
    });

    if (!student) {
      throw ApiError.forbidden("Student profile not found");
    }

    const list = await prisma.instituteFeedback.findMany({
      where: { instituteId, studentId: student.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        isAnonymous: true,
        rating: true,
        category: true,
        message: true,
        reviewedAt: true,
        createdAt: true,
      },
    });

    res.json(list);
  } catch (err) {
    next(err);
  }
});

// Admins view all feedback (anonymized where isAnonymous is true)
feedbackRouter.get("/", requireRoles("OWNER", "ADMIN"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    const rating = req.query.rating ? Number(req.query.rating) : undefined;
    const reviewed = req.query.reviewed === "true" ? true : req.query.reviewed === "false" ? false : undefined;

    const list = await prisma.instituteFeedback.findMany({
      where: {
        instituteId,
        category: category || undefined,
        rating: rating || undefined,
        reviewedAt: reviewed === true ? { not: null } : reviewed === false ? null : undefined,
      },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            studentCode: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // Strip student identity if isAnonymous is true
    const sanitized = list.map((item) => {
      const { student, ...rest } = item;
      return {
        ...rest,
        student: item.isAnonymous ? null : student,
      };
    });

    res.json(sanitized);
  } catch (err) {
    next(err);
  }
});

// Admin marks feedback as reviewed
feedbackRouter.patch("/:id/review", requireRoles("OWNER", "ADMIN"), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const id = req.params.id as string;

    const feedback = await prisma.instituteFeedback.findUnique({ where: { id } });
    if (!feedback || feedback.instituteId !== instituteId) {
      throw ApiError.notFound("Feedback not found");
    }

    const updated = await prisma.instituteFeedback.update({
      where: { id },
      data: {
        reviewedAt: new Date(),
        reviewedById: req.user!.id,
      },
    });

    res.json({ ok: true, reviewedAt: updated.reviewedAt });
  } catch (err) {
    next(err);
  }
});
