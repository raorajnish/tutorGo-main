import { Router } from "express";
import multer from "multer";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/http.js";
import { authenticate, requireInstitute, requireRoles } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { auditLog } from "../services/audit.js";
import { removePhotoAsset, signedPhotoUrl, storeProfilePhoto } from "../services/profilePhoto.js";

/** Profile photos (upload or camera). Independent of the face module — a photo
 * is just a picture; face enrollment is separate. */
export const photosRouter = Router();
photosRouter.use(authenticate, requireInstitute);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
const limiter = rateLimit({ max: 40, windowMs: 15 * 60_000, keyPrefix: "profile-photo" });
const STAFF = ["OWNER", "ADMIN", "RECEPTION"] as const;

photosRouter.post("/student/:id", requireRoles(...STAFF), limiter, upload.single("photo"), async (req, res, next) => {
  try {
    if (!req.file) throw ApiError.badRequest("No photo was uploaded.");
    const instituteId = req.tenantId!;
    const student = await prisma.student.findFirst({ where: { id: req.params.id as string, instituteId } });
    if (!student) throw ApiError.notFound("Student not found");

    const asset = await storeProfilePhoto(req.file.buffer, instituteId);
    await prisma.student.update({ where: { id: student.id }, data: { photoUrl: asset.url, photoPublicId: asset.publicId } });
    await removePhotoAsset(student.photoPublicId);
    await auditLog({ action: "STUDENT_PHOTO_SET", instituteId, userId: req.user!.id, targetType: "Student", targetId: student.id });
    res.json({ photoUrl: signedPhotoUrl(asset.url, asset.publicId) });
  } catch (err) {
    next(err);
  }
});

photosRouter.delete("/student/:id", requireRoles(...STAFF), async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const student = await prisma.student.findFirst({ where: { id: req.params.id as string, instituteId } });
    if (!student) throw ApiError.notFound("Student not found");
    await prisma.student.update({ where: { id: student.id }, data: { photoUrl: null, photoPublicId: null } });
    await removePhotoAsset(student.photoPublicId);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

photosRouter.get("/user/:id", async (req, res, next) => {
  try {
    const targetId = req.params.id as string;
    const isAdmin = ["OWNER", "ADMIN"].includes(req.user!.role);
    if (!isAdmin && req.user!.id !== targetId) throw ApiError.forbidden();
    const user = await prisma.user.findFirst({ where: { id: targetId, instituteId: req.tenantId! }, select: { photoUrl: true, photoPublicId: true } });
    if (!user) throw ApiError.notFound("User not found");
    res.json({ photoUrl: signedPhotoUrl(user.photoUrl, user.photoPublicId) });
  } catch (err) {
    next(err);
  }
});

// Staff photo: an admin can set anyone's in their institute; anyone can set their own.
photosRouter.post("/user/:id", limiter, upload.single("photo"), async (req, res, next) => {
  try {
    if (!req.file) throw ApiError.badRequest("No photo was uploaded.");
    const instituteId = req.tenantId!;
    const targetId = req.params.id as string;
    const isAdmin = ["OWNER", "ADMIN"].includes(req.user!.role);
    if (!isAdmin && req.user!.id !== targetId) throw ApiError.forbidden();
    const user = await prisma.user.findFirst({ where: { id: targetId, instituteId } });
    if (!user) throw ApiError.notFound("User not found");

    const asset = await storeProfilePhoto(req.file.buffer, instituteId);
    await prisma.user.update({ where: { id: user.id }, data: { photoUrl: asset.url, photoPublicId: asset.publicId } });
    await removePhotoAsset(user.photoPublicId);
    res.json({ photoUrl: signedPhotoUrl(asset.url, asset.publicId) });
  } catch (err) {
    next(err);
  }
});

photosRouter.delete("/user/:id", async (req, res, next) => {
  try {
    const instituteId = req.tenantId!;
    const targetId = req.params.id as string;
    const isAdmin = ["OWNER", "ADMIN"].includes(req.user!.role);
    if (!isAdmin && req.user!.id !== targetId) throw ApiError.forbidden();
    const user = await prisma.user.findFirst({ where: { id: targetId, instituteId } });
    if (!user) throw ApiError.notFound("User not found");
    await prisma.user.update({ where: { id: user.id }, data: { photoUrl: null, photoPublicId: null } });
    await removePhotoAsset(user.photoPublicId);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
