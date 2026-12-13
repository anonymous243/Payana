import crypto from "crypto";
import { getOtpHmacKey } from "@/lib/otp";

/**
 * Password storage for guests, hosts and admins.
 *
 * One strong, slow, salted hash per user: scrypt (memory-hard, built into Node, no native
 * dependency). Stored as `scrypt$v1$N$r$p$salt$hash` so the cost can be raised later and old
 * hashes still verify. Passwords are never logged, returned, or stored in any other form.
 */

const SCHEME = "scrypt";
const VERSION = "v1";
const N = 32768; // 2^15
const R = 8;
const P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;
// scrypt needs 128 * N * r bytes (32 MiB here); allow headroom.
const MAX_MEM = 64 * 1024 * 1024;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

function scryptAsync(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password.normalize("NFKC"), salt, KEY_LEN, { N: n, r, p, maxmem: MAX_MEM }, (err, key) =>
      err ? reject(err) : resolve(key)
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_LEN);
  const key = await scryptAsync(password, salt, N, R, P);
  return [SCHEME, VERSION, N, R, P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

// Used when the account has no password, so a wrong email takes as long as a wrong password.
let dummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHash) dummyHash = hashPassword(crypto.randomBytes(24).toString("base64url"));
  return dummyHash;
}

/** True only if `stored` is a valid hash of `password`. Always does the full scrypt work. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (typeof password !== "string" || password.length === 0 || password.length > PASSWORD_MAX_LENGTH) {
    await getDummyHash().then((h) => verifyAgainst(crypto.randomBytes(12).toString("hex"), h));
    return false;
  }
  if (!stored || typeof stored !== "string") {
    await verifyAgainst(password, await getDummyHash());
    return false;
  }
  return verifyAgainst(password, stored);
}

async function verifyAgainst(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 7 || parts[0] !== SCHEME || parts[1] !== VERSION) return false;
  const n = Number(parts[2]);
  const r = Number(parts[3]);
  const p = Number(parts[4]);
  // Refuse absurd parameters from a tampered row instead of burning CPU/memory.
  if (!Number.isInteger(n) || n < 16384 || n > 1048576 || (n & (n - 1)) !== 0) return false;
  if (!Number.isInteger(r) || r < 1 || r > 32 || !Number.isInteger(p) || p < 1 || p > 4) return false;
  try {
    const salt = Buffer.from(parts[5], "base64url");
    const expected = Buffer.from(parts[6], "base64url");
    if (salt.length < 16 || expected.length !== KEY_LEN) return false;
    const actual = await scryptAsync(password, salt, n, r, p);
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Plain-language check of a new password. Returns an error message, or null if it is fine. */
export function checkNewPassword(password: unknown, email?: string | null): string | null {
  if (typeof password !== "string") return "Please enter a password.";
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (/^(.)\1+$/.test(password)) return "Don't use the same character repeated.";
  const lower = password.toLowerCase();
  const local = String(email || "").toLowerCase().split("@")[0];
  if (email && (lower === String(email).toLowerCase() || (local.length >= 4 && lower.includes(local)))) {
    return "Don't use your email address in your password.";
  }
  if (COMMON.has(lower)) return "This password is too common. Please choose another.";
  return null;
}

const COMMON = new Set([
  "1234567890",
  "12345678910",
  "0123456789",
  "qwertyuiop",
  "password123",
  "password1234",
  "iloveyou123",
  "1q2w3e4r5t",
  "qwerty12345",
  "abcd123456",
  "payana12345",
  "payana@123",
  "welcome123",
  "admin12345",
]);

/**
 * Short-lived proof that this user just signed in with an email code (verify-otp / sign-up).
 * Lets them set or reset a password without knowing the old one ("forgot password").
 * Bound to the user id, HMAC-signed with a domain-separated key, valid for 15 minutes.
 */
const SETUP_PURPOSE = "password_setup_v1";
export const PASSWORD_SETUP_TOKEN_TTL_MS = 15 * 60 * 1000;

function setupKey(): Buffer {
  return crypto.createHmac("sha256", getOtpHmacKey()).update(`payana:${SETUP_PURPOSE}`).digest();
}

export function createPasswordSetupToken(userId: string, now = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({ p: SETUP_PURPOSE, u: String(userId), x: now + PASSWORD_SETUP_TOKEN_TTL_MS })
  ).toString("base64url");
  const mac = crypto.createHmac("sha256", setupKey()).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

/** Returns the user id the token was issued for, or null if forged, expired or malformed. */
export function readPasswordSetupToken(token: unknown, now = Date.now()): string | null {
  if (typeof token !== "string" || token.length > 1000) return null;
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(crypto.createHmac("sha256", setupKey()).update(payload).digest("base64url"));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (data?.p !== SETUP_PURPOSE || typeof data.u !== "string" || typeof data.x !== "number") return null;
    if (now > data.x) return null;
    return data.u;
  } catch {
    return null;
  }
}
