import { withTransaction } from "@/lib/db";

/**
 * Everything support needs about one booking, read in one snapshot (REPEATABLE READ, read-only):
 * the booking, guest/host/property, the stored price breakdown and cancellation snapshot,
 * refunds, payouts, Razorpay webhook events and the booking timeline. Money is integer paise
 * where the schema stores paise; refunds.amount_inr is converted to paise. No secrets, webhook
 * payloads or signatures are returned.
 */
export interface AdminBookingDetail {
  booking: Record<string, any>;
  property: { id: string; title: string; city: string | null; state: string | null; checkInTime: string | null } | null;
  host: { id: string; name: string; email: string | null; phone: string | null } | null;
  guest: { id: string | null; name: string | null; email: string | null; phone: string | null };
  priceBreakdown: any | null;
  cancellationSnapshot: any | null;
  money: { totalPaise: number; paidPaise: number; refundedPaise: number; refundPendingPaise: number; refundableLeftPaise: number };
  refunds: Array<Record<string, any>>;
  payouts: Array<Record<string, any>>;
  payments: Array<Record<string, any>>;
  invoices: Array<Record<string, any>>;
  timeline: Array<{ at: string; type: string; from: string | null; to: string | null; reason: string | null; actorId: string | null }>;
}

const toPaise = (inr: unknown) => Math.round(Number(inr || 0) * 100);
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export async function getAdminBookingDetail(idOrRef: string): Promise<AdminBookingDetail | null> {
  const key = String(idOrRef || "").trim().slice(0, 100);
  if (!key) return null;

  return withTransaction(async (c) => {
    await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;");
    const b = (
      await c.query(
        `SELECT b.*, p.title AS p_title, p.city AS p_city, p.state AS p_state, p.check_in_time AS p_check_in_time,
                COALESCE(p.host_id, p.owner_id) AS p_host_id
         FROM bookings b LEFT JOIN properties p ON p.id = b.property_id
         WHERE b.id::text = $1 OR b.booking_ref = $1
         LIMIT 1;`,
        [key]
      )
    ).rows[0];
    if (!b) return null;

    const [hostRes, refundsRes, payoutsRes, paymentsRes, invoicesRes, eventsRes] = await Promise.all([
      b.p_host_id ? c.query(`SELECT id, full_name, email, phone FROM users WHERE id = $1;`, [b.p_host_id]) : Promise.resolve({ rows: [] }),
      c.query(
        `SELECT id, amount_inr, status, reason, razorpay_refund_id, payment_id, created_by, created_at, processed_at
         FROM refunds WHERE booking_id = $1 ORDER BY created_at;`,
        [b.id]
      ),
      c.query(
        `SELECT po.id, po.status, po.amount_paise, po.amount_inr, po.utr, po.paid_at, po.hold_reason, po.cancelled_at,
                po.cancel_reason, po.created_at, pb.batch_ref, pb.status AS batch_status
         FROM payouts po LEFT JOIN payout_batches pb ON pb.id::text = po.payout_batch_id OR pb.batch_ref = po.payout_batch_id
         WHERE po.booking_id = $1 ORDER BY po.created_at;`,
        [b.id]
      ),
      c.query(
        `SELECT event_id, event_type, source, payment_id, order_id, amount_inr, signature_valid, status, created_at
         FROM processed_webhook_events
         WHERE booking_id = $1 OR ($2::text IS NOT NULL AND order_id = $2)
         ORDER BY created_at;`,
        [b.id, b.razorpay_order_id || null]
      ),
      c.query(
        `SELECT document_type, document_number, issue_date, total_amount_paise, created_at
         FROM tax_documents WHERE booking_id = $1 ORDER BY created_at;`,
        [b.id]
      ),
      c.query(
        `SELECT created_at, event_type, old_status, new_status, reason, actor_id
         FROM booking_events WHERE booking_id = $1 ORDER BY created_at, id;`,
        [b.id]
      ),
    ]);

    const totalPaise = toPaise(b.total_amount);
    const paidPaise = toPaise(b.total_paid);
    let refundedPaise = 0;
    let refundPendingPaise = 0;
    const refunds = refundsRes.rows.map((r: any) => {
      const paise = toPaise(r.amount_inr);
      if (r.status === "REFUNDED") refundedPaise += paise;
      if (r.status === "PENDING" || r.status === "PROCESSING") refundPendingPaise += paise;
      return {
        id: String(r.id),
        amountPaise: paise,
        status: r.status,
        reason: r.reason || null,
        razorpayRefundId: r.razorpay_refund_id || null,
        paymentId: r.payment_id || null,
        createdBy: r.created_by || null,
        createdAt: iso(r.created_at),
        processedAt: iso(r.processed_at),
      };
    });

    const host = hostRes.rows[0];
    return {
      booking: {
        id: String(b.id),
        bookingRef: b.booking_ref,
        status: b.status,
        checkIn: b.check_in,
        checkOut: b.check_out,
        guests: b.guests,
        unitsBooked: b.units_booked,
        specialRequests: b.special_requests || null,
        createdAt: iso(b.created_at),
        holdExpiresAt: iso(b.hold_expires_at),
        escrowStatus: b.escrow_status || null,
        razorpayOrderId: b.razorpay_order_id || null,
        razorpayPaymentId: b.payment_id || null,
        paymentMethod: b.payment_method || null,
        refundRequired: Boolean(b.refund_required),
        refundReason: b.refund_reason || null,
        paymentReviewRequired: Boolean(b.payment_review_required),
        excessRefundPaise: b.excess_refund_paise == null ? null : Number(b.excess_refund_paise),
        cancellationStatus: b.cancellation_status || null,
        cancellationReason: b.cancellation_reason || null,
        cancelledAt: iso(b.cancelled_at),
        cancelledBy: b.cancelled_by || null,
        refundAmountPaise: b.refund_amount_paise == null ? null : Number(b.refund_amount_paise),
        disputeReason: b.dispute_reason || null,
        disputeTicket: b.dispute_ticket || null,
        disputeOpenedAt: iso(b.dispute_opened_at),
        checkedInAt: iso(b.checked_in_at),
        checkInSource: b.check_in_source || null,
        noShowReportedAt: iso(b.no_show_reported_at),
      },
      property: b.property_id
        ? { id: String(b.property_id), title: b.p_title || "", city: b.p_city || null, state: b.p_state || null, checkInTime: b.p_check_in_time ? String(b.p_check_in_time) : null }
        : null,
      host: host ? { id: String(host.id), name: host.full_name || "", email: host.email || null, phone: host.phone || null } : null,
      guest: {
        id: b.guest_id ? String(b.guest_id) : b.user_id ? String(b.user_id) : null,
        name: b.guest_name || null,
        email: b.guest_email || null,
        phone: b.guest_phone || null,
      },
      priceBreakdown: b.price_breakdown || null,
      cancellationSnapshot: b.cancellation_policy_snapshot || null,
      money: {
        totalPaise,
        paidPaise,
        refundedPaise,
        refundPendingPaise,
        refundableLeftPaise: Math.max(0, paidPaise - refundedPaise - refundPendingPaise),
      },
      refunds,
      payouts: payoutsRes.rows.map((p: any) => ({
        id: String(p.id),
        status: p.status,
        amountPaise: p.amount_paise != null ? Number(p.amount_paise) : toPaise(p.amount_inr),
        utr: p.utr || null,
        paidAt: iso(p.paid_at),
        holdReason: p.hold_reason || null,
        cancelledAt: iso(p.cancelled_at),
        cancelReason: p.cancel_reason || null,
        batchRef: p.batch_ref || null,
        batchStatus: p.batch_status || null,
        createdAt: iso(p.created_at),
      })),
      payments: paymentsRes.rows.map((e: any) => ({
        eventId: e.event_id,
        eventType: e.event_type,
        source: e.source || null,
        paymentId: e.payment_id || null,
        orderId: e.order_id || null,
        amountPaise: e.amount_inr == null ? null : toPaise(e.amount_inr),
        signatureValid: e.signature_valid,
        status: e.status || null,
        at: iso(e.created_at),
      })),
      invoices: invoicesRes.rows.map((d: any) => ({
        type: d.document_type,
        number: d.document_number,
        issueDate: d.issue_date,
        totalPaise: Number(d.total_amount_paise || 0),
        createdAt: iso(d.created_at),
      })),
      timeline: eventsRes.rows.map((e: any) => ({
        at: iso(e.created_at) as string,
        type: e.event_type,
        from: e.old_status || null,
        to: e.new_status || null,
        reason: e.reason || null,
        actorId: e.actor_id ? String(e.actor_id) : null,
      })),
    };
  });
}
