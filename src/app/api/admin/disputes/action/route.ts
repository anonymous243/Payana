import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { processAdminRefund } from "@/lib/payments/refunds";
import { createErrorResponse } from "@/lib/errors";

export async function POST(req: Request) {
  try {
    // Requirement J: requirePermission('dispute:refund')
    const auth = await requirePermission(req, "dispute:refund");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json();

    // Requirement 3: Step-up re-authentication required for refunds
    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const { bookingId, disputeId, resolution, refundAmount, reason } = body;

    if (!bookingId || !resolution) {
      return NextResponse.json(
        { error: "bookingId and resolution ('full_refund', 'partial_refund', 'dismiss') are required." },
        { status: 400 }
      );
    }

    let newStatus = "Cancelled";
    let eventType = "DISPUTE_RESOLVED";
    let message = "";

    if (resolution === "full_refund") {
      newStatus = "Cancelled";
      eventType = "DISPUTE_FULL_REFUND";
      message = `100% full refund authorized for booking ${bookingId} under 30-min disruption policy.`;
    } else if (resolution === "partial_refund") {
      newStatus = "Completed";
      eventType = "DISPUTE_PARTIAL_CREDIT";
      message = `Partial compensation credit of ₹${refundAmount || 0} authorized for booking ${bookingId}.`;
    } else if (resolution === "dismiss") {
      newStatus = "Confirmed";
      eventType = "DISPUTE_DISMISSED";
      message = `Dispute dismissed after verification. Escrow hold restored for ${bookingId}.`;
    } else {
      return NextResponse.json(
        { error: `Invalid dispute resolution '${resolution}'.` },
        { status: 400 }
      );
    }

    let dbUpdated = false;
    let refundResult: any = null;

    if (sql) {
      try {
        // Requirement H: Call processAdminRefund (status PENDING row inserted before Razorpay, capped at balance)
        if (resolution === "full_refund" || resolution === "partial_refund") {
          const bookingRows = await sql`
            SELECT id, booking_ref, total_paid, total_amount
            FROM bookings
            WHERE booking_ref = ${bookingId} OR id::text = ${bookingId}
            LIMIT 1;
          `;

          if (bookingRows.length > 0) {
            const booking = bookingRows[0];
            const amount =
              resolution === "partial_refund"
                ? Number(refundAmount)
                : Number(booking.total_paid || booking.total_amount);

            refundResult = await processAdminRefund({
              bookingId: booking.id,
              amountInINR: amount,
              reason: reason || message,
              actor: user.email || "admin@payana.in",
            });
          }
        }

        const updated = await sql`
          UPDATE bookings
          SET 
            status = ${newStatus},
            special_requests = COALESCE(special_requests, '') || E'\n[Dispute Resolution]: ' || ${message}
          WHERE booking_ref = ${bookingId} OR id::text = ${bookingId}
          RETURNING id, booking_ref, total_paid;
        `;

        if (updated.length > 0) {
          dbUpdated = true;
          const realBookingId = updated[0].id;

          // If fully refunded, release inventory allocations so dates become bookable again
          if (resolution === "full_refund") {
            try {
              await sql`
                DELETE FROM inventory_allocations
                WHERE booking_id = ${realBookingId};
              `;
            } catch (allocErr) {
              console.warn("Failed to delete allocations:", allocErr);
            }
          }
        }
      } catch (dbErr) {
        console.warn("Dispute DB update fallback:", dbErr);
      }
    }

    // Requirement 8: Audit log write
    await logAuditEvent({
      category: "dispute",
      eventType,
      actor: user.email || "admin@payana.in",
      referenceId: bookingId,
      description: message,
      req,
      metadata: {
        disputeId,
        resolution,
        refundAmount: refundAmount || null,
        refundResultId: refundResult?.id || null,
        reason,
      },
    });

    return NextResponse.json({
      success: true,
      message,
      bookingId,
      resolution,
      newStatus,
      refundAmount: refundAmount || null,
      refundTransactionId: refundResult?.id || null,
      dbPersisted: dbUpdated,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to execute dispute action.", err);
  }
}

