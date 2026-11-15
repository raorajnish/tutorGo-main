/**
 * Re-encrypts every stored secret under the CURRENT key (and the v2 / purpose-bound format).
 *
 *   1. Generate a new key:   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 *   2. Set ENCRYPTION_KEY=<new>  and  ENCRYPTION_KEY_PREVIOUS=<old>  (comma-separate several)
 *   3. Deploy, then run:     npm run secrets:rotate            (add -- --dry-run to preview)
 *   4. When it reports 0 left, remove ENCRYPTION_KEY_PREVIOUS.
 *
 * Also migrates legacy values (no purpose) to the purpose-bound format. Safe to re-run.
 * Keep the old key until the run finishes: anything it can't decrypt is reported, never overwritten.
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { checkEncryptionConfig, decrypt, encrypt, needsReencrypt } from "../src/lib/crypto.js";
import { templatePurpose } from "../src/face/service.js";

const dry = process.argv.includes("--dry-run");

async function main() {
  const problems = checkEncryptionConfig();
  if (problems.length) throw new Error(problems.join("; "));
  let changed = 0;
  const failed: string[] = [];

  const redo = (label: string, id: string, value: string, purpose?: string): string | null => {
    if (!needsReencrypt(value) && !purpose) return null;
    try {
      const plain = decrypt(value, purpose);
      const next = encrypt(plain, purpose);
      return next;
    } catch {
      // Legacy values were written without a purpose.
      try {
        return encrypt(decrypt(value), purpose);
      } catch {
        failed.push(`${label}:${id}`);
        return null;
      }
    }
  };

  for (const t of await prisma.faceTemplate.findMany({ select: { id: true, embedding: true, studentId: true, userId: true } })) {
    const owner = t.studentId ?? t.userId;
    if (!owner) continue;
    const purpose = templatePurpose(owner);
    if (t.embedding.startsWith("v2:") && !needsReencrypt(t.embedding)) continue;
    const next = redo("face_template", t.id, t.embedding, purpose);
    if (next) {
      changed++;
      if (!dry) await prisma.faceTemplate.update({ where: { id: t.id }, data: { embedding: next } });
    }
  }
  for (const e of await prisma.faceEnrollment.findMany({ where: { snapshot: { not: null } }, select: { id: true, snapshot: true } })) {
    const next = redo("face_snapshot", e.id, e.snapshot!, "face-snapshot");
    if (next) {
      changed++;
      if (!dry) await prisma.faceEnrollment.update({ where: { id: e.id }, data: { snapshot: next } });
    }
  }
  for (const u of await prisma.user.findMany({ where: { mfaSecret: { not: null } }, select: { id: true, mfaSecret: true } })) {
    const next = redo("mfa_secret", u.id, u.mfaSecret!);
    if (next) {
      changed++;
      if (!dry) await prisma.user.update({ where: { id: u.id }, data: { mfaSecret: next } });
    }
  }
  for (const w of await prisma.instituteWhatsAppConfig.findMany({ select: { id: true, accessToken: true } })) {
    const next = redo("whatsapp_token", w.id, w.accessToken);
    if (next) {
      changed++;
      if (!dry) await prisma.instituteWhatsAppConfig.update({ where: { id: w.id }, data: { accessToken: next } });
    }
  }

  console.log(`${dry ? "[dry run] would re-encrypt" : "re-encrypted"} ${changed} value(s)`);
  if (failed.length) {
    console.error(`could NOT decrypt ${failed.length} value(s) - is the old key in ENCRYPTION_KEY_PREVIOUS?\n  ${failed.join("\n  ")}`);
    process.exitCode = 1;
  }
}

main().finally(() => prisma.$disconnect());
