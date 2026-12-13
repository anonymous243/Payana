import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

const FROZEN_STATUS = "Escrow Frozen / Dispute Raised";
const FREEZABLE_STATUSES = ["Confirmed", "confirmed", "Checked-in", "CheckedIn", "Completed"];

/**
 * POST /api/admin/escrow/action  { bookingId, action: 'freeze_escrow' | 'unfreeze_escrow', reason }
 *
 * Freezing a booking stops its host payout from being batched (batches require a Completed
 * booking). Unfreezing returns it to Confirmed; the complete-bookings cron completes it again
 * after check-out. Payouts are no longer released here: use the payout queue
 * (batch -> approval by a second admin -> UTR).
 */
export async function POST(req: Request) {
  try {
    const auth = await requirePermission(req, "finance:write");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json().catch(() => ({}));
    const { bookingId, action, reason, note } = body || {};

    if (action === "release_payout") {
      return NextResponse.json(
        {
          error:
            "Payouts are released from Finance > Payout queue (batch, approval by a second admin, then UTR). This action was removed.",
        },
        { status: 410 }
      );
    }

    if (!bookingId || (action !== "freeze_escrow" && action !== "unfreeze_escrow")) {
      return NextResponse.json(
        { error: "bookingId and action ('freeze_escrow' or 'unfreeze_escrow') are required." },
        { status: 400 }
      );
    }

    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const isFreeze = action === "freeze_escrow";
    const newStatus = isFreeze ? FROZEN_STATUS : "Confirmed";
    const allowedFrom = isFreeze ? FREEZABLE_STATUSES : [FROZEN_STATUS];
    const eventType = isFreeze ? "ESCROW_FROZEN_DISPUTE" : "ESCROW_UNFROZEN";
    const adminNote = (note || reason || "").toString().slice(0, 500) || null;

    const updated = await sql`
      WITH prev AS (
        SELECT id, status FROM bookings
        WHERE (booking_ref = ${bookingId} OR id::text = ${bookingId})
        FOR UPDATE
      )
      UPDATE bookings b
      SET
        status = ${newStatus},
        updated_at = CURRENT_TIMESTAMP,
        special_requests = CASE
          WHEN ${adminNote}::text IS NOT NULL THEN COALESCE(b.special_requests, '') || E'\n[Admin Escrow Note]: ' || ${adminNote}::text
          ELSE b.special_requests
        END
      FROM prev
      WHERE b.id = prev.id
        AND prev.status = ANY(${allowedFrom}::text[])
        AND COALESCE(b.cancellation_status, '') <> 'CANCELLED'
      RETURNING b.id, b.booking_ref, prev.status AS old_status;
    `;

    if (!updated || updated.length === 0) {
      return NextResponse.json(
        {
          error: isFreeze
            ? "Only Confirmed, Checked-in or Completed bookings that are not cancelled can be frozen."
            : "Only frozen bookings can be unfrozen.",
        },
        { status: 409 }
      );
    }

    const row = updated[0];
    await sql`
      INSERT INTO booking_events (booking_id, event_type, old_status, new_status, reason, metadata)
      VALUES (
        ${row.id}, ${eventType}, ${row.old_status}, ${newStatus},
        ${adminNote || "Admin escrow action"},
        ${JSON.stringify({ admin: user.email || String(user.id), timestamp: new Date().toISOString() })}
      );
    `;

    const message = isFreeze
      ? `Escrow frozen for reservation ${row.booking_ref}. Its host payout cannot be batched while frozen.`
      : `Escrow unfrozen for reservation ${row.booking_ref}; booking returned to Confirmed.`;

    await logAuditEvent({
      category: "financial",
      eventType,
      actor: user.email || String(user.id),
      referenceId: String(row.id),
      description: message,
      req,
      metadata: {
        action,
        bookingId: row.id,
        before: { status: row.old_status },
        after: { status: newStatus },
        reason: adminNote,
      },
    });

    return NextResponse.json({
      success: true,
      message,
      bookingId: row.booking_ref,
      action,
      newStatus,
      dbPersisted: true,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to execute escrow action.", err);
  }
}
