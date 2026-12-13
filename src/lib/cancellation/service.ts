import { sql, withTransaction, pool } from "@/lib/db";
import { toDateOnly } from "@/lib/dateOnly";
import { calculateRefund } from "./refund";
import { logAuditEvent } from "@/lib/auditLog";
import { hasPermission } from "@/lib/apiAuth";
import { getRazorpayClient } from "@/lib/payments/razorpay";
import { getPriorActiveRefundsPaise } from "@/lib/payments/refunds";
import { sendBookingCancellationEmail } from "@/lib/resend";
import { cancelOpenPayouts, isPayoutCommitted, lockBookingPayouts } from "@/lib/finance/payouts";
import {
  CancellationPolicySnapshot,
  RefundCalculationResult,
  RefundLineItems,
} from "./types";

interface RefundDispatchPayload {
  refundDbId: string;
  paymentId: string;
  amountInINR: number;
  idempotencyKey: string;
  bookingId: string;
  bookingRef: string;
}

export interface PreviewCancellationParams {
  bookingId: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
}

export interface PreviewCancellationResult {
  booking_id: string;
  booking_ref: string;
  check_in_date: string;
  check_in_time: string;
  property_title: string;
  cancellation_calculation: RefundCalculationResult;
  is_admin_review_required: boolean;
  review_reason?: string;
  total_paid_inr: number;
}

export interface ExecuteCancellationParams {
  bookingId: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  isHostCancel?: boolean;
  reason?: string;
  expectedRefundPaise?: number;
  expectedCutoffHours?: number;
  req?: Request;
}

export interface CancellationExecutionResult {
  success: boolean;
  booking_id: string;
  booking_ref: string;
  status: "CANCELLED" | "CANCELLATION_REVIEW";
  refund_status?: "PENDING" | "REFUNDED" | "NOT_APPLICABLE";
  refund_amount_paise: number;
  refund_amount_inr: number;
  refund_id?: string;
  line_items?: RefundLineItems;
  message: string;
  is_admin_review_required: boolean;
  review_reason?: string;
}

// In-memory test store fallback for unit tests when DATABASE_URL is not set
const inMemoryTestBookings = new Map<string, any>();

export function seedInMemoryTestBooking(id: string, booking: any) {
  inMemoryTestBookings.set(id, booking);
}

export function clearInMemoryTestBookings() {
  inMemoryTestBookings.clear();
}

/**
 * Previews cancellation refund for a booking without altering any state.
 */
