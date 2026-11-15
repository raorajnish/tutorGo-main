import sharp from "sharp";
import { ApiError } from "../lib/http.js";
import { deleteAsset, signedAssetUrl, uploadAsset } from "./uploads.js";

/** Profile photos of students are personal data (often minors), so they are
 * stored as Cloudinary `authenticated` assets and only ever returned as
 * short-lived signed URLs. */
export async function compressProfilePhoto(input: Buffer): Promise<Buffer> {
  try {
    return await sharp(input, { failOn: "none" })
      .rotate()
      .resize({ width: 512, height: 512, fit: "cover", position: "attention" })
      .jpeg({ quality: 78, mozjpeg: true })
      .toBuffer();
  } catch {
    throw ApiError.badRequest("That file isn't a readable image.");
  }
}

export async function storeProfilePhoto(raw: Buffer, instituteId: string) {
  const jpeg = await compressProfilePhoto(raw);
  return uploadAsset(
    { buffer: jpeg, mimetype: "image/jpeg", originalname: "profile.jpg", size: jpeg.length },
    { instituteId, folder: "profile-photos", visibility: "authenticated" }
  );
}

export function signedPhotoUrl(url: string | null | undefined, publicId: string | null | undefined): string | null {
  if (!url || !publicId) return null;
  return signedAssetUrl(publicId, url, { expiresInSeconds: 3600 });
}

export const removePhotoAsset = (publicId: string | null | undefined) => deleteAsset(publicId, "authenticated");
