import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { extractRawSessionToken, revokeOtherUserSessions } from "@/lib/auth";
import { requireAuth } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { createErrorResponse } from "@/lib/errors";
import { checkNewPassword, hashPassword, readPasswordSetupToken, verifyPassword } from "@/lib/password";
import { isAdminRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** GET: does the signed-in guest/host have a password? */
export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    if (!sql) return NextResponse.json({ hasPassword: false });
    const rows = await sql`SELECT password_hash IS NOT NULL AS has FROM users WHERE id::text = ${String(auth.user.id)} LIMIT 1;`;
    return NextResponse.json({ hasPassword: Boolean(rows[0]?.has) });
  } catch (err) {
    return createErrorResponse(500, "Could not load your password settings.", err);
  }
}

/**
 * POST: set or change the signed-in guest/host's password.
 * Proof needed: the current password, OR the setup token from a fresh email-code sign-in
 * (covers first-time setup and "forgot password"). Other devices are signed out afterwards.
 * Staff change their password through /api/admin/auth/password (needs an authenticator code).
 */
export async function POST(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;
    const userId = String(user.id);
    const role = String(user.role || "").toLowerCase();
    if (isAdminRole(role)) {
      return NextResponse.json({ error: "Staff passwords are changed from the admin portal." }, { status: 403 });
    }
    if (!sql) {
      return NextResponse.json({ error: "Password settings are temporarily unavailable." }, { status: 503 });
    }

    const limit = await checkRateLimit({ key: `pw_change_${userId}`, limit: 6, windowSeconds: 900 });
    if (!limit.allowed) {
      return NextResponse.json({ error: "Too many attempts. Please try again in 15 minutes." }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const newPassword = body?.newPassword;
    const rows = await sql`SELECT email, password_hash FROM users WHERE id::text = ${userId} LIMIT 1;`;
    if (rows.length === 0) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }
    const { email, password_hash: currentHash } = rows[0];

    const tokenUser = readPasswordSetupToken(body?.setupToken);
    const hasFreshCode = tokenUser !== null && tokenUser === userId;
    let proven = hasFreshCode;
    if (!proven && typeof body?.currentPassword === "string" && currentHash) {
      proven = await verifyPassword(body.currentPassword, currentHash);
    }
    if (!proven) {
      return NextResponse.json(
        {
          error: currentHash
            ? "Your current password is not correct. Forgot it? Sign out and sign in with an email code."
            : "Please sign in with an email code first, then set your password.",
          code: "PASSWORD_PROOF_REQUIRED",
        },
        { status: 403 }
      );
    }

    const problem = checkNewPassword(newPassword, email);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const hash = await hashPassword(newPassword as string);
    await sql`
      UPDATE users SET password_hash = ${hash}, password_updated_at = CURRENT_TIMESTAMP
      WHERE id::text = ${userId};
    `;
    await revokeOtherUserSessions(userId, await extractRawSessionToken(req));

    return NextResponse.json({ success: true, hasPassword: true });
  } catch (err) {
    return createErrorResponse(500, "Could not save your password. Please try again.", err);
  }
}
