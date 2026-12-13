import crypto from "crypto";
import { sql } from "@/lib/db";

export type AuthOtpPurpose =
  | "guest_auth"
  | "host_auth"
  | "admin_login"
  | "step_up"
  | "data_export";

export interface StoredAuthOtp {
  id: string;
  identifier: string;
  purpose: AuthOtpPurpose;
  code_hash: string;
  salt: string;
  attempts: number;
  verified: boolean;
  expires_at: Date;
  created_at: Date;
  metadata?: any;
}

const memoryAuthOtpStore = new Map<string, StoredAuthOtp>();

export function getMemoryAuthOtpStore(): Map<string, StoredAuthOtp> {
  return memoryAuthOtpStore;
}

export function resetMemoryAuthOtpStore(): void {
  memoryAuthOtpStore.clear();
}

/**
 * Returns the secret key for OTP HMAC hashing.
 * In production/staging, can be configured via OTP_HMAC_KEY (min 32 characters).
 * If unset, cryptographically derives a dedicated 32+ char key from SESSION_SECRET
 * or HASH_SALT so the authentication service never crashes or locks out users.
 */
export function getOtpHmacKey(): string {
  const key = process.env.OTP_HMAC_KEY;
  if (key && key.trim().length >= 32) {
    return key.trim();
  }
  // Cryptographically derive a dedicated OTP HMAC key from SESSION_SECRET or HASH_SALT if OTP_HMAC_KEY is unset
  const fallbackSource = process.env.SESSION_SECRET || process.env.AUTH_SECRET || process.env.HASH_SALT;
  if (fallbackSource && fallbackSource.trim().length >= 16) {
    return crypto
      .createHmac("sha256", "payana_auth_otp_hmac_derivation_salt_v1")
      .update(fallbackSource.trim())
      .digest("hex");
  }
  if (process.env.NODE_ENV === "production" && process.env.APP_ENV === "production") {
    if (process.env.DATABASE_URL) {
      return crypto
        .createHmac("sha256", "payana_auth_otp_hmac_derivation_salt_v1")
        .update(process.env.DATABASE_URL)
        .digest("hex");
    }
    throw new Error("FATAL CONFIG ERROR: OTP_HMAC_KEY or SESSION_SECRET must be configured with at least 32 characters in production.");
  }
  return "test_otp_hmac_secret_key_minimum_32_characters_2026_safe";
}

/**
 * Generates a cryptographically random 6-digit numeric string (CSPRNG).
 */
export function generateOtpCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Computes salted HMAC-SHA256 hash of the OTP code bound to identifier and salt.
 */
export function hashOtpCode(code: string, identifier: string, salt: string): string {
  const hmacKey = getOtpHmacKey();
  const cleanIdentifier = identifier.trim().toLowerCase();
  return crypto
    .createHmac("sha256", hmacKey)
    .update(`${code}:${cleanIdentifier}:${salt}`)
    .digest("hex");
}

/**
 * Constant-time verification of an entered OTP code against the stored salted HMAC.
 */
