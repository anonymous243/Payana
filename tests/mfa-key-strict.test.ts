import { describe, it, expect, afterEach, vi } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getMfaEncryptionKey, encryptTotpSecret, decryptTotpSecret } from "@/lib/totp";

const TOTP_SRC = fs.readFileSync(path.join(process.cwd(), "src/lib/totp.ts"), "utf8");

describe("MFA encryption key: MFA_ENCRYPTION_KEY only, exactly 32 bytes, no fallbacks", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  for (const nodeEnv of ["test", "development", "production"]) {
    it(`throws when MFA_ENCRYPTION_KEY is missing (NODE_ENV=${nodeEnv})`, () => {
      vi.stubEnv("NODE_ENV", nodeEnv);
      vi.stubEnv("MFA_ENCRYPTION_KEY", "");
      expect(() => getMfaEncryptionKey()).toThrow(/MFA_ENCRYPTION_KEY must be set/);
      expect(() => encryptTotpSecret("JBSWY3DPEHPK3PXP")).toThrow(/MFA_ENCRYPTION_KEY must be set/);
    });

    it(`throws when MFA_ENCRYPTION_KEY is not 32 bytes (NODE_ENV=${nodeEnv})`, () => {
      vi.stubEnv("NODE_ENV", nodeEnv);
      for (const bad of [
        crypto.randomBytes(16).toString("base64"),
        crypto.randomBytes(31).toString("base64"),
        crypto.randomBytes(33).toString("base64"),
        "short-raw-key",
        "x".repeat(31),
        "x".repeat(33),
      ]) {
        vi.stubEnv("MFA_ENCRYPTION_KEY", bad);
        expect(() => getMfaEncryptionKey()).toThrow(/exactly 32 bytes/);
      }
    });
  }

  it("accepts base64 of 32 bytes and 32 raw characters", () => {
    const b64 = crypto.randomBytes(32);
    vi.stubEnv("MFA_ENCRYPTION_KEY", b64.toString("base64"));
    expect(getMfaEncryptionKey().equals(b64)).toBe(true);

    const raw = crypto.randomBytes(16).toString("hex"); // 32 chars
    vi.stubEnv("MFA_ENCRYPTION_KEY", raw);
    expect(getMfaEncryptionKey().equals(Buffer.from(raw, "utf8"))).toBe(true);
  });

  it("decrypts only with the configured key: no candidate/fallback keys", () => {
    vi.stubEnv("MFA_ENCRYPTION_KEY", crypto.randomBytes(32).toString("base64"));
    const enc = encryptTotpSecret("JBSWY3DPEHPK3PXP");
    expect(decryptTotpSecret(enc.cipherText, enc.iv, enc.authTag)).toBe("JBSWY3DPEHPK3PXP");

    // Same ciphertext, different configured key → must fail (previously other keys were tried).
    vi.stubEnv("MFA_ENCRYPTION_KEY", crypto.randomBytes(32).toString("base64"));
    expect(() => decryptTotpSecret(enc.cipherText, enc.iv, enc.authTag)).toThrow();
    expect(() => decryptTotpSecret(enc.serialized)).toThrow();
  });

  it("explicit rotation key must be exactly 32 bytes", () => {
    vi.stubEnv("MFA_ENCRYPTION_KEY", crypto.randomBytes(32).toString("base64"));
    const enc = encryptTotpSecret("JBSWY3DPEHPK3PXP");
    expect(() => decryptTotpSecret(enc.cipherText, enc.iv, enc.authTag, Buffer.alloc(16))).toThrow(/exactly 32 bytes/);
  });

  it("totp.ts contains no hardcoded key material and derives nothing from other secrets", () => {
    for (const forbidden of [
      "SESSION_SECRET",
      "AUTH_SECRET",
      "DATABASE_URL",
      "CRON_SECRET",
      "RAZORPAY_KEY_SECRET",
      "PII_ENCRYPTION_KEY",
      "HASH_SALT",
      "candidateKeys",
      "Buffer.alloc(32",
      "NODE_ENV",
      "VITEST",
    ]) {
      expect(TOTP_SRC.includes(forbidden), `totp.ts must not reference ${forbidden}`).toBe(false);
    }
    // No string literal long enough to be key material passed to a hash or Buffer.from
    expect(TOTP_SRC).not.toMatch(/\.update\(\s*["'`][^"'`]{16,}["'`]\s*\)/);
    expect(TOTP_SRC).not.toMatch(/Buffer\.from\(\s*["'`][^"'`]{16,}["'`]/);
  });

  it("reset-admin-mfa.ts keeps working without any MFA key (recovery path for undecryptable secrets)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts/reset-admin-mfa.ts"), "utf8");
    expect(src).not.toMatch(/from\s+["'][^"']*totp["']/);
    expect(src).not.toMatch(/MFA_ENCRYPTION_KEY/);
    expect(src).toMatch(/DELETE FROM user_mfa/);
    expect(src).toMatch(/SET revoked = true/);
    expect(src).toMatch(/ADMIN_MFA_RESET/);
  });
});
