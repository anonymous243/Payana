import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { createPersistentSession, getSessionCookieOptions } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { verifyPassword } from "@/lib/password";
import { isAdminRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

// One message for every failure, so nobody can find out which emails have accounts or passwords.
const WRONG = "Incorrect email or password. You can also sign in with an email code.";

/**
 * Guest / host sign-in with email + password. Accounts without a password (and all staff
 * accounts) always get the same error; they sign in with an email code (or /admin/login).
 */
export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;
    if (!sql) {
      return NextResponse.json({ error: "Sign-in is temporarily unavailable. Please try again shortly." }, { status: 503 });
    }

    const body = await req.json().catch(() => ({}));
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const requestedRole = body?.role === "host" ? "host" : "guest";
    if (!email || !password || email.length > 254) {
      return NextResponse.json({ error: WRONG }, { status: 401 });
    }

    // Per account (any network) and per network (any account): stops guessing and spraying.
    const ip = extractClientIp(req);
    const perEmail = await checkRateLimit({ key: `pw_login_email_${email}`, limit: 8, windowSeconds: 900 });
    const perIp =
      ip && ip !== "unknown"
        ? await checkRateLimit({ key: `pw_login_ip_${ip}`, limit: 30, windowSeconds: 900 })
        : { allowed: true };
    if (!perEmail.allowed || !perIp.allowed) {
      return NextResponse.json(
        { error: "Too many sign-in attempts. Please wait 15 minutes or sign in with an email code." },
        { status: 429 }
      );
    }

    const rows = await sql`
      SELECT id, full_name, email, phone, role, account_status, password_hash
      FROM users WHERE lower(email) = ${email} LIMIT 1;
    `;
    const user = rows[0];
    // verifyPassword does the full hash work even with no user/hash (same timing either way).
    const ok = await verifyPassword(password, user?.password_hash);
    if (!user || !ok) {
      return NextResponse.json({ error: WRONG }, { status: 401 });
    }

    const role = String(user.role || "").toLowerCase();
    // Staff sign in only through /admin/login (password + authenticator code).
    if (isAdminRole(role)) {
      return NextResponse.json({ error: WRONG }, { status: 401 });
    }
    const staff = await sql`SELECT 1 FROM admin_team_members WHERE lower(email) = ${email} LIMIT 1;`.catch(() => []);
    if (staff.length > 0) {
      return NextResponse.json({ error: WRONG }, { status: 401 });
    }
    if (String(user.account_status || "ACTIVE").toUpperCase() === "SUSPENDED") {
      return NextResponse.json(
        { error: "This account has been suspended. Please contact support@payana.in.", code: "ACCOUNT_SUSPENDED" },
        { status: 403 }
      );
    }

    // Same rule as email-code sign-in: a guest using the host sign-in becomes a host.
    let finalRole: "host" | "guest" = role === "host" ? "host" : "guest";
    if (requestedRole === "host" && finalRole === "guest") {
      const upgraded = await sql`
        UPDATE users SET role = 'host', last_login_at = CURRENT_TIMESTAMP
        WHERE id = ${user.id} AND (role IS NULL OR LOWER(role) IN ('guest', ''))
        RETURNING role;
      `;
      if (upgraded.length > 0) finalRole = "host";
    } else {
      await sql`UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ${user.id};`;
    }

    const sessionUser = {
      id: user.id,
      full_name: user.full_name || email.split("@")[0],
      email: user.email,
      phone: user.phone,
      role: finalRole,
      verified: true,
    };
    const token = await createPersistentSession(sessionUser as any);
    const cookieOpts = getSessionCookieOptions(finalRole);
    const isMobileClient = req.headers.get("x-client-platform")?.toLowerCase() === "mobile";

    const response = NextResponse.json({
      success: true,
      user: sessionUser,
      ...(isMobileClient ? { token } : {}),
    });
    response.cookies.set({
      name: cookieOpts.name,
      value: token,
      httpOnly: cookieOpts.httpOnly,
      secure: cookieOpts.secure,
      sameSite: cookieOpts.sameSite,
      maxAge: cookieOpts.maxAge,
      path: cookieOpts.path,
    });
    return response;
  } catch (err) {
    return createErrorResponse(500, "Could not sign you in. Please try again.", err);
  }
}