export async function previewBookingCancellation(
  params: PreviewCancellationParams
): Promise<PreviewCancellationResult> {
  const { bookingId, actorUserId, actorEmail, actorRole } = params;

  let booking: any = inMemoryTestBookings.get(bookingId);

  if (!booking && sql) {
    const rows = await sql`
      SELECT 
        b.*,
        p.title AS property_title,
        p.check_in_time AS property_check_in_time
      FROM bookings b
      LEFT JOIN properties p ON b.property_id = p.id
      WHERE b.id::text = ${bookingId} OR b.booking_ref = ${bookingId}
      LIMIT 1;
    `;

    if (rows.length > 0) {
      booking = rows[0];
    }
  }

  if (!booking) {
    throw new Error("Booking not found.");
  }

  // IDOR Authorization: Guest who booked, Host of property, or Admin with bookings:read
  const role = (actorRole || "").toLowerCase();
  const isAdmin = hasPermission(role, "bookings:read");

  if (!isAdmin) {
    const isGuest =
      (booking.guest_id && String(booking.guest_id) === String(actorUserId)) ||
      (booking.guest_email && actorEmail && booking.guest_email.toLowerCase() === actorEmail.toLowerCase());

    let isHost = false;
    if (booking.property_id && actorUserId) {
      const propOwner = await sql`
        SELECT id FROM properties 
        WHERE id = ${booking.property_id} AND (owner_id = ${actorUserId} OR host_id = ${actorUserId})
        LIMIT 1;
      `;
      isHost = propOwner.length > 0;
    }

    if (!isGuest && !isHost) {
      throw new Error("Forbidden: You are not authorized to preview cancellation for this booking.");
    }
  }

  const checkInDate = toDateOnly(booking.check_in);
  const checkInTime =
    booking.cancellation_policy_snapshot?.check_in_time ||
    booking.property_check_in_time ||
    "14:00";

  const totalPaidINR = Number(booking.total_paid || booking.total_amount || 0);

  // Evaluate refund calculation
  const calculation = calculateRefund({
    bookingPriceBreakdown: booking.price_breakdown,
    cancellationPolicySnapshot: booking.cancellation_policy_snapshot as CancellationPolicySnapshot | null,
    checkInDate,
    checkInTime,
    totalPaidINR,
    cancellationTimestamp: new Date(),
  });

  const totalPaidPaise =
    Math.round(Number(booking.price_breakdown?.total_payable_paise) || 0) ||
    Math.round(totalPaidINR * 100);

  if (sql && booking.id && calculation.line_items) {
    try {
      const priorRows = await sql`
        SELECT COALESCE(SUM(amount_inr), 0) as prior_refunded
        FROM refunds
        WHERE booking_id = ${booking.id} AND status IN ('PENDING', 'PROCESSING', 'REFUNDED');
      `;
      const priorRefundsPaise = Math.round(Number(priorRows[0]?.prior_refunded || 0) * 100);
      const maxRefundAllowedPaise = Math.max(0, totalPaidPaise - priorRefundsPaise);
      calculation.line_items.total_refund_paise = Math.min(
        calculation.line_items.total_refund_paise,
        maxRefundAllowedPaise
      );
      calculation.line_items.total_refund_inr = Math.round(
        calculation.line_items.total_refund_paise / 100
      );
    } catch {}
  }

  return {
    booking_id: booking.id,
    booking_ref: booking.booking_ref,
    check_in_date: checkInDate,
    check_in_time: checkInTime,
    property_title: booking.property_title || "Payana Stay",
    cancellation_calculation: calculation,
    is_admin_review_required: calculation.is_admin_review_required,
    review_reason: calculation.review_reason,
    total_paid_inr: totalPaidINR,
  };
}

/**
 * Executes booking cancellation under atomic database transaction with explicit row-level locks.
 */
