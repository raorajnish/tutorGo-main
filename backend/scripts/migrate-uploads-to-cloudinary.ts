import "dotenv/config";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { v2 as cloudinary } from "cloudinary";
import { prisma } from "../src/lib/prisma.js";
import { UPLOAD_ROOT, isCloudinaryConfigured, type AssetVisibility } from "../src/services/uploads.js";

/**
 * Migrates existing `disk:...` uploads from local VPS storage to Cloudinary.
 * Run: `npm run uploads:migrate-to-cloudinary [-- --delete-local]`
 */
async function uploadLocalFileToCloudinary(
  publicId: string,
  visibility: AssetVisibility
): Promise<{ url: string; publicId: string; resolvedPath: string }> {
  const relative = publicId.slice("disk:".length);
  const resolvedPath = path.resolve(UPLOAD_ROOT, relative);
  if (!resolvedPath.startsWith(path.resolve(UPLOAD_ROOT))) {
    throw new Error(`Refusing path outside UPLOAD_ROOT: ${publicId}`);
  }

  const buffer = await readFile(resolvedPath);
  const parts = relative.split("/");
  const folder = parts.length >= 2 ? `tutorgo/${parts[1]}/${parts[0]}` : "tutorgo/migrated";
  const baseId = path.basename(relative, path.extname(relative));

  const uploaded = await new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: baseId,
        resource_type: "image",
        type: visibility === "authenticated" ? "authenticated" : "upload",
        overwrite: false,
      },
      (err, res) => {
        if (err || !res) return reject(err ?? new Error("Cloudinary upload failed"));
        resolve(res);
      }
    );
    stream.end(buffer);
  });

  const url =
    visibility === "authenticated"
      ? cloudinary.url(uploaded.public_id, {
          resource_type: "image",
          type: "authenticated",
          secure: true,
          sign_url: false,
        })
      : uploaded.secure_url;

  return { url, publicId: uploaded.public_id, resolvedPath };
}

async function main() {
  if (!isCloudinaryConfigured()) {
    console.error("Error: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET must be set.");
    process.exit(1);
  }
  const deleteLocal = process.argv.includes("--delete-local");
  let migrated = 0;
  let failed = 0;

  async function migrateOne(
    label: string,
    diskPublicId: string,
    visibility: AssetVisibility,
    updateRow: (url: string, publicId: string) => Promise<unknown>
  ) {
    try {
      const res = await uploadLocalFileToCloudinary(diskPublicId, visibility);
      await updateRow(res.url, res.publicId);
      if (deleteLocal) await unlink(res.resolvedPath).catch(() => {});
      migrated++;
    } catch (err) {
      failed++;
      console.warn(`[migrate] ${label} (${diskPublicId}) failed:`, err instanceof Error ? err.message : err);
    }
  }

  const [proofs, students, users, tests, resources] = await Promise.all([
    prisma.paymentProof.findMany({ where: { assetPublicId: { startsWith: "disk:" } }, select: { id: true, assetPublicId: true } }),
    prisma.student.findMany({ where: { photoPublicId: { startsWith: "disk:" } }, select: { id: true, photoPublicId: true } }),
    prisma.user.findMany({ where: { photoPublicId: { startsWith: "disk:" } }, select: { id: true, photoPublicId: true } }),
    prisma.test.findMany({ where: { paperAssetPublicId: { startsWith: "disk:" } }, select: { id: true, paperAssetPublicId: true } }),
    prisma.studyResource.findMany({ where: { assetPublicId: { startsWith: "disk:" } }, select: { id: true, assetPublicId: true } }),
  ]);

  for (const p of proofs) {
    await migrateOne(`PaymentProof:${p.id}`, p.assetPublicId, "authenticated", (url, publicId) =>
      prisma.paymentProof.update({ where: { id: p.id }, data: { assetUrl: url, assetPublicId: publicId } })
    );
  }
  for (const s of students) {
    if (!s.photoPublicId) continue;
    await migrateOne(`Student:${s.id}`, s.photoPublicId, "authenticated", (url, publicId) =>
      prisma.student.update({ where: { id: s.id }, data: { photoUrl: url, photoPublicId: publicId } })
    );
  }
  for (const u of users) {
    if (!u.photoPublicId) continue;
    await migrateOne(`User:${u.id}`, u.photoPublicId, "authenticated", (url, publicId) =>
      prisma.user.update({ where: { id: u.id }, data: { photoUrl: url, photoPublicId: publicId } })
    );
  }
  for (const t of tests) {
    if (!t.paperAssetPublicId) continue;
    await migrateOne(`Test:${t.id}`, t.paperAssetPublicId, "public", (url, publicId) =>
      prisma.test.update({ where: { id: t.id }, data: { paperAssetUrl: url, paperAssetPublicId: publicId } })
    );
  }
  for (const r of resources) {
    if (!r.assetPublicId) continue;
    await migrateOne(`StudyResource:${r.id}`, r.assetPublicId, "public", (url, publicId) =>
      prisma.studyResource.update({ where: { id: r.id }, data: { assetUrl: url, assetPublicId: publicId } })
    );
  }

  console.log(`Migration finished: migrated=${migrated}, failed=${failed}, deleteLocal=${deleteLocal}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
