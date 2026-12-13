import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { extractRawSessionToken, revokeOtherUserSessions } from "@/lib/auth";
import { requireAdmin, verifyAdminMfaEnrolled, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { checkRateLimit } from "@/lib/rateLimit";
import { createErrorResponse } from "@/lib/errors";
import { checkNewPassword, hashPassword } from "@/lib/password";

export const dynamic = "force-dynamic";

/** GET: does the signed-in admin have a password set? */
export async function GET(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;
    if (!sql) return NextResponse.json({ hasPassword: false });
    const rows = await sql`
      SELECT password_hash IS NOT NULL AS has, password_updated_at
      FROM users WHERE id::text = ${String(auth.user.id)} LIMIT 1;
    `;
    return NextResponse.json({ hasPassword: Boolean(rows[0]?.has), updatedAt: rows[0]?.password_updated_at || null });
  } catch (err) {
    return createErrorResponse(500, "Could not load password settings.", err);
  }
}

/**
 * POST: set or change the signed-in admin's own password.
 * Needs an enrolled authenticator and a fresh authenticator code (step-up, 5 minutes),
 * so a stolen session alone cannot plant a password. Audited; other sessions are signed out.
 */
export async function POST(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;
    const mfaError = verifyAdminMfaEnrolled(req, user);
    if (mfaError) return mfaError;
    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;
    if (!sql) return NextResponse.json({ error: "Password settings are temporarily unavailable." }, { status: 503 });

    const userId = String(user.id);
    const limit = await checkRateLimit({ key: `admin_pw_change_${userId}`, limit: 5, windowSeconds: 900 });
    if (!limit.allowed) {
      return NextResponse.json({ error: "Too many attempts. Please try again in 15 minutes." }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const problem = checkNewPassword(body?.newPassword, user.email);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    // Admin passwords: a bit longer.
    if (String(body.newPassword).length < 12) {
      return NextResponse.json({ error: "Admin passwords need at least 12 characters." }, { status: 400 });
    }

    const hash = await hashPassword(body.newPassword);
    const updated = await sql`
      UPDATE users SET password_hash = ${hash}, password_updated_at = CURRENT_TIMESTAMP
      WHERE id::text = ${userId}
      RETURNING id;
    `;
    if (updated.length === 0) return NextResponse.json({ error: "Account not found." }, { status: 404 });

    await revokeOtherUserSessions(userId, await extractRawSessionToken(req));
    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_PASSWORD_CHANGED",
      actor: String(user.email || userId),
      referenceId: userId,
      description: `Admin set or changed their own sign-in password; other sessions revoked.`,
      req,
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({ success: true, hasPassword: true });
  } catch (err) {
    return createErrorResponse(500, "Could not save the password. Please try again.", err);
  }
}
