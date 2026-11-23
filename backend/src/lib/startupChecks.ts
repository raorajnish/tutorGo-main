import { isCloudinaryConfigured } from "../services/uploads.js";
import { checkEncryptionConfig } from "./crypto.js";

/**
 * Fails loudly at boot rather than silently at request time. Without
 * Cloudinary configured, services/uploads.ts falls back to local disk — fine
 * for local dev, but on Render (and any host without a mounted volume) the
 * container filesystem is ephemeral, so every test paper and payment proof
 * "saved" that way is silently gone on the next deploy or restart. Catching
 * this here, once, at startup is cheaper than debugging a support ticket
 * about a vanished payment receipt weeks after the first deploy without it.
 */
export function assertProductionConfig(): void {
  if (process.env.NODE_ENV !== "production") return;

  // Face templates, MFA secrets and WhatsApp tokens are all encrypted with this
  // key. A missing or placeholder key must stop the boot, not surface later as
  // a 503 on the first enrolment.
  const keyProblems = checkEncryptionConfig();
  if (keyProblems.length) throw new Error(`Encryption is not configured for production: ${keyProblems.join("; ")}.`);

  if (!isCloudinaryConfigured() && process.env.ALLOW_LOCAL_UPLOADS !== "true" && process.env.STORAGE_DRIVER !== "local") {
    throw new Error(
      "CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET must all be set in production " +
        "(or set ALLOW_LOCAL_UPLOADS=true if hosting on a persistent VPS with local disk storage)."
    );
  }
}
