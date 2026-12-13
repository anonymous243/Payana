import crypto from "crypto";

/**
 * Google sign-in for guests (OAuth 2.0 authorization code flow + PKCE, server side).
 * Switched on only when BOTH GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set; until then the
 * button is hidden and the routes refuse. The secret lives only in server env (Railway).
 */
export const GOOGLE_STATE_COOKIE = "payana_google_oauth";
export const GOOGLE_STATE_TTL_SECONDS = 600;

export function isGoogleSignInConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

/** Public site origin used for the redirect URI (must match the one registered with Google). */
export function appOrigin(req: Request): string {
  return (process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin).replace(/\/+$/, "");
}

export function googleRedirectUri(req: Request): string {
  return `${appOrigin(req)}/api/auth/google/callback`;
}

/** Random state + PKCE verifier; the challenge is sent to Google, the rest stays in our cookie. */
export function newGoogleAuthRequest() {
  const state = crypto.randomBytes(24).toString("base64url");
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { state, verifier, challenge };
}

export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}
