import { sql, withTransaction } from "@/lib/db";

/**
 * Payment problems queue: every place where money and a booking disagree.
 *
 *  - UNDERPAID / CURRENCY: webhook received less than the total (or not INR). Booking is NOT confirmed.
 *  - OVERPAID: booking confirmed, the extra was auto-queued as a refund by the webhook.
 *  - LATE_NO_ROOM: paid after the hold expired and the dates were gone; full refund needed.
 *  - REVIEW: any other booking flagged for payment review.
 *  - REFUND_FAILED / REFUND_STUCK: a refund row FAILED, or PENDING/PROCESSING for over an hour.
 *  - ORPHAN_PAYMENT: Razorpay says paid, but no booking has that order id.
 *
 * Money in the API is integer paise.
 */

export type ProblemKind =
  | "UNDERPAID"
  | "CURRENCY"
  | "OVERPAID"
  | "LATE_NO_ROOM"
  | "REVIEW"
  | "REFUND_FAILED"
  | "REFUND_STUCK"
  | "ORPHAN_PAYMENT";

const toPaise = (v: unknown) => (v == null ? 0 : Math.round(Number(v) * 100));
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);

/** Bookings in these states may be cancelled from this queue (not yet a confirmed stay). */
export const CANCELLABLE_HERE = ["NEEDS_REVIEW", "Refund Pending", "Pending Payment"];

export function classifyBooking(b: {
  status: string | null;
  refund_required: boolean | null;
  excess_refund_paise: number | string | null;
  refund_reason: string | null;
}): ProblemKind {
  if (b.refund_required) return "LATE_NO_ROOM";
  if (Number(b.excess_refund_paise || 0) > 0) return "OVERPAID";
  if (/currency mismatch/i.test(String(b.refund_reason || ""))) return "CURRENCY";
  if (b.status === "NEEDS_REVIEW" || /underpayment/i.test(String(b.refund_reason || ""))) return "UNDERPAID";
  return "REVIEW";
}

export interface RefundLine {
  id: string;
  amountPaise: number;
  status: string;
  createdBy: string | null;
  razorpayRefundId: string | null;
  createdAt: string | null;
}

export interface BookingProblem {
  kind: ProblemKind;
  bookingId: string;
  bookingRef: string;
  status: string | null;
  guestName: string | null;
  propertyTitle: string | null;
  checkIn: string | null;
  checkOut: string | null;
  totalPaise: number;
  paidPaise: number;
  excessPaise: number;
  activeRefundPaise: number;
  refundableLeftPaise: number;
  reason: string | null;
  paymentId: string | null;
  orderId: string | null;
  updatedAt: string | null;
  refunds: RefundLine[];
  canCancel: boolean;
  canKeep: boolean;
}

export interface OrphanPayment {
  kind: "ORPHAN_PAYMENT";
  eventId: string;
  paymentId: string | null;
  orderId: string | null;
  amountPaise: number;
  at: string | null;
}

/** What "resolve" would need before it is allowed (shown to the admin, enforced on the server). */
function rules(p: Omit<BookingProblem, "canCancel" | "canKeep">) {
  const cancellableState = CANCELLABLE_HERE.includes(String(p.status));
  // Cancel: only a not-yet-confirmed booking, and only once everything received is refunded or refunding.
  const canCancel = cancellableState && p.activeRefundPaise >= p.paidPaise;
  // Keep: a confirmed booking whose extra money is refunded or refunding. Never confirms an underpaid one.
  const canKeep =
    !cancellableState &&
    p.kind !== "LATE_NO_ROOM" &&
    p.activeRefundPaise >= p.excessPaise;
  return { canCancel, canKeep };
}

