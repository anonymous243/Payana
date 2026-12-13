import { NextResponse } from "next/server";
import { requireAuth, verifyCsrfOrigin } from "@/lib/apiAuth";
import { executeBookingCancellation } from "@/lib/cancellation/service";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { maskDataForRole } from "@/lib/masking";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    // 1. CSRF Protection
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    // 2. Authentication
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await context.params;

    // 3. Dual Rate Limiting (by user and by IP)
    const clientIp = extractClientIp(req);

    if (user.id) {
      const userRateCheck = await checkRateLimit({
        key: `cancel_booking_user_${user.id}`,
        limit: 5,
        windowSeconds: 900,
      });
      if (!userRateCheck.allowed) {
        return NextResponse.json(
          { error: "Too many cancellation requests for this user account. Please try again in 15 minutes." },
          { status: 429 }
        );
      }
    }

    const ipRateCheck = await checkRateLimit({
      key: `cancel_booking_ip_${clientIp}`,
      limit: 10,
      windowSeconds: 900,
    });
    if (!ipRateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many cancellation requests from this IP address. Please try again in 15 minutes." },
        { status: 429 }
      );
    }

    // 4. Parse Body
    const body = await req.json().catch(() => ({}));
    const {
      reason,
      expected_refund_paise,
      expected_cutoff_hours,
      is_host_cancel = false,
    } = body;

    // 5. Execute Transactional Cancellation
    const result = await executeBookingCancellation({
      bookingId: id,
      actorUserId: user.id ? String(user.id) : null,
      actorEmail: user.email || null,
      actorRole: user.role || "guest",
      isHostCancel: Boolean(is_host_cancel),
      reason,
      expectedRefundPaise:
        expected_refund_paise !== undefined ? Number(expected_refund_paise) : undefined,
      expectedCutoffHours:
        expected_cutoff_hours !== undefined ? Number(expected_cutoff_hours) : undefined,
      req,
    });

    return NextResponse.json(maskDataForRole(result, user.role));
  } catch (err: any) {
    if (err.code === "BOUNDARY_CONFLICT") {
      return NextResponse.json(
        {
          error: "Cancellation cutoff tier boundary shifted while reviewing. Please review updated refund details.",
          conflict: true,
          recomputed: err.recomputed,
        },
        { status: 409 }
      );
    }
    if (err.message?.includes("Forbidden")) {
      return createErrorResponse(403, "Forbidden: You are not authorized to cancel this booking.", err);
    }
    if (err.message?.includes("not found")) {
      return createErrorResponse(404, "Booking not found.", err);
    }
    if (
      err.message?.includes("already cancelled") ||
      err.message?.includes("payment review") ||
      err.message?.includes("dispute") ||
      err.message?.includes("completed stay")
    ) {
      return createErrorResponse(400, "Cannot cancel this reservation in its current state.", err);
    }
    return createErrorResponse(500, "Failed to execute cancellation.", err);
  }
}
