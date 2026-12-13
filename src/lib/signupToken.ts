import crypto from "crypto";
import { getOtpHmacKey } from "@/lib/otp";

/**
 * Short-lived proof that someone just verified an email code but has no account yet.
 * verify-otp hands it out (instead of silently creating an account); complete-signup takes it
 * together with the guest's name. It is useless for an email that already has an account.
 * Signed with a key derived from the OTP key (domain-separated), valid for 10 minutes.
 */
const PURPOSE = "guest_signup_v1";
export const SIGNUP_TOKEN_TTL_MS = 10 * 60 * 1000;

function signingKey(): Buffer {
  return crypto.createHmac("sha256", getOtpHmacKey()).update(`payana:${PURPOSE}`).digest();
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", signingKey()).update(payload).digest("base64url");
}

export function createSignupToken(email: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ p: PURPOSE, e: email.trim().toLowerCase(), x: now + SIGNUP_TOKEN_TTL_MS })).toString(
    "base64url"
  );
  return `${payload}.${sign(payload)}`;
}

/** Returns the verified email, or null if the token is forged, expired or malformed. */
export function readSignupToken(token: unknown, now = Date.now()): string | null {
  if (typeof token !== "string" || token.length > 1000) return null;
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (data?.p !== PURPOSE || typeof data.e !== "string" || typeof data.x !== "number") return null;
    if (now > data.x) return null;
    return data.e;
  } catch {
    return null;
  }
}

/** A display name for a new account: 2-80 visible characters, no control characters or angle brackets. */
export function cleanSignupName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 80 ? name : null;
}
