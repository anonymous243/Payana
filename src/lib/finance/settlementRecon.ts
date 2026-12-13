/**
 * Razorpay settlement reconciliation (read-only).
 *
 * For one day, fetches every transaction Razorpay settled to the bank (settlement recon report)
 * and matches it against our records:
 *   - payment  → booking (by payment_id, else by razorpay_order_id); amount must equal total_paid
 *   - refund   → refunds row (by razorpay_refund_id); amount must match; our row should be REFUNDED
 *   - anything else (adjustment, transfer, dispute) is listed for a human to look at.
 * Nothing is written. Money is integer paise. All Razorpay figures are taken as reported
 * (fee, tax, credit, debit); we never derive our own fee maths.
 */
import { getRazorpayClient } from "@/lib/payments/razorpay";
import { pool } from "@/lib/db";

export type ReconEntry = {
  entityId: string;
  type: string; // payment | refund | adjustment | transfer | ...
  amountPaise: number;
  creditPaise: number;
  debitPaise: number;
  feePaise: number;
  taxPaise: number;
  orderId: string | null;
  paymentId: string | null; // for refunds: the payment refunded
  settlementId: string | null;
  settlementUtr: string | null;
  settledAt: string | null;
  method: string | null;
};

export type OurBooking = {
  id: string;
  bookingRef: string;
  status: string;
  paidPaise: number;
  paymentId: string | null;
  orderId: string | null;
};

export type OurRefund = {
  id: string;
  bookingId: string | null;
  razorpayRefundId: string;
  amountPaise: number;
  status: string;
};

export type ReconStatus =
  | "OK"
  | "NO_BOOKING" // Razorpay settled a payment we cannot find
  | "AMOUNT_MISMATCH"
  | "BOOKING_NOT_CONFIRMED" // money settled but booking still unpaid/cancelled
  | "NO_REFUND_RECORD" // Razorpay refunded something we have no record of
  | "REFUND_NOT_MARKED_DONE" // Razorpay refunded it but our row is not REFUNDED
  | "OTHER"; // adjustments, transfers, disputes: check by hand

export type ReconRow = ReconEntry & {
  status: ReconStatus;
  note: string | null;
  bookingId: string | null;
  bookingRef: string | null;
  ourAmountPaise: number | null;
};

export type ReconSummary = {
  date: string;
  counts: Record<ReconStatus, number>;
  totals: {
    paymentsPaise: number;
    refundsPaise: number;
    feesPaise: number;
    taxPaise: number;
    creditPaise: number;
    debitPaise: number;
    netPaise: number; // credit - debit, as Razorpay reports it
  };
  settlements: Array<{ settlementId: string; utr: string | null; entries: number }>;
  rows: ReconRow[];
};

// Booking statuses where money having arrived is expected.
const PAID_STATUSES = new Set([
  "Confirmed",
  "Checked-in",
  "Completed",
  "Refund Pending",
  "Escrow Frozen / Dispute Raised",
  "Cancelled", // a cancelled paid booking is fine as long as a refund exists; the refund row is checked separately
]);

const toInt = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : 0;
};

/** Normalises one item of Razorpay's settlement recon report. */
export function normaliseReconItem(it: any): ReconEntry {
  return {
    entityId: String(it?.entity_id || ""),
    type: String(it?.type || "unknown").toLowerCase(),
    amountPaise: toInt(it?.amount),
    creditPaise: toInt(it?.credit),
    debitPaise: toInt(it?.debit),
    feePaise: toInt(it?.fee),
    taxPaise: toInt(it?.tax),
    orderId: it?.order_id ? String(it.order_id) : null,
    paymentId: it?.payment_id ? String(it.payment_id) : null,
    settlementId: it?.settlement_id ? String(it.settlement_id) : null,
    settlementUtr: it?.settlement_utr ? String(it.settlement_utr) : null,
    settledAt: it?.settled_at ? new Date(Number(it.settled_at) * 1000).toISOString() : null,
    method: it?.method ? String(it.method) : null,
  };
}

