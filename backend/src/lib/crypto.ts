import { randomBytes, createCipheriv, createDecipheriv, createHash } from "node:crypto";

const IV_LENGTH = 12; // GCM standard nonce size
const TAG_LENGTH = 16;

/**
 * Wire formats
 *   v2:<kid>:<base64(iv|tag|ciphertext)>   current. Encrypted with the key whose
 *                                          id is <kid>; the optional `purpose` is
 *                                          bound as GCM additional authenticated
 *                                          data, so a value copied to another
 *                                          row/field fails to decrypt.
 *   <base64(iv|tag|ciphertext)>            legacy (no kid, no purpose). Still
 *                                          readable with the current or a
 *                                          previous key until rotated.
 *
 * Keys: ENCRYPTION_KEY is the current key. ENCRYPTION_KEY_PREVIOUS is an optional
 * comma-separated list of retired keys that can still DECRYPT; run
 * `npm run secrets:rotate` to re-encrypt everything under the current key.
 */

export class CryptoConfigError extends Error {}

interface KeyRing {
  current: { kid: string; key: Buffer };
  all: Map<string, Buffer>;
}

let ring: KeyRing | null = null;

const HEX64 = /^[0-9a-fA-F]{64}$/;
const kidOf = (key: Buffer) => createHash("sha256").update(key).digest("hex").slice(0, 8);

/** All-zero / single-repeated-byte keys are placeholders, never real secrets. */
export function isWeakKey(key: Buffer): boolean {
  return key.every((b) => b === key[0]);
}

function parseKey(raw: string, name: string): Buffer {
  if (!HEX64.test(raw.trim())) throw new CryptoConfigError(`${name} must be a 32-byte key, hex-encoded (64 hex characters)`);
  return Buffer.from(raw.trim(), "hex");
}

function loadRing(): KeyRing {
  if (ring) return ring;
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) throw new CryptoConfigError("ENCRYPTION_KEY is not set");
  const key = parseKey(raw, "ENCRYPTION_KEY");
  const all = new Map<string, Buffer>();
  const current = { kid: kidOf(key), key };
  all.set(current.kid, key);
  for (const part of (process.env.ENCRYPTION_KEY_PREVIOUS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const k = parseKey(part, "ENCRYPTION_KEY_PREVIOUS");
    all.set(kidOf(k), k);
  }
  ring = { current, all };
  return ring;
}

/** Test hook / after env changes. */
export function resetCryptoCache(): void {
  ring = null;
}

/**
 * Startup gate. In production a missing, malformed or placeholder key is fatal
 * (returns problems; the caller exits). Elsewhere the caller may only warn.
 */
export function checkEncryptionConfig(): string[] {
  const problems: string[] = [];
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) problems.push("ENCRYPTION_KEY is not set");
  else if (!HEX64.test(raw.trim())) problems.push("ENCRYPTION_KEY must be 64 hex characters (32 bytes)");
  else if (isWeakKey(Buffer.from(raw.trim(), "hex"))) problems.push("ENCRYPTION_KEY is a placeholder (all-same bytes) — generate a real one");
  for (const part of (process.env.ENCRYPTION_KEY_PREVIOUS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    if (!HEX64.test(part)) problems.push("ENCRYPTION_KEY_PREVIOUS contains a value that is not 64 hex characters");
  }
  return problems;
}

/** AES-256-GCM. `purpose` (e.g. "face-template:<subjectId>") is authenticated, not stored. */
export function encrypt(plaintext: string, purpose?: string): string {
  const { current } = loadRing();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", current.key, iv);
  if (purpose) cipher.setAAD(Buffer.from(purpose, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const packed = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
  return `v2:${current.kid}:${packed}`;
}

function open(key: Buffer, buf: Buffer, purpose?: string): string {
  const iv = buf.subarray(0, IV_LENGTH);
  const tag = buf.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const ct = buf.subarray(IV_LENGTH + TAG_LENGTH);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  if (purpose) d.setAAD(Buffer.from(purpose, "utf8"));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}

/**
 * Throws on any failure (wrong key, tampering, wrong purpose). Legacy values
 * carry no purpose, so they are accepted without one until rotated.
 */
export function decrypt(packed: string, purpose?: string): string {
  const { all } = loadRing();
  if (packed.startsWith("v2:")) {
    const [, kid, body] = packed.split(":");
    const key = kid ? all.get(kid) : undefined;
    if (!key || !body) throw new Error("no key available for this ciphertext");
    return open(key, Buffer.from(body, "base64"), purpose);
  }
  const buf = Buffer.from(packed, "base64");
  let last: unknown;
  for (const key of all.values()) {
    try {
      return open(key, buf);
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error("decryption failed");
}

/** True when the value is legacy-format or under a retired key, i.e. rotation would change it. */
export function needsReencrypt(packed: string): boolean {
  if (!packed.startsWith("v2:")) return true;
  return packed.split(":")[1] !== loadRing().current.kid;
}