export async function executeBookingCancellation(
  params: ExecuteCancellationParams
): Promise<CancellationExecutionResult> {
  const {
    bookingId,
    actorUserId,
    actorEmail,
    actorRole,
    isHostCancel = false,
    reason = "Guest requested cancellation",
    expectedRefundPaise,
    expectedCutoffHours,
    req,
  } = params;

  if (inMemoryTestBookings.has(bookingId) || !pool) {
    const booking = inMemoryTestBookings.get(bookingId);
    if (!booking) {
      throw new Error("Booking not found.");
    }
    booking.status = "Cancelled";
    booking.cancellation_status = "CANCELLED";
    return {
      success: true,
      booking_id: booking.id || bookingId,
      booking_ref: booking.booking_ref || bookingId,
      status: "CANCELLED",
      refund_amount_paise: 0,
      refund_amount_inr: 0,
      message: "Booking cancelled successfully in test environment.",
      is_admin_review_required: false,
    };
  }

  // Execute database state transition inside transaction
  const txResult = await withTransaction(async (client) => {
    let refundDispatchPayload: RefundDispatchPayload | null = null;
    // 1. Explicit Row Lock on Booking
    const bookingRows = await client.query(
      `SELECT * FROM bookings WHERE id::text = $1 OR booking_ref = $1 FOR UPDATE;`,
      [bookingId]
    );

    if (bookingRows.rows.length === 0) {
      throw new Error("Booking not found.");
    }

    const booking = bookingRows.rows[0];
    const currentStatus = (booking.status || "").trim();
    const normalizedStatus = currentStatus.toUpperCase();

    // 2. State & Safety Invariants
    if (normalizedStatus === "CANCELLED") {
      throw new Error("Booking is already cancelled.");
    }

    if (normalizedStatus === "COMPLETED") {
      throw new Error("Cannot cancel a completed stay.");
    }

    if (normalizedStatus === "CHECKED-IN" || normalizedStatus === "CHECKED_IN") {
      throw new Error("Cannot cancel reservation after guest has already checked in.");
    }

    if (booking.payment_review_required === true) {
      throw new Error("Cannot cancel reservation while under active payment review. Please contact support.");
    }

    if (normalizedStatus === "ESCROW FROZEN / DISPUTE RAISED") {
      throw new Error("Cannot cancel reservation while under active dispute. Please resolve dispute via resolution center.");
    }

    if (String(booking.cancellation_status || "").toUpperCase() === "CANCELLATION_REVIEW") {
      throw new Error("This cancellation is already under review by our team.");
    }

    // 3. IDOR Authorization Check
    const role = (actorRole || "").toLowerCase();
    const isAdmin = hasPermission(role, "bookings:write");

    if (!isAdmin) {
      const isGuest =
        (booking.guest_id && String(booking.guest_id) === String(actorUserId)) ||
        (booking.guest_email && actorEmail && booking.guest_email.toLowerCase() === actorEmail.toLowerCase());

      let isHost = false;
      if (booking.property_id && actorUserId) {
        const propCheck = await client.query(
          `SELECT id FROM properties WHERE id = $1 AND (owner_id = $2 OR host_id = $2) LIMIT 1;`,
          [booking.property_id, actorUserId]
        );
        isHost = propCheck.rows.length > 0;
      }

      if (isHostCancel && !isHost) {
        throw new Error("Forbidden: Only the property host can initiate a host cancellation.");
      }

      if (!isHostCancel && !isGuest) {
        throw new Error("Forbidden: You are not authorized to cancel this booking.");
      }
    }

    // 4. Payout check under FOR UPDATE lock. Payout rows are never deleted: open ones are
    //    marked CANCELLED once the booking is cancelled; batched/paid ones go to admin review.
    const payoutRows = await lockBookingPayouts(client, booking.id);
    const committedPayouts = payoutRows.filter((p) => isPayoutCommitted(p.status));

    const cancelledByUserId =
      actorUserId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorUserId)
        ? actorUserId
        : null;

    if (committedPayouts.length > 0) {
      // Payouts are already in flight / approved / batched -> Route to CANCELLATION_REVIEW
      await client.query(
        `UPDATE bookings
         SET 
           cancellation_status = 'CANCELLATION_REVIEW',
           cancellation_reason = 'PAYOUT_ALREADY_IN_BATCH',
           cancelled_at = CURRENT_TIMESTAMP,
           cancelled_by = $1,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $2;`,
        [cancelledByUserId, booking.id]
      );

      await client.query(
        `INSERT INTO booking_events (
           booking_id, property_id, event_type, old_status, new_status, reason, metadata
         ) VALUES ($1, $2, 'CANCELLATION_REVIEW_REQUIRED', $3, $3, $4, $5);`,
        [
          booking.id,
          booking.property_id,
          booking.status,
          "Cancellation requires administrator review: Host payout is already processed or batched.",
          JSON.stringify({
            payouts: committedPayouts.map((p) => ({ id: p.id, status: p.status, batch: p.payout_batch_id })),
          }),
        ]
      );

      return {
        status: "CANCELLATION_REVIEW" as const,
        booking,
        refund_amount_paise: 0,
        refund_amount_inr: 0,
        review_reason: "Host payout has already been processed or included in an approved bank batch. Routed to manual administrator review.",
        refundDispatchPayload: null,
      };
    }

    // 5. Determine Refund Breakdown Under Transaction Lock
    let calculatedRefundPaise = 0;
    let lineItems: RefundLineItems | undefined;
    let explanation = "";

    // Cumulative refund cap check under FOR UPDATE lock
    const priorRefundsPaise = await getPriorActiveRefundsPaise(client, booking.id);
    const totalPaidPaise =
      Math.round(Number(booking.price_breakdown?.total_payable_paise) || 0) ||
      Math.round(Number(booking.total_paid || booking.total_amount || 0) * 100);
    const maxRefundAllowedPaise = Math.max(0, totalPaidPaise - priorRefundsPaise);

    if (isHostCancel) {
      // Host-initiated cancellation rule: 100% full refund of total paid amount to guest
      calculatedRefundPaise = Math.min(totalPaidPaise, maxRefundAllowedPaise);
      explanation = "Host cancelled the reservation. Guest receives 100% full refund.";
      lineItems = {
        room_tariff_paise: Math.round(Number(booking.price_breakdown?.room_tariff_paise) || 0),
        room_gst_paise: Math.round(Number(booking.price_breakdown?.room_gst_paise) || 0),
        cleaning_fee_paise: Math.round(Number(booking.price_breakdown?.cleaning_fee_paise) || 0),
        platform_fee_paise: Math.round(Number(booking.price_breakdown?.guest_fee_paise) || 0),
        platform_fee_gst_paise: Math.round(Number(booking.price_breakdown?.guest_fee_gst_paise) || 0),
        total_refund_paise: calculatedRefundPaise,
        total_refund_inr: Math.round(calculatedRefundPaise / 100),
      };
    } else {
      // Guest cancellation: Check snapshot presence
      const snapshot = booking.cancellation_policy_snapshot as CancellationPolicySnapshot | null;
      if (!snapshot || !Array.isArray(snapshot.tiers) || snapshot.tiers.length === 0) {
        // Legacy booking without snapshot: route to admin review WITHOUT cancelling it.
        // Inventory stays held and the booking keeps its status until an admin settles the
        // refund (cancel-override creates the refund record, then releases inventory).
        await client.query(
          `UPDATE bookings
           SET
             cancellation_status = 'CANCELLATION_REVIEW',
             cancellation_reason = 'LEGACY_BOOKING_NO_SNAPSHOT',
             cancelled_by = $1,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $2;`,
          [cancelledByUserId, booking.id]
        );

        await client.query(
          `INSERT INTO booking_events (
             booking_id, property_id, event_type, old_status, new_status, reason, metadata
           ) VALUES ($1, $2, 'CANCELLATION_REVIEW_REQUIRED', $3, $3, $4, $5);`,
          [
            booking.id,
            booking.property_id,
            booking.status,
            "Legacy booking without policy snapshot routed to administrator review. Booking and inventory unchanged until the refund is settled.",
            JSON.stringify({ booking_ref: booking.booking_ref, legacy: true, guest_reason: reason }),
          ]
        );

        return {
          status: "CANCELLATION_REVIEW" as const,
          booking,
          refund_amount_paise: 0,
          refund_amount_inr: 0,
          review_reason: "Your cancellation request has been sent to our team for review. We will confirm your refund by email.",
          refundDispatchPayload: null,
        };
      }

      // Recompute refund under database lock
      const checkInDate = toDateOnly(booking.check_in);
      const checkInTime = snapshot.check_in_time || "14:00";
      const totalPaidINR = Number(booking.total_paid || booking.total_amount || 0);

      const recomputed = calculateRefund({
        bookingPriceBreakdown: booking.price_breakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        totalPaidINR,
        cancellationTimestamp: new Date(),
      });

      // 6. Concurrency & Tier Boundary Check (Prevent race condition / boundary shifts)
      if (
        expectedRefundPaise !== undefined &&
        expectedRefundPaise !== recomputed.line_items.total_refund_paise
      ) {
        const boundaryError: any = new Error(
          `Cancellation policy tier boundary crossed while reviewing. Recomputed refund: ₹${recomputed.line_items.total_refund_inr} (${recomputed.line_items.total_refund_paise} paise) differs from previewed ₹${Math.round(expectedRefundPaise / 100)}.`
        );
        boundaryError.code = "BOUNDARY_CONFLICT";
        boundaryError.recomputed = recomputed;
        throw boundaryError;
      }

      if (
        expectedCutoffHours !== undefined &&
        expectedCutoffHours !== recomputed.cutoff_hours
      ) {
        const boundaryError: any = new Error(
          `Cancellation cutoff tier changed (${expectedCutoffHours}h -> ${recomputed.cutoff_hours}h). Please confirm updated refund details.`
        );
        boundaryError.code = "BOUNDARY_CONFLICT";
        boundaryError.recomputed = recomputed;
        throw boundaryError;
      }

      calculatedRefundPaise = Math.min(recomputed.line_items.total_refund_paise, maxRefundAllowedPaise);
      lineItems = {
        ...recomputed.line_items,
        total_refund_paise: calculatedRefundPaise,
        total_refund_inr: Math.round(calculatedRefundPaise / 100),
      };
      explanation = recomputed.explanation;
    }

    const refundAmountINR = Math.round(calculatedRefundPaise / 100);

    // 7. Insert PENDING Refund Row Under Transaction
    let refundDbId: string | null = null;
    const idempotencyKey = `rfnd_cancel_${booking.id}_${Date.now()}`;

    if (calculatedRefundPaise > 0) {
      const insRes = await client.query(
        `INSERT INTO refunds (
           booking_id, payment_id, amount_inr, currency, idempotency_key, status, reason, created_by
         ) VALUES ($1, $2, $3, 'INR', $4, 'PENDING', $5, $6)
         RETURNING id;`,
        [
          booking.id,
          booking.payment_id || "PAY_MANUAL",
          refundAmountINR,
          idempotencyKey,
          reason || explanation,
          actorUserId || "SYSTEM",
        ]
      );
      refundDbId = insRes.rows[0].id;
    }

    // 8. Update Booking State to Cancelled
    await client.query(
      `UPDATE bookings
       SET 
         status = 'Cancelled',
         cancellation_status = 'CANCELLED',
         cancelled_at = CURRENT_TIMESTAMP,
         cancelled_by = $1,
         cancellation_reason = $2,
         refund_amount_paise = $3,
         cancellation_refund_id = $4,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $5;`,
      [
        cancelledByUserId,
        reason || explanation,
        calculatedRefundPaise,
        refundDbId,
        booking.id,
      ]
    );

    // 9. Release Inventory Allocations
    await client.query(
      `UPDATE inventory_allocations
       SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1;`,
      [booking.id]
    );

    // 9b. Cancel (never delete) any open payout for this booking
    const cancelledPayoutIds = await cancelOpenPayouts(
      client,
      booking.id,
      cancelledByUserId,
      `Booking cancelled by ${isHostCancel ? "host" : isAdmin ? "admin" : "guest"}.`
    );

    // 10. Record Booking Event
    await client.query(
      `INSERT INTO booking_events (
         booking_id, property_id, event_type, old_status, new_status, reason, metadata
       ) VALUES ($1, $2, 'BOOKING_CANCELLED', $3, 'Cancelled', $4, $5);`,
      [
        booking.id,
        booking.property_id,
        booking.status,
        reason || explanation,
        JSON.stringify({
          refund_amount_paise: calculatedRefundPaise,
          refund_amount_inr: refundAmountINR,
          refund_id: refundDbId,
          cancelled_by: isHostCancel ? "HOST" : isAdmin ? "ADMIN" : "GUEST",
          line_items: lineItems,
          cancelled_payout_ids: cancelledPayoutIds,
        }),
      ]
    );

    if (refundDbId && booking.payment_id && booking.payment_id.startsWith("pay_")) {
      refundDispatchPayload = {
        refundDbId,
        paymentId: booking.payment_id,
        amountInINR: refundAmountINR,
        idempotencyKey,
        bookingId: booking.id,
        bookingRef: booking.booking_ref,
      };
    }

    return {
      status: "CANCELLED" as const,
      booking,
      refund_amount_paise: calculatedRefundPaise,
      refund_amount_inr: refundAmountINR,
      refundDbId,
      lineItems,
      explanation,
      refundDispatchPayload,
    };
  });

  // Handle Legacy Review Case
  if (txResult.status === "CANCELLATION_REVIEW") {
    await logAuditEvent({
      category: "financial",
      eventType: "CANCELLATION_REVIEW_REQUIRED",
      actor: actorEmail || String(actorUserId || "SYSTEM"),
      referenceId: txResult.booking.id,
      description: `Booking ${txResult.booking.booking_ref} routed to administrative cancellation review: ${txResult.review_reason}. Booking, inventory and payouts unchanged until an admin settles it.`,
      req,
      metadata: {
        booking_id: txResult.booking.id,
        booking_ref: txResult.booking.booking_ref,
        review_reason: txResult.review_reason,
      },
    }).catch(() => {});

    return {
      success: true,
      booking_id: txResult.booking.id,
      booking_ref: txResult.booking.booking_ref,
      status: "CANCELLATION_REVIEW",
      refund_amount_paise: 0,
      refund_amount_inr: 0,
      message: txResult.review_reason || "Booking submitted for manual review.",
      is_admin_review_required: true,
      review_reason: txResult.review_reason,
    };
  }

  const refundDispatchPayload: RefundDispatchPayload | null = txResult.refundDispatchPayload;

  // 11. Execute Razorpay Refund Outside DB Lock
  let gatewayRefundStatus: "PENDING" | "REFUNDED" | "NOT_APPLICABLE" = "NOT_APPLICABLE";

  if (refundDispatchPayload && refundDispatchPayload.amountInINR > 0) {
    gatewayRefundStatus = "PENDING";
    try {
      const razorpay = getRazorpayClient();
      if (razorpay && razorpay.payments && typeof razorpay.payments.refund === "function") {
        const rzpRes = await razorpay.payments.refund(refundDispatchPayload.paymentId, {
          amount: refundDispatchPayload.amountInINR * 100, // paise
          notes: {
            booking_id: refundDispatchPayload.bookingId,
            booking_ref: refundDispatchPayload.bookingRef,
            cancellation_refund: "true",
          },
        });

        if (rzpRes && rzpRes.id && sql) {
          await sql`
            UPDATE refunds
            SET status = 'REFUNDED', razorpay_refund_id = ${rzpRes.id}, processed_at = CURRENT_TIMESTAMP
            WHERE id = ${refundDispatchPayload.refundDbId}::uuid;
          `;
          gatewayRefundStatus = "REFUNDED";
        }
      }
    } catch (gatewayErr: any) {
      console.warn("Razorpay refund dispatch exception (row remains PENDING for reconciliation cron):", gatewayErr);
      // The row remains PENDING in database; /api/cron/reconcile-refunds will retry
    }
  }

  // 12. Audit Logging
  await logAuditEvent({
    category: "financial",
    eventType: isHostCancel ? "HOST_BOOKING_CANCELLED" : "GUEST_BOOKING_CANCELLED",
    actor: actorEmail || String(actorUserId || "SYSTEM"),
    referenceId: txResult.booking.id,
    description: `Booking ${txResult.booking.booking_ref} cancelled by ${isHostCancel ? "HOST" : "GUEST"}. Refund: ₹${txResult.refund_amount_inr} (${txResult.refund_amount_paise} paise). Refund status: ${gatewayRefundStatus}.`,
    req,
    metadata: {
      booking_id: txResult.booking.id,
      booking_ref: txResult.booking.booking_ref,
      refund_amount_paise: txResult.refund_amount_paise,
      refund_amount_inr: txResult.refund_amount_inr,
      refund_id: txResult.refundDbId,
      gateway_status: gatewayRefundStatus,
      line_items: txResult.lineItems,
    },
  }).catch(() => {});

  // 13. Send Confirmation Emails asynchronously
  const guestEmail = txResult.booking.guest_email;
  if (guestEmail) {
    sendBookingCancellationEmail({
      to: guestEmail,
      recipientName: txResult.booking.guest_name || "Traveler",
      bookingRef: txResult.booking.booking_ref,
      propertyTitle: txResult.booking.property_title || "Payana Stay",
      cancelledBy: isHostCancel ? "HOST" : "GUEST",
      refundAmountINR: txResult.refund_amount_inr,
      explanation: txResult.explanation,
      isHostNotification: false,
    }).catch(() => {});
  }

  return {
    success: true,
    booking_id: txResult.booking.id,
    booking_ref: txResult.booking.booking_ref,
    status: "CANCELLED",
    refund_status: gatewayRefundStatus,
    refund_amount_paise: txResult.refund_amount_paise,
    refund_amount_inr: txResult.refund_amount_inr,
    refund_id: txResult.refundDbId || undefined,
    line_items: txResult.lineItems,
    message: txResult.explanation || `Booking ${txResult.booking.booking_ref} cancelled successfully.`,
    is_admin_review_required: false,
  };
}

