import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { createPersistentSession, getSessionCookieOptions } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { cleanSignupName, readSignupToken } from "@/lib/signupToken";
import { createPasswordSetupToken } from "@/lib/password";

export const dynamic = "force-dynamic";

/**
 * Finishes a guest sign-up: the signup token (from verify-otp, proves the email was verified in
 * the last 10 minutes) plus the guest's name creates a guest account and signs them in.
 * Never creates or touches an existing account, and never a staff account.
 */
export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;
    if (!sql) {
      return NextResponse.json({ error: "Sign-up is temporarily unavailable. Please try again shortly." }, { status: 503 });
    }

    const ip = extractClientIp(req);
    if (ip && ip !== "unknown") {
      const limit = await checkRateLimit({ key: `complete_signup_ip_${ip}`, limit: 10, windowSeconds: 900 });
      if (!limit.allowed) {
        return NextResponse.json({ error: "Too many attempts. Please try again in 15 minutes." }, { status: 429 });
      }
    }

    const body = await req.json().catch(() => ({}));
    const email = readSignupToken(body?.signupToken);
    if (!email) {
      return NextResponse.json(
        { error: "This sign-up link has expired. Please request a new code.", code: "SIGNUP_EXPIRED" },
        { status: 400 }
      );
    }
    const name = cleanSignupName(body?.name);
    if (!name) {
      return NextResponse.json({ error: "Please enter your name (2 to 80 characters)." }, { status: 400 });
    }

    // Staff emails sign in only through /admin/login.
    const staff = await sql`SELECT 1 FROM admin_team_members WHERE lower(email) = ${email} LIMIT 1;`.catch(() => []);
    if (staff.length > 0) {
      return NextResponse.json(
        { error: "Administrative accounts must authenticate exclusively through /admin/login." },
        { status: 403 }
      );
    }

    const inserted = await sql`
      INSERT INTO users (full_name, email, role, verified)
      VALUES (${name}, ${email}, 'guest', true)
      ON CONFLICT DO NOTHING
      RETURNING id, full_name, email, phone, role;
    `;
    if (inserted.length === 0) {
      return NextResponse.json(
        { error: "This email already has an account. Please sign in.", code: "ACCOUNT_EXISTS" },
        { status: 409 }
      );
    }
    const u = inserted[0];
    await sql`UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ${u.id};`;

    const user = { id: u.id, full_name: u.full_name, email: u.email, phone: u.phone, role: "guest", verified: true };
    const sessionToken = await createPersistentSession(user as any);
    const cookieOpts = getSessionCookieOptions("guest");
    const isMobileClient = req.headers.get("x-client-platform")?.toLowerCase() === "mobile";

    const response = NextResponse.json({
      success: true,
      user,
      hasPassword: false,
      passwordSetupToken: createPasswordSetupToken(String(u.id)),
      ...(isMobileClient ? { token: sessionToken } : {}),
    });
    response.cookies.set({
      name: cookieOpts.name,
      value: sessionToken,
      httpOnly: cookieOpts.httpOnly,
      secure: cookieOpts.secure,
      sameSite: cookieOpts.sameSite,
      maxAge: cookieOpts.maxAge,
      path: cookieOpts.path,
    });
    return response;
  } catch (err) {
    return createErrorResponse(500, "Could not finish signing up. Please try again.", err);
  }
}