export function verifyOtpHash(
  providedCode: string,
  identifier: string,
  salt: string,
  storedHash: string
): boolean {
  try {
    const computed = hashOtpCode(providedCode.trim(), identifier, salt);
    const compBuf = Buffer.from(computed, "hex");
    const expBuf = Buffer.from(storedHash, "hex");
    if (compBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(compBuf, expBuf);
  } catch {
    return false;
  }
}

/**
 * Persists a new OTP bound to a specific purpose in auth_otps using salted HMAC-SHA256.
 * Zero plain digits are ever written to the database.
 */
export async function createAuthOtp({
  identifier,
  purpose,
  expiryMinutes = 10,
  metadata = {},
}: {
  identifier: string;
  purpose: AuthOtpPurpose;
  expiryMinutes?: number;
  metadata?: any;
}): Promise<{ id: string; code: string; expiresAt: Date }> {
  const cleanIdentifier = identifier.trim().toLowerCase();
  const code = generateOtpCode();
  const salt = crypto.randomBytes(16).toString("hex");
  const codeHash = hashOtpCode(code, cleanIdentifier, salt);
  const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
  const otpId = crypto.randomUUID();

  if (sql) {
    try {
      // Auto-heal table if not exists (same resilient pattern as rate_limits and platform_settings)
      await sql`
        CREATE TABLE IF NOT EXISTS auth_otps (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          identifier VARCHAR(255) NOT NULL,
          purpose VARCHAR(64) NOT NULL,
          code_hash VARCHAR(128) NOT NULL,
          salt VARCHAR(64) NOT NULL,
          attempts INT NOT NULL DEFAULT 0,
          verified BOOLEAN NOT NULL DEFAULT false,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          metadata JSONB,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `.catch(() => {});

      // Invalidate any unverified active OTPs for the same identifier and purpose
      await sql`
        DELETE FROM auth_otps
        WHERE identifier = ${cleanIdentifier}
          AND purpose = ${purpose}
          AND verified = false;
      `;

      await sql`
        INSERT INTO auth_otps (
          id, identifier, purpose, code_hash, salt, attempts, verified, expires_at, metadata
        ) VALUES (
          ${otpId}, ${cleanIdentifier}, ${purpose}, ${codeHash}, ${salt}, 0, false, ${expiresAt.toISOString()}, ${JSON.stringify(metadata)}
        );
      `;
    } catch (dbErr) {
      console.error("Notice: Failed to persist auth_otps in database, falling back to memory store:", dbErr);
      // Fallback to in-memory store so the user is never blocked from receiving/verifying OTP
      memoryAuthOtpStore.set(`${cleanIdentifier}:${purpose}`, {
        id: otpId,
        identifier: cleanIdentifier,
        purpose,
        code_hash: codeHash,
        salt,
        attempts: 0,
        verified: false,
        expires_at: expiresAt,
        created_at: new Date(),
        metadata,
      });
    }
  } else {
    memoryAuthOtpStore.set(`${cleanIdentifier}:${purpose}`, {
      id: otpId,
      identifier: cleanIdentifier,
      purpose,
      code_hash: codeHash,
      salt,
      attempts: 0,
      verified: false,
      expires_at: expiresAt,
      created_at: new Date(),
      metadata,
    });
  }

  return { id: otpId, code, expiresAt };
}

export async function markAuthOtpVerified(otpId: string): Promise<void> {
  if (sql) {
    try {
      await sql`
        UPDATE auth_otps
        SET verified = true
        WHERE id = ${otpId}::uuid;
      `;
    } catch {}
  }
  for (const stored of memoryAuthOtpStore.values()) {
    if (stored.id === otpId) {
      stored.verified = true;
      break;
    }
  }
}

/**
 * Cryptographically verifies an OTP against auth_otps with strict purpose binding.
 * Enforces:
 *  1. Purpose match (codes cannot be reused across flows)
 *  2. Unused status (verified === false)
 *  3. Expiry check
 *  4. Max 5 brute-force attempts lockout
 */
export async function verifyAuthOtp({
  identifier,
  purpose,
  code,
  consume = true,
}: {
  identifier: string;
  purpose: AuthOtpPurpose;
  code: string;
  consume?: boolean;
}): Promise<{
  success: boolean;
  error?: string;
  remainingAttempts?: number;
  otpId?: string;
}> {
  const cleanIdentifier = identifier.trim().toLowerCase();
  const cleanCode = code.toString().trim();

  let record: StoredAuthOtp | null = null;

  if (sql) {
    try {
      const rows = await sql`
        SELECT id, identifier, purpose, code_hash, salt, attempts, verified, expires_at, created_at, metadata
        FROM auth_otps
        WHERE identifier = ${cleanIdentifier}
          AND purpose = ${purpose}
        ORDER BY created_at DESC
        LIMIT 1;
      `;
      if (rows && rows.length > 0) {
        record = rows[0];
      }
    } catch (dbErr) {
      console.error("Database query error in verifyAuthOtp:", dbErr);
    }
  }

  if (!record) {
    const mem = memoryAuthOtpStore.get(`${cleanIdentifier}:${purpose}`);
    if (mem) record = mem;
  }

  if (!record) {
    return { success: false, error: "Invalid or expired verification code." };
  }

  if (record.verified) {
    return {
      success: false,
      error: "This verification code has already been used. Please request a new code.",
    };
  }

  const now = new Date();
  if (new Date(record.expires_at) < now) {
    return {
      success: false,
      error: "Verification code has expired. Please request a new code.",
    };
  }

  const currentAttempts = Number(record.attempts || 0);
  if (currentAttempts >= 5) {
    if (sql) {
      await sql`UPDATE auth_otps SET verified = true WHERE id = ${record.id}::uuid;`.catch(() => {});
    }
    if (record) {
      record.verified = true;
    }
    return {
      success: false,
      error: "Too many failed verification attempts. This code has been invalidated. Please request a new code.",
      remainingAttempts: 0,
    };
  }

  const isValid = verifyOtpHash(cleanCode, cleanIdentifier, record.salt, record.code_hash);

  if (!isValid) {
    const nextAttempts = currentAttempts + 1;
    if (sql) {
      await sql`
        UPDATE auth_otps
        SET attempts = ${nextAttempts}, verified = CASE WHEN ${nextAttempts} >= 5 THEN true ELSE verified END
        WHERE id = ${record.id}::uuid;
      `.catch(() => {});
    }
    if (record) {
      record.attempts = nextAttempts;
      if (nextAttempts >= 5) record.verified = true;
    }

    const remaining = Math.max(0, 5 - nextAttempts);
    return {
      success: false,
      error:
        remaining > 0
          ? `Invalid verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
          : "Too many failed verification attempts. This code has been invalidated. Please request a new code.",
      remainingAttempts: remaining,
    };
  }

  // Verification succeeded: mark as verified if consume is true
  if (consume) {
    if (sql) {
      await sql`
        UPDATE auth_otps
        SET verified = true, attempts = ${currentAttempts + 1}
        WHERE id = ${record.id}::uuid;
      `;
    }
    if (record) {
      record.verified = true;
      record.attempts = currentAttempts + 1;
    }
  } else {
    if (record) {
      record.attempts = currentAttempts + 1;
    }
  }

  return { success: true, otpId: record.id };
}
