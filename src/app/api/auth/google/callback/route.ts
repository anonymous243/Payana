import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { createPersistentSession, getSessionCookieOptions } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { cleanSignupName } from "@/lib/signupToken";
import { postSignInPath, safeNextPath } from "@/lib/searchParams";
import {
  GOOGLE_STATE_COOKIE,
  appOrigin,
  googleRedirectUri,
  isGoogleSignInConfigured,
  sameSecret,
} from "@/lib/googleOAuth";

export const dynamic = "force-dynamic";

const PRIVILEGED_ROLES = new Set([
  "super_admin",
  "finance",
  "ops_inspector",
  "support",
  "read_only",
  "admin",
  "finance_controller",
  "support_agent",
]);

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i !== -1 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function clearStateCookie(res: NextResponse) {
  res.cookies.set({ name: GOOGLE_STATE_COOKIE, value: "", maxAge: 0, path: "/api/auth/google" });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** Failures go back to /login with a short code the page turns into a message (no details leak). */
function fail(req: Request, code: string, next = "/") {
  return clearStateCookie(
    NextResponse.redirect(`${appOrigin(req)}/login?error=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}`)
  );
}

/**
 * Google redirects here. We check state (same browser, same tab, < 10 min), exchange the code
 * with our secret + PKCE verifier, accept only a Google-verified email, then sign in the
 * existing account with that email or create a guest account. Staff accounts are refused:
 * they sign in only at /admin/login.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);

  let saved: { s?: unknown; v?: unknown; n?: unknown } = {};
  try {
    saved = JSON.parse(readCookie(req, GOOGLE_STATE_COOKIE) || "{}");
  } catch {}
  const next = safeNextPath(typeof saved.n === "string" ? saved.n : null);

  if (!isGoogleSignInConfigured()) return fail(req, "google_unavailable", next);
  if (url.searchParams.get("error")) return fail(req, "google_cancelled", next);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || typeof saved.s !== "string" || typeof saved.v !== "string" || !sameSecret(state, saved.s)) {
    return fail(req, "google_expired", next);
  }

  const ip = extractClientIp(req);
  if (ip && ip !== "unknown") {
    const limit = await checkRateLimit({ key: `google_callback_ip_${ip}`, limit: 20, windowSeconds: 900 });
    if (!limit.allowed) return fail(req, "google_failed", next);
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
        redirect_uri: googleRedirectUri(req),
        grant_type: "authorization_code",
        code_verifier: saved.v,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const tokens = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || typeof tokens?.access_token !== "string") return fail(req, "google_failed", next);

    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(8000),
    });
    const profile = await infoRes.json().catch(() => ({}));
    const email = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : "";
    if (!infoRes.ok || !email || profile?.email_verified !== true) return fail(req, "google_unverified", next);

    if (!sql) return fail(req, "google_failed", next);

    const staff = await sql`SELECT 1 FROM admin_team_members WHERE lower(email) = ${email} LIMIT 1;`.catch(() => [{ blocked: 1 }]);
    if (staff.length > 0) return fail(req, "google_staff", next);

    let user: any;
    const existing = await sql`SELECT * FROM users WHERE lower(email) = ${email} LIMIT 1;`;
    if (existing.length > 0) {
      user = existing[0];
      if (PRIVILEGED_ROLES.has(String(user.role || "").toLowerCase())) return fail(req, "google_staff", next);
      if (String(user.account_status || "ACTIVE").toUpperCase() === "SUSPENDED") return fail(req, "google_suspended", next);
      await sql`UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ${user.id};`;
    } else {
      const name = cleanSignupName(profile?.name) || email.split("@")[0];
      const inserted = await sql`
        INSERT INTO users (full_name, email, role, verified)
        VALUES (${name}, ${email}, 'guest', true)
        ON CONFLICT DO NOTHING
        RETURNING *;
      `;
      user = inserted[0] || (await sql`SELECT * FROM users WHERE lower(email) = ${email} LIMIT 1;`)[0];
      if (!user) return fail(req, "google_failed", next);
    }

    // Existing hosts keep their host account; everyone else is a guest. Never a staff role.
    const role = user.role === "host" ? "host" : "guest";
    const sessionUser = {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone || null,
      role,
      verified: true,
    };
    const sessionToken = await createPersistentSession(sessionUser as any);
    const cookieOpts = getSessionCookieOptions(role);

    const res = clearStateCookie(NextResponse.redirect(`${appOrigin(req)}${postSignInPath(role, next)}`));
    res.cookies.set({
      name: cookieOpts.name,
      value: sessionToken,
      httpOnly: cookieOpts.httpOnly,
      secure: cookieOpts.secure,
      sameSite: cookieOpts.sameSite,
      maxAge: cookieOpts.maxAge,
      path: cookieOpts.path,
    });
    return res;
  } catch (err: any) {
    console.error("[google-oauth] callback failed:", err?.name || "error");
    return fail(req, "google_failed", next);
  }
}
