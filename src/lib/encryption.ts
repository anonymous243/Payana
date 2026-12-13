import crypto from "crypto";

export const CURRENT_PII_KEY_VERSION = "v1";

/**
 * Dedicated PII Encryption Key Retrieval
 * Requirement 4: PII_ENCRYPTION_KEY must be versioned, exactly 32 bytes,
 * and must NEVER reuse MFA_ENCRYPTION_KEY or SESSION_SECRET.
 */
export function getPiiEncryptionKey(version = CURRENT_PII_KEY_VERSION): Buffer {
  const envKey = process.env.PII_ENCRYPTION_KEY;
  const mfaKey = process.env.MFA_ENCRYPTION_KEY;
  const sessionSecret = process.env.SESSION_SECRET;

  if (envKey) {
    // Assert key isolation: No reuse across crypto boundaries
    if (mfaKey && envKey === mfaKey) {
      throw new Error(
        "FATAL SECURITY VIOLATION: PII_ENCRYPTION_KEY must NOT reuse MFA_ENCRYPTION_KEY. Cryptographic domains must be isolated."
      );
    }
    if (sessionSecret && envKey === sessionSecret) {
      throw new Error(
        "FATAL SECURITY VIOLATION: PII_ENCRYPTION_KEY must NOT reuse SESSION_SECRET. Cryptographic domains must be isolated."
      );
    }

    const rawBuffer = Buffer.from(envKey, "base64");
    if (rawBuffer.length === 32) return rawBuffer;
    const utf8Buffer = Buffer.from(envKey, "utf8");
    if (utf8Buffer.length === 32) return utf8Buffer;
    throw new Error(
      "FATAL CONFIG ERROR: PII_ENCRYPTION_KEY must be exactly 32 bytes (base64 encoded 32 bytes or 32 raw characters)."
    );
  }

  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    throw new Error(
      "FATAL SECURITY CONFIGURATION: PII_ENCRYPTION_KEY must be set in production (32 bytes base64)."
    );
  }

  // Deterministic local development and test fallback key
  return crypto
    .createHash("sha256")
    .update(`payana_dev_pii_encryption_key_32_bytes_fallback_${version}`)
    .digest();
}

/**
 * Dedicated Salt for IP and Audit Hashes
 * Requirement 4: HASH_SALT must not reuse SESSION_SECRET or MFA_ENCRYPTION_KEY.
 */
export function getHashSalt(): string {
  const envSalt = process.env.HASH_SALT;
  const mfaKey = process.env.MFA_ENCRYPTION_KEY;
  const sessionSecret = process.env.SESSION_SECRET;

  if (envSalt) {
    if (sessionSecret && envSalt === sessionSecret) {
      throw new Error(
        "FATAL SECURITY VIOLATION: HASH_SALT must NOT reuse SESSION_SECRET. Hash domain must be isolated."
      );
    }
    if (mfaKey && envSalt === mfaKey) {
      throw new Error(
        "FATAL SECURITY VIOLATION: HASH_SALT must NOT reuse MFA_ENCRYPTION_KEY. Hash domain must be isolated."
      );
    }
    if (envSalt.trim().length < 16) {
      throw new Error("FATAL CONFIG ERROR: HASH_SALT must be at least 16 characters long.");
    }
    return envSalt;
  }

  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    throw new Error(
      "FATAL SECURITY CONFIGURATION: HASH_SALT must be configured with at least 16 characters in production."
    );
  }

  return "payana_agreement_ip_hash_salt_dev_fallback_2026";
}

/**
 * Encrypt sensitive host data (PAN, Bank Account Number) with AES-256-GCM at rest.
 */
export function encryptSensitiveData(
  plaintext: string,
  version = CURRENT_PII_KEY_VERSION,
  customKey?: Buffer
): string {
  if (!plaintext) return "";
  const key = customKey || getPiiEncryptionKey(version);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");
  const ivHex = iv.toString("hex");
  return `${version}:${ivHex}:${authTag}:${encrypted}`;
}

/**
 * Decrypt sensitive host data with AES-256-GCM.
 */
export function decryptSensitiveData(ciphertext: string, customKey?: Buffer): string {
  if (!ciphertext) return "";
  const parts = ciphertext.split(":");
  if (parts.length !== 4) {
    throw new Error("Invalid encrypted data format.");
  }
  const [version, ivHex, authTagHex, encrypted] = parts;
  const key = customKey || getPiiEncryptionKey(version);
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

/**
 * Mask PAN: ABCDE1234F -> ABCDE****F
 */
export function maskPan(pan: string): string {
  if (!pan) return "";
  const clean = pan.trim().toUpperCase();
  if (clean.length !== 10) {
    return clean.slice(-4).padStart(clean.length, "*");
  }
  return `${clean.slice(0, 5)}****${clean.slice(9)}`;
}

/**
 * Mask Bank Account Number: 123456789012 -> ••••••••9012
 */
export function maskBankAccount(accountNumber: string): string {
  if (!accountNumber) return "";
  const clean = accountNumber.trim().replace(/\s+/g, "");
  if (clean.length <= 4) return clean;
  return "•".repeat(clean.length - 4) + clean.slice(-4);
}

/**
 * SHA-256 IP hash for host agreement acceptance
 */
export function hashIpAddress(ip: string): string {
  const salt = getHashSalt();
  return crypto.createHash("sha256").update(`${salt}:${ip || "127.0.0.1"}`).digest("hex");
}