function mapBooking(b: any, refunds: RefundLine[]): BookingProblem {
  const active = refunds.filter((r) => ["PENDING", "PROCESSING", "REFUNDED"].includes(r.status));
  const activeRefundPaise = active.reduce((s, r) => s + r.amountPaise, 0);
  const paidPaise = toPaise(b.total_paid);
  const base = {
    kind: classifyBooking(b),
    bookingId: String(b.id),
    bookingRef: b.booking_ref,
    status: b.status || null,
    guestName: b.guest_name || null,
    propertyTitle: b.p_title || null,
    checkIn: b.check_in ? String(b.check_in instanceof Date ? b.check_in.toISOString().slice(0, 10) : b.check_in) : null,
    checkOut: b.check_out ? String(b.check_out instanceof Date ? b.check_out.toISOString().slice(0, 10) : b.check_out) : null,
    totalPaise: toPaise(b.total_amount),
    paidPaise,
    excessPaise: Number(b.excess_refund_paise || 0),
    activeRefundPaise,
    refundableLeftPaise: Math.max(0, paidPaise - activeRefundPaise),
    reason: b.refund_reason || null,
    paymentId: b.payment_id || null,
    orderId: b.razorpay_order_id || null,
    updatedAt: iso(b.updated_at),
    refunds,
  };
  return { ...base, ...rules(base) };
}

async function refundsFor(ids: string[]): Promise<Map<string, RefundLine[]>> {
  const map = new Map<string, RefundLine[]>();
  if (ids.length === 0) return map;
  const rows = await sql`
    SELECT id::text AS id, booking_id::text AS booking_id, amount_inr, status, created_by, razorpay_refund_id, created_at
    FROM refunds WHERE booking_id::text = ANY(${ids}) ORDER BY created_at ASC;
  `;
  for (const r of rows) {
    const list = map.get(r.booking_id) || [];
    list.push({
      id: r.id,
      amountPaise: toPaise(r.amount_inr),
      status: r.status,
      createdBy: r.created_by || null,
      razorpayRefundId: r.razorpay_refund_id || null,
      createdAt: iso(r.created_at),
    });
    map.set(r.booking_id, list);
  }
  return map;
}

export async function listPaymentProblems() {
  if (!sql) throw new Error("Database unavailable.");

  const flagged = await sql`
    SELECT b.*, p.title AS p_title
    FROM bookings b LEFT JOIN properties p ON p.id = b.property_id
    WHERE COALESCE(b.payment_review_required, false) = true
       OR COALESCE(b.refund_required, false) = true
       OR b.status = 'NEEDS_REVIEW'
    ORDER BY b.updated_at DESC NULLS LAST
    LIMIT 300;
  `;

  // Refunds that failed, or have been waiting more than an hour, on bookings not already listed.
  const badRefunds = await sql`
    SELECT DISTINCT ON (r.booking_id) r.booking_id::text AS booking_id, r.status, r.created_at
    FROM refunds r
    WHERE r.status = 'FAILED'
       OR (r.status IN ('PENDING', 'PROCESSING') AND r.created_at < now() - interval '1 hour')
    ORDER BY r.booking_id, r.created_at DESC
    LIMIT 300;
  `;
  const flaggedIds = new Set(flagged.map((b: any) => String(b.id)));
  const refundOnlyIds = badRefunds.map((r: any) => r.booking_id).filter((id: string) => !flaggedIds.has(id));
  const refundOnly = refundOnlyIds.length
    ? await sql`
        SELECT b.*, p.title AS p_title
        FROM bookings b LEFT JOIN properties p ON p.id = b.property_id
        WHERE b.id::text = ANY(${refundOnlyIds});
      `
    : [];

  const allIds = [...flagged, ...refundOnly].map((b: any) => String(b.id));
  const refundMap = await refundsFor(allIds);

  const problems: BookingProblem[] = flagged.map((b: any) => mapBooking(b, refundMap.get(String(b.id)) || []));
  for (const b of refundOnly) {
    const p = mapBooking(b, refundMap.get(String(b.id)) || []);
    const failed = p.refunds.some((r) => r.status === "FAILED");
    problems.push({ ...p, kind: failed ? "REFUND_FAILED" : "REFUND_STUCK", canCancel: false, canKeep: false });
  }

  // Razorpay captured money for an order that matches no booking (last 90 days).
  const orphans = await sql`
    SELECT e.event_id, e.payment_id, e.order_id, e.amount_inr, e.created_at
    FROM processed_webhook_events e
    WHERE e.event_type IN ('payment.captured', 'order.paid')
      AND e.order_id IS NOT NULL
      AND e.created_at > now() - interval '90 days'
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.razorpay_order_id = e.order_id)
    ORDER BY e.created_at DESC
    LIMIT 100;
  `;
  // One line per order (payment.captured and order.paid both arrive for the same payment).
  const seen = new Set<string>();
  const orphanPayments: OrphanPayment[] = [];
  for (const e of orphans) {
    if (seen.has(e.order_id)) continue;
    seen.add(e.order_id);
    orphanPayments.push({
      kind: "ORPHAN_PAYMENT",
      eventId: e.event_id,
      paymentId: e.payment_id || null,
      orderId: e.order_id,
      amountPaise: toPaise(e.amount_inr),
      at: iso(e.created_at),
    });
  }

  return { problems, orphanPayments };
}

