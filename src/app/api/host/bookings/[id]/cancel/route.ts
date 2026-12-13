import { NextResponse } from "next/server";
import { requireAuth, hasPermission, verifyCsrfOrigin } from "@/lib/apiAuth";
import { executeBookingCancellation } from "@/lib/cancellation/service";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { sql } from "@/lib/db";
import { maskDataForRole } from "@/lib/masking";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    // 1. Universal CSRF Defense
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    // 2. Authentication
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await context.params;

    // 3. Authorization & Ownership Check
    const userRole = (user.role || "").toLowerCase();
    const isAdmin = hasPermission(userRole, "bookings:write");

    if (!isAdmin && userRole !== "host") {
      return NextResponse.json(
        { error: "Forbidden: Only hosts or administrators can access this endpoint." },
        { status: 403 }
      );
    }

    if (!isAdmin && sql) {
      const propOwner = await sql`
        SELECT b.id
        FROM bookings b
        JOIN properties p ON b.property_id = p.id
        WHERE (b.id::text = ${id} OR b.booking_ref = ${id})
          AND (p.owner_id = ${user.id} OR p.host_id = ${user.id})
        LIMIT 1;
      `;
      if (propOwner.length === 0) {
        return NextResponse.json(
          { error: "Forbidden: You do not own or manage the property for this booking." },
          { status: 403 }
        );
      }
    }

    // 4. Dual Rate Limiting (by user and by IP)
    const clientIp = extractClientIp(req);

    if (user.id) {
      const userRateCheck = await checkRateLimit({
        key: `host_cancel_booking_user_${user.id}`,
        limit: 10,
        windowSeconds: 900,
      });
      if (!userRateCheck.allowed) {
        return NextResponse.json(
          { error: "Too many host cancellation requests for this user account. Please try again in 15 minutes." },
          { status: 429 }
        );
      }
    }

    const ipRateCheck = await checkRateLimit({
      key: `host_cancel_booking_ip_${clientIp}`,
      limit: 15,
      windowSeconds: 900,
    });
    if (!ipRateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many host cancellation requests from this IP address. Please try again in 15 minutes." },
        { status: 429 }
      );
    }

    // 5. Parse Body
    const body = await req.json().catch(() => ({}));
    const { reason } = body;

    // 6. Execute Host Cancellation (100% guest refund, payout eviction, host flag only)
    const result = await executeBookingCancellation({
      bookingId: id,
      actorUserId: user.id ? String(user.id) : null,
      actorEmail: user.email || null,
      actorRole: user.role || "host",
      isHostCancel: true,
      reason: reason || "Host declined/cancelled the reservation",
      req,
    });

    return NextResponse.json(maskDataForRole(result, user.role));
  } catch (err: any) {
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
      err.message?.includes("completed stay") ||
      err.message?.includes("checked in")
    ) {
      return createErrorResponse(400, err.message, err);
    }
    return createErrorResponse(500, "Failed to execute host cancellation.", err);
  }
}
