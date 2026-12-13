import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { withTransaction, pool } from "@/lib/db";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

/**
 * Declines a cancellation request that is waiting in the admin review queue.
 * The booking stays as it is (no refund, inventory still held) and leaves the queue.
 * To accept a request instead, use POST /api/admin/bookings/[id]/cancel-override, which
 * creates the refund record before releasing inventory.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission(req, "bookings:write");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const stepUpErr = await verifyStepUpAuth(req, user);
    if (stepUpErr) return stepUpErr;

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (body?.action !== "decline") {
      return NextResponse.json({ error: "action must be 'decline'." }, { status: 400 });
    }
    if (!reason) {
      return NextResponse.json({ error: "A reason is required to decline a cancellation request." }, { status: 400 });
    }
    if (!pool) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const result = await withTransaction(async (client) => {
      const rows = await client.query(
        `SELECT id, booking_ref, property_id, status, cancellation_status, cancellation_reason
         FROM bookings WHERE id::text = $1 OR booking_ref = $1 FOR UPDATE;`,
        [id]
      );
      if (rows.rows.length === 0) return { notFound: true as const };
      const booking = rows.rows[0];
      if (String(booking.cancellation_status || "").toUpperCase() !== "CANCELLATION_REVIEW") {
        return { notInReview: true as const, booking };
      }

      await client.query(
        `UPDATE bookings
         SET cancellation_status = 'REVIEW_DECLINED', cancelled_at = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1;`,
        [booking.id]
      );
      await client.query(
        `INSERT INTO booking_events (booking_id, property_id, event_type, old_status, new_status, reason, metadata)
         VALUES ($1, $2, 'CANCELLATION_REVIEW_DECLINED', $3, $3, $4, $5);`,
        [
          booking.id,
          booking.property_id,
          booking.status,
          reason.slice(0, 500),
          JSON.stringify({ previous_reason: booking.cancellation_reason, admin_id: user.id }),
        ]
      );
      return { booking };
    });

    if ("notFound" in result) {
      return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    }
    if ("notInReview" in result) {
      return NextResponse.json({ error: "This booking is not waiting for cancellation review." }, { status: 409 });
    }

    await logAuditEvent({
      category: "financial",
      eventType: "CANCELLATION_REVIEW_DECLINED",
      actor: user.email || String(user.id),
      referenceId: result.booking.id,
      description: `Cancellation request for booking ${result.booking.booking_ref} declined by admin. Reason: ${reason.slice(0, 200)}`,
      req,
      metadata: {
        booking_id: result.booking.id,
        before: { cancellation_status: "CANCELLATION_REVIEW", cancellation_reason: result.booking.cancellation_reason },
        after: { cancellation_status: "REVIEW_DECLINED" },
      },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({
      success: true,
      booking_ref: result.booking.booking_ref,
      cancellation_status: "REVIEW_DECLINED",
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update cancellation review.", err);
  }
}