/** Pure matching: Razorpay entries against our bookings and refunds. */
export function reconcile(date: string, entries: ReconEntry[], bookings: OurBooking[], refunds: OurRefund[]): ReconSummary {
  const byPayment = new Map<string, OurBooking>();
  const byOrder = new Map<string, OurBooking>();
  for (const b of bookings) {
    if (b.paymentId) byPayment.set(b.paymentId, b);
    if (b.orderId) byOrder.set(b.orderId, b);
  }
  const refundById = new Map(refunds.map((r) => [r.razorpayRefundId, r]));
  const bookingById = new Map(bookings.map((b) => [b.id, b]));

  const counts = {
    OK: 0,
    NO_BOOKING: 0,
    AMOUNT_MISMATCH: 0,
    BOOKING_NOT_CONFIRMED: 0,
    NO_REFUND_RECORD: 0,
    REFUND_NOT_MARKED_DONE: 0,
    OTHER: 0,
  } as Record<ReconStatus, number>;
  const totals = { paymentsPaise: 0, refundsPaise: 0, feesPaise: 0, taxPaise: 0, creditPaise: 0, debitPaise: 0, netPaise: 0 };
  const settlementMap = new Map<string, { settlementId: string; utr: string | null; entries: number }>();

  const rows: ReconRow[] = entries.map((e) => {
    totals.feesPaise += e.feePaise;
    totals.taxPaise += e.taxPaise;
    totals.creditPaise += e.creditPaise;
    totals.debitPaise += e.debitPaise;
    if (e.settlementId) {
      const s = settlementMap.get(e.settlementId) || { settlementId: e.settlementId, utr: e.settlementUtr, entries: 0 };
      s.entries += 1;
      settlementMap.set(e.settlementId, s);
    }

    let status: ReconStatus = "OTHER";
    let note: string | null = null;
    let booking: OurBooking | undefined;
    let ourAmountPaise: number | null = null;

    if (e.type === "payment") {
      totals.paymentsPaise += e.amountPaise;
      booking = byPayment.get(e.entityId) || (e.orderId ? byOrder.get(e.orderId) : undefined);
      if (!booking) {
        status = "NO_BOOKING";
        note = "Razorpay settled this payment but no booking has this payment or order id.";
      } else {
        ourAmountPaise = booking.paidPaise;
        if (booking.paidPaise !== e.amountPaise) {
          status = "AMOUNT_MISMATCH";
          note = "Amount Razorpay settled differs from the booking's paid amount.";
        } else if (!PAID_STATUSES.has(booking.status)) {
          status = "BOOKING_NOT_CONFIRMED";
          note = `Money settled but the booking is "${booking.status}".`;
        } else {
          status = "OK";
        }
      }
    } else if (e.type === "refund") {
      totals.refundsPaise += e.amountPaise;
      const r = refundById.get(e.entityId);
      if (r?.bookingId) booking = bookingById.get(r.bookingId);
      if (!booking && e.paymentId) booking = byPayment.get(e.paymentId);
      if (!r) {
        status = "NO_REFUND_RECORD";
        note = "Razorpay refunded this, but we have no refund row with this refund id.";
      } else {
        ourAmountPaise = r.amountPaise;
        if (r.amountPaise !== e.amountPaise) {
          status = "AMOUNT_MISMATCH";
          note = "Refund amount differs from our refund record.";
        } else if (r.status !== "REFUNDED") {
          status = "REFUND_NOT_MARKED_DONE";
          note = `Our refund record is "${r.status}"; the reconcile cron should mark it REFUNDED.`;
        } else {
          status = "OK";
        }
      }
    } else {
      note = `Razorpay "${e.type}" entry: check it in the Razorpay dashboard.`;
    }

    counts[status] += 1;
    return {
      ...e,
      status,
      note,
      bookingId: booking?.id ?? null,
      bookingRef: booking?.bookingRef ?? null,
      ourAmountPaise,
    };
  });

  totals.netPaise = totals.creditPaise - totals.debitPaise;
  // Problems first, then by type.
  rows.sort((a, b) => Number(a.status === "OK") - Number(b.status === "OK") || a.type.localeCompare(b.type));

  return { date, counts, totals, settlements: [...settlementMap.values()], rows };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidReconDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** All recon items Razorpay reports for the day (paged, 1000 at a time, hard cap 20 pages). */
export async function fetchReconEntries(date: string): Promise<ReconEntry[]> {
  const [year, month, day] = date.split("-").map(Number);
  const rzp: any = getRazorpayClient();
  const out: ReconEntry[] = [];
  for (let page = 0; page < 20; page++) {
    const res: any = await rzp.settlements.reports({ year, month, day, count: 1000, skip: page * 1000 });
    const items: any[] = Array.isArray(res?.items) ? res.items : [];
    out.push(...items.map(normaliseReconItem));
    if (items.length < 1000) break;
  }
  return out;
}

/** Our bookings/refunds referenced by the entries (one query each). */
export async function loadOurRecords(entries: ReconEntry[]): Promise<{ bookings: OurBooking[]; refunds: OurRefund[] }> {
  const paymentIds = [...new Set(entries.filter((e) => e.type === "payment").map((e) => e.entityId).concat(
    entries.filter((e) => e.type === "refund" && e.paymentId).map((e) => e.paymentId as string)
  ))];
  const orderIds = [...new Set(entries.map((e) => e.orderId).filter(Boolean) as string[])];
  const refundIds = [...new Set(entries.filter((e) => e.type === "refund").map((e) => e.entityId))];

  const refundsRes = refundIds.length
    ? await pool.query(
        `SELECT id, booking_id, razorpay_refund_id, amount_inr, status FROM refunds WHERE razorpay_refund_id = ANY($1::text[])`,
        [refundIds]
      )
    : { rows: [] };
  const refundBookingIds = [...new Set(refundsRes.rows.map((r: any) => r.booking_id).filter(Boolean).map(String))];

  const bookingsRes =
    paymentIds.length || orderIds.length || refundBookingIds.length
      ? await pool.query(
          `SELECT id, booking_ref, status, total_paid, payment_id, razorpay_order_id
           FROM bookings
           WHERE payment_id = ANY($1::text[]) OR razorpay_order_id = ANY($2::text[]) OR id::text = ANY($3::text[])`,
          [paymentIds, orderIds, refundBookingIds]
        )
      : { rows: [] };

  return {
    bookings: bookingsRes.rows.map((b: any) => ({
      id: String(b.id),
      bookingRef: String(b.booking_ref || ""),
      status: String(b.status || ""),
      paidPaise: Math.round(Number(b.total_paid || 0) * 100),
      paymentId: b.payment_id || null,
      orderId: b.razorpay_order_id || null,
    })),
    refunds: refundsRes.rows.map((r: any) => ({
      id: String(r.id),
      bookingId: r.booking_id ? String(r.booking_id) : null,
      razorpayRefundId: String(r.razorpay_refund_id),
      amountPaise: Math.round(Number(r.amount_inr || 0) * 100),
      status: String(r.status || ""),
    })),
  };
}

export async function runSettlementRecon(date: string): Promise<ReconSummary> {
  const entries = await fetchReconEntries(date);
  const { bookings, refunds } = await loadOurRecords(entries);
  return reconcile(date, entries, bookings, refunds);
}
