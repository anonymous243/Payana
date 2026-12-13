import { NextResponse } from "next/server";
import { requireAuth, requirePermission, verifyCsrfOrigin, verifyStepUpAuth } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp, logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { markGuestCheckedIn, reportNoShow } from "@/lib/bookings/checkIn";

/**
 * POST /api/host/bookings/:id/check-in
 * Body: { action: "check_in" } or { action: "no_show", note?: string }
 *
 * Host: only for a booking on a property they own. Admin: bookings:write + step-up TOTP,
 * audited. The host payout becomes eligible 24h after check-in; a no-show goes to the
 * cancellation review queue (never an automatic cancellation or refund).
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    let user = auth.user;
    const role = String(user.role || "").toLowerCase();

    let isAdmin = false;
    if (role !== "host") {
      const adminAuth = await requirePermission(req, "bookings:write");
      if (adminAuth.errorResponse) return adminAuth.errorResponse;
      user = adminAuth.user;
      const stepUpError = await verifyStepUpAuth(req, user);
      if (stepUpError) return stepUpError;
      isAdmin = true;
    }

    const clientIp = extractClientIp(req);
    const limit = await checkRateLimit({ key: `host_check_in_${user.id}_${clientIp}`, limit: 30, windowSeconds: 900 });
    if (!limit.allowed) {
      return NextResponse.json({ error: "Too many requests. Please try again in a few minutes." }, { status: 429 });
    }

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    const actor = { id: String(user.id), isAdmin };

    if (action === "check_in") {
      const result = await markGuestCheckedIn(id, actor);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      if (isAdmin) {
        await logAuditEvent({
          category: "financial",
          eventType: "ADMIN_GUEST_CHECKED_IN",
          actor: user.email || String(user.id),
          referenceId: result.bookingRef,
          description: `Admin confirmed guest arrival for ${result.bookingRef}`,
          req,
          metadata: { before: { status: "Confirmed" }, after: { status: "Checked-in", checked_in_at: result.checkedInAt } },
        });
      }
      return NextResponse.json({ success: true, ...result });
    }

    if (action === "no_show") {
      const result = await reportNoShow(id, actor, typeof body?.note === "string" ? body.note : undefined);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      await logAuditEvent({
        category: "dispute",
        eventType: isAdmin ? "ADMIN_NO_SHOW_REPORTED" : "HOST_NO_SHOW_REPORTED",
        actor: user.email || String(user.id),
        referenceId: result.bookingRef,
        description: `No-show reported for ${result.bookingRef}; sent to cancellation review`,
        req,
        metadata: { before: { cancellation_status: null }, after: { cancellation_status: "CANCELLATION_REVIEW" } },
      });
      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ error: "Unknown action. Use check_in or no_show." }, { status: 400 });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update check-in.", err);
  }
}
