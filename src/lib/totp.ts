import crypto from "crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;

    value = (value << 5) | idx;
    bits += 5;

    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

export const CURRENT_MFA_KEY_VERSION = "v1";

interface InMemoryMfaRecord {
  userId: string;
  totpSecretEncrypted: string;
  iv: string;
  authTag: string;
  recoveryHashes: string[];
  lastUsedStep: number;
  verified: boolean;
}

const memoryMfaStore = new Map<string, InMemoryMfaRecord>();

export function getMemoryMfaStore() {
  return memoryMfaStore;
}

/**
 * Dedicated MFA Encryption Key Retrieval.
 * The ONLY key source is the MFA_ENCRYPTION_KEY environment variable, which must decode to
 * exactly 32 bytes (base64 of 32 bytes, or 32 raw characters). There is no fallback, no
 * derivation from other secrets and no environment-dependent behaviour: a missing or
 * malformed key throws in every environment (tests supply their own test key).
 */
export function getMfaEncryptionKey(_version = CURRENT_MFA_KEY_VERSION): Buffer {
  const envKey = (process.env.MFA_ENCRYPTION_KEY || "").trim();
  if (!envKey) {
    throw new Error(
      "FATAL SECURITY CONFIGURATION: MFA_ENCRYPTION_KEY must be set (exactly 32 bytes, base64 encoded or 32 raw characters)."
    );
  }

  const base64Buffer = Buffer.from(envKey, "base64");
  if (base64Buffer.length === 32) return base64Buffer; // same acceptance rule as validateProductionConfig()
  const utf8Buffer = Buffer.from(envKey, "utf8");
  if (utf8Buffer.length === 32) return utf8Buffer;

  throw new Error(
    "FATAL CONFIG ERROR: MFA_ENCRYPTION_KEY must be exactly 32 bytes (base64 encoded 32 bytes or 32 raw characters)."
  );
}

/**
 * Encrypt TOTP secret with AES-256-GCM using dedicated MFA_ENCRYPTION_KEY
 * Appends key version prefix (v1:) so keys can be safely rotated.
 */
export function encryptTotpSecret(
  secret: string,
  keyVersion = CURRENT_MFA_KEY_VERSION,
  customKey?: Buffer
): { iv: string; cipherText: string; authTag: string; keyVersion: string; serialized: string } {
  const key = customKey || getMfaEncryptionKey(keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  let encrypted = cipher.update(secret, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");
  const ivHex = iv.toString("hex");

  // Version-prefixed ciphertext format
  const versionedCipherText = `${keyVersion}:${encrypted}`;
  const serialized = `${keyVersion}:${ivHex}:${authTag}:${encrypted}`;

  return {
    iv: ivHex,
    cipherText: versionedCipherText,
    authTag,
    keyVersion,
    serialized,
  };
}

/**
 * Decrypt TOTP secret with AES-256-GCM using key version resolution
 */
export function decryptTotpSecret(
  storedCipher: string,
  ivHex?: string,
  authTagHex?: string,
  customKey?: Buffer
): string {
  let version = CURRENT_MFA_KEY_VERSION;
  let rawCipher = storedCipher;
  let iv = ivHex;
  let tag = authTagHex;

  // Check for serialized format "v1:iv:authTag:cipher"
  if (storedCipher.includes(":") && storedCipher.split(":").length === 4) {
    const parts = storedCipher.split(":");
    version = parts[0];
    iv = parts[1];
    tag = parts[2];
    rawCipher = parts[3];
  } else if (storedCipher.startsWith("v1:") || storedCipher.startsWith("v2:")) {
    const colonIdx = storedCipher.indexOf(":");
    version = storedCipher.slice(0, colonIdx);
    rawCipher = storedCipher.slice(colonIdx + 1);
  }

  if (!iv || !tag) {
    throw new Error("Invalid encrypted TOTP payload: missing IV or authentication tag.");
  }

  // Exactly one key: the explicit key passed by the rotation script, otherwise MFA_ENCRYPTION_KEY.
  // No candidate list, no derived or hardcoded keys. An undecryptable secret is an error (it is
  // NOT treated as "not enrolled"); recovery is the audited reset-admin-mfa.ts script.
  if (customKey && customKey.length !== 32) {
    throw new Error("MFA decryption key must be exactly 32 bytes.");
  }
  const key = customKey || getMfaEncryptionKey(version);

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "hex"));
  decipher.setAuthTag(Buffer.from(tag, "hex"));
  let decrypted = decipher.update(rawCipher, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

/**
 * Generate a new TOTP secret (160-bit Base32) and recovery codes
 */
export function generateTotpEnrollment(email: string) {
  const randomBytes = crypto.randomBytes(20);
  const secretBase32 = base32Encode(randomBytes);

  const issuer = "Payana";
  const otpauthUri = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(otpauthUri)}`;

  // Generate 8 10-char recovery codes
  const plainRecoveryCodes: string[] = [];
  const hashedRecoveryCodes: string[] = [];

  for (let i = 0; i < 8; i++) {
    const raw = crypto.randomBytes(5).toString("hex").toUpperCase();
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    plainRecoveryCodes.push(formatted);
    hashedRecoveryCodes.push(crypto.createHash("sha256").update(formatted).digest("hex"));
  }

  const encrypted = encryptTotpSecret(secretBase32);

  return {
    secretBase32,
    otpauthUri,
    qrCodeUrl,
    plainRecoveryCodes,
    hashedRecoveryCodes,
    encrypted,
  };
}

/**
 * Compute RFC 6238 TOTP code for a given counter step
 */
export function computeTotpCode(
  secretBase32: string,
  step = Math.floor(Date.now() / 1000 / 30)
): string {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));

  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;

  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = String(binary % 1000000).padStart(6, "0");
  return otp;
}

export const generateTotpCode = computeTotpCode;

/**
 * Verify TOTP code against secret, rejecting reuse within time window
 */
export function verifyTotpCode({
  code,
  secretBase32,
  lastUsedStep = 0,
  window = 1,
}: {
  code: string;
  secretBase32: string;
  lastUsedStep?: number;
  window?: number;
}): { valid: boolean; currentStep?: number; reason?: string } {
  const cleanCode = code.trim().replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, reason: "Verification code must be 6 digits" };
  }

  const nowStep = Math.floor(Date.now() / 1000 / 30);

  // Check [nowStep - window, nowStep + window]
  for (let step = nowStep - window; step <= nowStep + window; step++) {
    const generated = computeTotpCode(secretBase32, step);
    if (crypto.timingSafeEqual(Buffer.from(generated), Buffer.from(cleanCode))) {
      // Replay defense: Reject reuse if this step (or a newer step) was already used!
      if (step <= lastUsedStep) {
        return {
          valid: false,
          reason: "Code has already been used. Please wait for the next 30-second window code.",
        };
      }
      return { valid: true, currentStep: step };
    }
  }

  return { valid: false, reason: "Invalid verification code" };
}