export class ResolveError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Close a booking's payment problem. Runs under a FOR UPDATE lock and re-checks the rules:
 *  - "cancel": not-yet-confirmed booking, everything received is refunded/refunding → Cancelled,
 *    its held/confirmed nights are RELEASED, flags cleared.
 *  - "keep": confirmed booking (e.g. overpaid) whose extra is refunded/refunding → flags cleared.
 */
export async function resolvePaymentProblem(bookingRef: string, outcome: "cancel" | "keep") {
  return withTransaction(async (client) => {
    const res = await client.query(
      `SELECT b.*, NULL::text AS p_title FROM bookings b
       WHERE b.booking_ref = $1 OR b.id::text = $1
       LIMIT 1 FOR UPDATE;`,
      [bookingRef]
    );
    const b = res.rows[0];
    if (!b) throw new ResolveError(404, "Booking not found.");
    const flagged = b.payment_review_required || b.refund_required || b.status === "NEEDS_REVIEW";
    if (!flagged) throw new ResolveError(409, "This booking has no open payment problem.");

    const rf = await client.query(
      `SELECT id::text AS id, amount_inr, status, created_by, razorpay_refund_id, created_at
       FROM refunds WHERE booking_id = $1;`,
      [b.id]
    );
    const refunds: RefundLine[] = rf.rows.map((r: any) => ({
      id: r.id,
      amountPaise: toPaise(r.amount_inr),
      status: r.status,
      createdBy: r.created_by || null,
      razorpayRefundId: r.razorpay_refund_id || null,
      createdAt: iso(r.created_at),
    }));
    const p = mapBooking(b, refunds);
    const before = { status: b.status, paymentReviewRequired: !!b.payment_review_required, refundRequired: !!b.refund_required };

    if (outcome === "cancel") {
      if (!CANCELLABLE_HERE.includes(String(b.status))) {
        throw new ResolveError(409, "This booking is confirmed. Cancel it from the booking page so the cancellation policy applies.");
      }
      if (!p.canCancel) {
        throw new ResolveError(409, "Refund everything the guest paid first, then close it.");
      }
      await client.query(
        `UPDATE bookings
         SET status = 'Cancelled', payment_review_required = false, refund_required = false,
             cancelled_at = COALESCE(cancelled_at, now()), updated_at = now()
         WHERE id = $1;`,
        [b.id]
      );
      await client.query(
        `UPDATE inventory_allocations SET status = 'RELEASED', hold_expires_at = NULL, updated_at = now()
         WHERE booking_id = $1 AND status IN ('HELD', 'CONFIRMED');`,
        [b.id]
      );
      return { bookingId: String(b.id), bookingRef: b.booking_ref, before, after: { status: "Cancelled" } };
    }

    if (!p.canKeep) {
      throw new ResolveError(
        409,
        CANCELLABLE_HERE.includes(String(b.status)) || b.refund_required
          ? "This booking was not paid correctly, so it cannot be kept. Refund it and close it instead."
          : "The extra amount is not refunded yet. Refund it first."
      );
    }
    await client.query(
      `UPDATE bookings SET payment_review_required = false, updated_at = now() WHERE id = $1;`,
      [b.id]
    );
    return { bookingId: String(b.id), bookingRef: b.booking_ref, before, after: { status: b.status, paymentReviewRequired: false } };
  });
}