/**
 * Super Administrator or Staff override cancellation.
 */
export async function executeAdminCancellationOverride(params: {
  bookingId: string;
  adminUserId: string;
  adminRole: string;
  reason: string;
  customRefundAmountPaise?: number;
  req?: Request;
}): Promise<CancellationExecutionResult> {
  const { bookingId, adminUserId, reason, customRefundAmountPaise, req } = params;

  if (!reason || reason.trim().length === 0) {
    throw new Error("Validation failure: Administrative cancellation requires a recorded reason.");
  }

  if (inMemoryTestBookings.has(bookingId) || !pool) {
    const booking = inMemoryTestBookings.get(bookingId);
    if (!booking) {
      throw new Error("Booking not found.");
    }
    booking.status = "Cancelled";
    booking.cancellation_status = "CANCELLED";
    return {
      success: true,
      booking_id: booking.id || bookingId,
      booking_ref: booking.booking_ref || bookingId,
      status: "CANCELLED",
      refund_amount_paise: 0,
      refund_amount_inr: 0,
      message: "Booking cancelled successfully in test environment.",
      is_admin_review_required: false,
    };
  }

  const txResult = await withTransaction(async (client) => {
    let refundDispatchPayload: RefundDispatchPayload | null = null;
    const bRows = await client.query(
      `SELECT * FROM bookings WHERE id::text = $1 OR booking_ref = $1 FOR UPDATE;`,
      [bookingId]
    );

    if (bRows.rows.length === 0) {
      throw new Error("Booking not found.");
    }
    const booking = bRows.rows[0];

    const totalPaidPaise =
      Math.round(Number(booking.price_breakdown?.total_payable_paise) || 0) ||
      Math.round(Number(booking.total_paid || booking.total_amount || 0) * 100);

    const priorRefundsPaise = await getPriorActiveRefundsPaise(client, booking.id);
    const maxRefundAllowedPaise = Math.max(0, totalPaidPaise - priorRefundsPaise);

    const effectiveRefundPaise =
      customRefundAmountPaise !== undefined
        ? Math.max(0, Math.min(customRefundAmountPaise, maxRefundAllowedPaise))
        : maxRefundAllowedPaise;

    const refundAmountINR = Math.round(effectiveRefundPaise / 100);

    // Payouts: a payout sitting in a bank batch must be put on hold (or its batch rejected)
    // first, so money cannot leave for a cancelled booking. A PAID payout does not block the
    // override but is flagged for recovery from the host.
    const payoutRows = await lockBookingPayouts(client, booking.id);
    const inFlight = payoutRows.filter((p) => isPayoutCommitted(p.status) && p.status !== "PAID");
    if (inFlight.length > 0) {
      const inFlightErr: any = new Error(
        "A host payout for this booking is in a bank batch. Put it on hold or reject the batch before cancelling."
      );
      inFlightErr.code = "PAYOUT_IN_BATCH";
      throw inFlightErr;
    }
    const paidPayouts = payoutRows.filter((p) => p.status === "PAID");

    // Insert PENDING refund
    let refundDbId: string | null = null;
    const idempotencyKey = `rfnd_admin_override_${booking.id}_${Date.now()}`;

    if (effectiveRefundPaise > 0) {
      const insRes = await client.query(
        `INSERT INTO refunds (
           booking_id, payment_id, amount_inr, currency, idempotency_key, status, reason, created_by
         ) VALUES ($1, $2, $3, 'INR', $4, 'PENDING', $5, $6)
         RETURNING id;`,
        [
          booking.id,
          booking.payment_id || "PAY_ADMIN",
          refundAmountINR,
          idempotencyKey,
          `Admin Override: ${reason}`,
          adminUserId,
        ]
      );
      refundDbId = insRes.rows[0].id;
    }

    const adminUuid =
      adminUserId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(adminUserId)
        ? adminUserId
        : null;

    // Update booking
    await client.query(
      `UPDATE bookings
       SET 
         status = 'Cancelled',
         cancellation_status = 'CANCELLED',
         cancelled_at = CURRENT_TIMESTAMP,
         cancelled_by = $1,
         cancellation_reason = $2,
         refund_amount_paise = $3,
         cancellation_refund_id = $4,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $5;`,
      [adminUuid, reason, effectiveRefundPaise, refundDbId, booking.id]
    );

    // Release inventory
    await client.query(
      `UPDATE inventory_allocations
       SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1;`,
      [booking.id]
    );

    // Cancel (never delete) open payouts
    const cancelledPayoutIds = await cancelOpenPayouts(client, booking.id, adminUuid, `Admin cancellation: ${reason}`);
    const hostRecoveryRequired = paidPayouts.length > 0;

    // Event
    await client.query(
      `INSERT INTO booking_events (
         booking_id, property_id, event_type, old_status, new_status, reason, metadata
       ) VALUES ($1, $2, 'ADMIN_CANCELLATION_OVERRIDE', $3, 'Cancelled', $4, $5);`,
      [
        booking.id,
        booking.property_id,
        booking.status,
        reason,
        JSON.stringify({
          refund_amount_paise: effectiveRefundPaise,
          refund_amount_inr: refundAmountINR,
          refund_id: refundDbId,
          admin_user_id: adminUserId,
          cancelled_payout_ids: cancelledPayoutIds,
          host_recovery_required: hostRecoveryRequired,
          paid_payouts: paidPayouts.map((p) => ({ id: p.id, utr: p.utr })),
        }),
      ]
    );

    if (refundDbId && booking.payment_id && booking.payment_id.startsWith("pay_")) {
      refundDispatchPayload = {
        refundDbId,
        paymentId: booking.payment_id,
        amountInINR: refundAmountINR,
        idempotencyKey,
        bookingId: booking.id,
        bookingRef: booking.booking_ref,
      };
    }

    return {
      booking,
      refund_amount_paise: effectiveRefundPaise,
      refund_amount_inr: refundAmountINR,
      refundDbId,
      refundDispatchPayload,
      hostRecoveryRequired,
    };
  });

  const refundDispatchPayload: RefundDispatchPayload | null = txResult.refundDispatchPayload;

  // Call Razorpay outside transaction
  let gatewayRefundStatus: "PENDING" | "REFUNDED" | "NOT_APPLICABLE" = "NOT_APPLICABLE";
  if (refundDispatchPayload && refundDispatchPayload.amountInINR > 0) {
    gatewayRefundStatus = "PENDING";
    try {
      const razorpay = getRazorpayClient();
      if (razorpay && razorpay.payments && typeof razorpay.payments.refund === "function") {
        const rzpRes = await razorpay.payments.refund(refundDispatchPayload.paymentId, {
          amount: refundDispatchPayload.amountInINR * 100,
          notes: {
            booking_id: refundDispatchPayload.bookingId,
            admin_override: "true",
          },
        });
        if (rzpRes && rzpRes.id && sql) {
          await sql`
            UPDATE refunds
            SET status = 'REFUNDED', razorpay_refund_id = ${rzpRes.id}, processed_at = CURRENT_TIMESTAMP
            WHERE id = ${refundDispatchPayload.refundDbId}::uuid;
          `;
          gatewayRefundStatus = "REFUNDED";
        }
      }
    } catch (e) {
      console.warn("Admin override refund dispatch exception:", e);
    }
  }

  // Audit
  await logAuditEvent({
    category: "financial",
    eventType: "ADMIN_CANCELLATION_OVERRIDE",
    actor: String(adminUserId),
    referenceId: txResult.booking.id,
    description: `Admin override cancellation for booking ${txResult.booking.booking_ref}. Reason: ${reason}. Refund: ₹${txResult.refund_amount_inr}.${
      txResult.hostRecoveryRequired ? " Host payout was already PAID: recover it from the host." : ""
    }`,
    req,
    metadata: {
      booking_id: txResult.booking.id,
      admin_user_id: adminUserId,
      reason,
      refund_amount_paise: txResult.refund_amount_paise,
      host_recovery_required: txResult.hostRecoveryRequired,
    },
  }).catch(() => {});

  return {
    success: true,
    booking_id: txResult.booking.id,
    booking_ref: txResult.booking.booking_ref,
    status: "CANCELLED",
    refund_status: gatewayRefundStatus,
    refund_amount_paise: txResult.refund_amount_paise,
    refund_amount_inr: txResult.refund_amount_inr,
    refund_id: txResult.refundDbId || undefined,
    message: txResult.hostRecoveryRequired
      ? `Booking ${txResult.booking.booking_ref} cancelled by administrative override. The host payout was already paid: recover it from the host.`
      : `Booking ${txResult.booking.booking_ref} cancelled by administrative override.`,
    is_admin_review_required: false,
  };
}
