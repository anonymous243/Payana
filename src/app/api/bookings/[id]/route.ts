import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requireAuth, hasPermission } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { maskDataForRole } from "@/lib/masking";
import { cancelBooking, BookingValidationError } from "@/lib/bookings/service";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await context.params;

    if (!sql) {
      return NextResponse.json({ error: "Database not configured" }, { status: 500 });
    }

    const rows = await sql`
      SELECT * FROM bookings
      WHERE id::text = ${id} OR booking_ref = ${id}
      LIMIT 1;
    `;

    if (rows.length === 0) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    const booking = rows[0];

    // Requirement D & 9: IDOR defense - confirm booking belongs to session user (staff with bookings:read excepted)
    const userRole = String(user.role).toLowerCase();
    const isAdmin = hasPermission(userRole, "bookings:read");
    if (!isAdmin) {
      const isOwner =
        (booking.guest_id && String(booking.guest_id) === String(user.id)) ||
        (booking.guest_email && user.email && booking.guest_email.toLowerCase() === user.email.toLowerCase()) ||
        (booking.guest_phone && user.phone && booking.guest_phone === user.phone);

      let isHostOwner = false;
      if (userRole === "host" && booking.property_id && sql) {
        try {
          const propRows = await sql`
            SELECT id FROM properties 
            WHERE id = ${booking.property_id} AND (owner_id = ${user.id} OR host_id = ${user.id})
            LIMIT 1;
          `;
          isHostOwner = propRows.length > 0;
        } catch {}
      }

      if (!isOwner && !isHostOwner) {
        return NextResponse.json(
          { error: "Forbidden: You are not authorized to view this booking." },
          { status: 403 }
        );
      }
    }

    return NextResponse.json({ success: true, booking: maskDataForRole(booking, user.role) });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to retrieve booking.", err);
  }
}

/**
 * PATCH /api/bookings/[id] — the booking's guest may drop their own UNPAID hold
 * ({ action: "cancel" } or { status: "Cancelled" }). Every other status change is refused:
 * payment confirmation, check-in, completion, disputes and paid cancellations each have a
 * dedicated, verified route. Staff use the admin routes (step-up + audit), not this one.
 */
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const wantsCancel = body?.action === "cancel" || body?.status === "Cancelled";

    if (!wantsCancel) {
      return NextResponse.json(
        { error: "This status change is not allowed here. Use the dedicated booking flow." },
        { status: 403 }
      );
    }
    if (!sql) {
      return NextResponse.json({ error: "Database not configured" }, { status: 503 });
    }

    const rows = await sql`
      SELECT id, booking_ref, status, guest_id, guest_email
      FROM bookings
      WHERE id::text = ${id} OR booking_ref = ${id}
      LIMIT 1;
    `;
    const booking = rows[0];
    const isOwner =
      !!booking &&
      ((booking.guest_id && String(booking.guest_id) === String(user.id)) ||
        (!!user.email && !!booking.guest_email && booking.guest_email.toLowerCase() === user.email.toLowerCase()));

    if (!booking || !isOwner) {
      return NextResponse.json(
        { error: "Forbidden: You are not authorized to modify this booking." },
        { status: 403 }
      );
    }

    try {
      await cancelBooking(String(booking.id), String(user.id), "Cancelled by guest before payment", {
        unpaidOnly: true,
      });
    } catch (err) {
      if (err instanceof BookingValidationError) {
        return NextResponse.json(
          {
            error: "Paid reservations must be cancelled through the cancellation flow.",
            action_required: "USE_CANCELLATION_API",
            cancel_url: `/api/bookings/${booking.id}/cancel`,
          },
          { status: 409 }
        );
      }
      throw err;
    }

    await logAuditEvent({
      category: "property",
      eventType: "BOOKING_STATUS_CHANGE",
      actor: user.email || String(user.id),
      referenceId: String(booking.booking_ref || booking.id),
      description: `Unpaid booking ${booking.booking_ref} cancelled by guest.`,
      req,
      metadata: { oldStatus: booking.status, newStatus: "Cancelled" },
    }).catch(() => {});

    return NextResponse.json({ success: true, message: `Booking ${booking.booking_ref} cancelled.` });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update booking.", err);
  }
}
