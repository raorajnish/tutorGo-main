import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { checkEncryptionConfig, decrypt, encrypt, needsReencrypt, resetCryptoCache } from "../src/lib/crypto.js";
import { createCipheriv, randomBytes } from "node:crypto";

const K1 = "00112233445566778899aabbccddeeff".repeat(2);
const K2 = "ffeeddccbbaa99887766554433221100".repeat(2);

beforeEach(() => {
  process.env.ENCRYPTION_KEY = K1;
  delete process.env.ENCRYPTION_KEY_PREVIOUS;
  resetCryptoCache();
});

test("round-trips with a purpose", () => {
  const c = encrypt("secret", "face-template:u1");
  assert.ok(c.startsWith("v2:"));
  assert.equal(decrypt(c, "face-template:u1"), "secret");
});

test("a value copied to another subject fails to decrypt", () => {
  const c = encrypt("secret", "face-template:u1");
  assert.throws(() => decrypt(c, "face-template:u2"));
  assert.throws(() => decrypt(c)); // purpose is mandatory once it was bound
});

test("tampering is detected", () => {
  const c = encrypt("secret", "p");
  const bad = c.slice(0, -4) + (c.endsWith("AAAA") ? "BBBB" : "AAAA");
  assert.throws(() => decrypt(bad, "p"));
});

test("legacy (no kid, no purpose) values still decrypt", () => {
  const iv = randomBytes(12);
  const ci = createCipheriv("aes-256-gcm", Buffer.from(K1, "hex"), iv);
  const ct = Buffer.concat([ci.update("old", "utf8"), ci.final()]);
  const legacy = Buffer.concat([iv, ci.getAuthTag(), ct]).toString("base64");
  assert.equal(decrypt(legacy), "old");
  assert.equal(needsReencrypt(legacy), true);
});

test("key rotation: old key in ENCRYPTION_KEY_PREVIOUS still reads, re-encrypt moves to the new key", () => {
  const old = encrypt("secret", "p");
  process.env.ENCRYPTION_KEY = K2;
  resetCryptoCache();
  assert.throws(() => decrypt(old, "p")); // no previous key configured
  process.env.ENCRYPTION_KEY_PREVIOUS = K1;
  resetCryptoCache();
  assert.equal(decrypt(old, "p"), "secret");
  assert.equal(needsReencrypt(old), true);
  const fresh = encrypt(decrypt(old, "p"), "p");
  assert.equal(needsReencrypt(fresh), false);
  delete process.env.ENCRYPTION_KEY_PREVIOUS;
  resetCryptoCache();
  assert.equal(decrypt(fresh, "p"), "secret");
});

test("startup check rejects missing, malformed and placeholder keys", () => {
  delete process.env.ENCRYPTION_KEY;
  assert.ok(checkEncryptionConfig().length > 0);
  process.env.ENCRYPTION_KEY = "xyz";
  assert.ok(checkEncryptionConfig().length > 0);
  process.env.ENCRYPTION_KEY = "0".repeat(64);
  assert.ok(checkEncryptionConfig().some((p) => /placeholder/.test(p)));
  process.env.ENCRYPTION_KEY = K1;
  assert.deepEqual(checkEncryptionConfig(), []);
  process.env.ENCRYPTION_KEY_PREVIOUS = "nope";
  assert.ok(checkEncryptionConfig().length > 0);
});
