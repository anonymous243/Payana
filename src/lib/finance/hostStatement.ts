/**
 * Host payout statement: what Payana owes / has paid a host, per month, from the real
 * payouts table and each booking's stored price snapshot. Read-only.
 *
 * - Only the host's own payouts (payouts.host_id).
 * - A payout belongs to the month it was paid in (Asia/Kolkata); unpaid ones to the month
 *   they were scheduled in.
 * - No guest personal data; admin hold/cancel notes are not shown (generic text instead).
 */
import { sql } from "@/lib/db";
import { sanitizeCsvCell } from "@/lib/finance/payoutCsv";

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export type HostPayoutStatus = "SCHEDULED" | "IN_BATCH" | "PAID" | "ON_HOLD" | "CANCELLED";

const STATUS_LABEL: Record<string, string> = {
  SCHEDULED: "Scheduled",
  IN_BATCH: "Processing",
  PAID: "Paid",
  ON_HOLD: "On hold",
  CANCELLED: "Cancelled",
};

const STATUS_NOTE: Record<string, string> = {
  SCHEDULED: "Will be included in the next payout transfer.",
  IN_BATCH: "Bank transfer in progress.",
  PAID: "Transferred to your bank account.",
  ON_HOLD: "Held for review. Payana support will contact you.",
  CANCELLED: "Not payable (booking cancelled or refunded).",
};

export interface StatementRow {
  payoutId: string;
  bookingRef: string | null;
  propertyTitle: string | null;
  checkIn: string | null;
  checkOut: string | null;
  nights: number | null;
  /** Room tariff − discount + cleaning fee: what the guest paid for the stay, before Payana's fee. */
  stayEarningsPaise: number | null;
  payanaFeePaise: number | null;
  payanaFeeGstPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  netPayoutPaise: number;
  status: HostPayoutStatus;
  statusLabel: string;
  statusNote: string;
  utr: string | null;
  paidAt: string | null;
  scheduledAt: string | null;
}

export interface HostStatement {
  month: string;
  months: string[];
  bank: { bankName: string | null; accountLast4: string | null; verified: boolean };
  rows: StatementRow[];
  totals: {
    paidPaise: number;
    processingPaise: number;
    scheduledPaise: number;
    onHoldPaise: number;
    stayEarningsPaise: number;
    payanaFeesPaise: number;
    taxesWithheldPaise: number;
  };
  /** Not tied to the month: everything not yet paid right now. */
  outstanding: { processingPaise: number; scheduledPaise: number; onHoldPaise: number };
}

function paise(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function iso(v: unknown): string | null {
  if (!v) return null;
  const d = new Date(v as any);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function day(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string") return v.slice(0, 10);
  const d = new Date(v as any);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Current month in India, e.g. "2026-12". */
export function currentIstMonth(now = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 7);
}

export async function getHostPayoutStatement(hostId: string, month: string): Promise<HostStatement> {
  if (!MONTH_PATTERN.test(month)) throw new Error("Invalid month");

  const [rows, months, bank, outstanding] = await Promise.all([
    sql`
      SELECT po.id::text AS id, po.status, po.utr, po.paid_at, po.created_at,
             COALESCE(po.amount_paise, ROUND(po.amount_inr * 100)::bigint) AS amount_paise,
             b.booking_ref, b.check_in, b.check_out,
             b.price_breakdown->>'nights' AS nights,
             b.price_breakdown->>'room_tariff_paise' AS room_tariff_paise,
             b.price_breakdown->>'discount_paise' AS discount_paise,
             b.price_breakdown->>'cleaning_fee_paise' AS cleaning_fee_paise,
             b.price_breakdown->'host_payout'->>'host_fee_paise' AS host_fee_paise,
             b.price_breakdown->'host_payout'->>'host_fee_gst_paise' AS host_fee_gst_paise,
             b.price_breakdown->'host_payout'->>'tds_194o_paise' AS tds_paise,
             b.price_breakdown->'host_payout'->>'gst_tcs_paise' AS tcs_paise,
             p.title AS property_title
      FROM payouts po
      LEFT JOIN bookings b ON b.id = po.booking_id
      LEFT JOIN properties p ON p.id = b.property_id
      WHERE po.host_id = ${hostId}
        AND to_char(COALESCE(po.paid_at, po.created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = ${month}
      ORDER BY COALESCE(po.paid_at, po.created_at) DESC
      LIMIT 1000;
    `,
    sql`
      SELECT DISTINCT to_char(COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month
      FROM payouts WHERE host_id = ${hostId}
      ORDER BY month DESC LIMIT 36;
    `,
    sql`
      SELECT bank_name, bank_account_last4, COALESCE(bank_verified, false) AS bank_verified
      FROM host_profiles WHERE host_id = ${hostId} LIMIT 1;
    `,
    sql`
      SELECT
        COALESCE(SUM(COALESCE(amount_paise, ROUND(amount_inr * 100)::bigint)) FILTER (WHERE status = 'IN_BATCH'), 0)::bigint AS processing,
        COALESCE(SUM(COALESCE(amount_paise, ROUND(amount_inr * 100)::bigint)) FILTER (WHERE status = 'SCHEDULED'), 0)::bigint AS scheduled,
        COALESCE(SUM(COALESCE(amount_paise, ROUND(amount_inr * 100)::bigint)) FILTER (WHERE status = 'ON_HOLD'), 0)::bigint AS on_hold
      FROM payouts WHERE host_id = ${hostId};
    `,
  ]);

  const statementRows: StatementRow[] = rows.map((r: any) => {
    const status = (STATUS_LABEL[r.status] ? r.status : "SCHEDULED") as HostPayoutStatus;
    const tariff = paise(r.room_tariff_paise);
    const stay =
      tariff === null ? null : tariff - (paise(r.discount_paise) || 0) + (paise(r.cleaning_fee_paise) || 0);
    return {
      payoutId: r.id,
      bookingRef: r.booking_ref || null,
      propertyTitle: r.property_title || null,
      checkIn: day(r.check_in),
      checkOut: day(r.check_out),
      nights: paise(r.nights),
      stayEarningsPaise: stay,
      payanaFeePaise: paise(r.host_fee_paise),
      payanaFeeGstPaise: paise(r.host_fee_gst_paise),
      tdsPaise: paise(r.tds_paise),
      tcsPaise: paise(r.tcs_paise),
      netPayoutPaise: paise(r.amount_paise) || 0,
      status,
      statusLabel: STATUS_LABEL[status],
      statusNote: STATUS_NOTE[status],
      utr: status === "PAID" ? r.utr || null : null,
      paidAt: status === "PAID" ? iso(r.paid_at) : null,
      scheduledAt: iso(r.created_at),
    };
  });

  const sum = (pred: (r: StatementRow) => boolean, pick: (r: StatementRow) => number | null) =>
    statementRows.filter(pred).reduce((s, r) => s + (pick(r) || 0), 0);
  const live = (r: StatementRow) => r.status !== "CANCELLED";

  const monthList: string[] = months.map((m: any) => m.month);
  if (!monthList.includes(month)) monthList.unshift(month);

  return {
    month,
    months: monthList,
    bank: {
      bankName: bank[0]?.bank_name || null,
      accountLast4: bank[0]?.bank_account_last4 || null,
      verified: Boolean(bank[0]?.bank_verified),
    },
    rows: statementRows,
    totals: {
      paidPaise: sum((r) => r.status === "PAID", (r) => r.netPayoutPaise),
      processingPaise: sum((r) => r.status === "IN_BATCH", (r) => r.netPayoutPaise),
      scheduledPaise: sum((r) => r.status === "SCHEDULED", (r) => r.netPayoutPaise),
      onHoldPaise: sum((r) => r.status === "ON_HOLD", (r) => r.netPayoutPaise),
      stayEarningsPaise: sum(live, (r) => r.stayEarningsPaise),
      payanaFeesPaise: sum(live, (r) => (r.payanaFeePaise || 0) + (r.payanaFeeGstPaise || 0)),
      taxesWithheldPaise: sum(live, (r) => (r.tdsPaise || 0) + (r.tcsPaise || 0)),
    },
    outstanding: {
      processingPaise: Number(outstanding[0]?.processing || 0),
      scheduledPaise: Number(outstanding[0]?.scheduled || 0),
      onHoldPaise: Number(outstanding[0]?.on_hold || 0),
    },
  };
}

function rupees(p: number | null): string {
  if (p === null) return "";
  return (p / 100).toFixed(2);
}

/** CSV download of a statement. Amounts in rupees; deductions shown as positive numbers. */
export function hostStatementCsv(s: HostStatement): string {
  const header = [
    "Booking",
    "Property",
    "Check-in",
    "Check-out",
    "Nights",
    "Stay earnings (INR)",
    "Payana fee (INR)",
    "GST on Payana fee (INR)",
    "TDS withheld (INR)",
    "TCS withheld (INR)",
    "Net payout (INR)",
    "Status",
    "Bank reference (UTR)",
    "Paid on",
  ];
  const lines = [header.map(sanitizeCsvCell).join(",")];
  for (const r of s.rows) {
    lines.push(
      [
        r.bookingRef,
        r.propertyTitle,
        r.checkIn,
        r.checkOut,
        r.nights,
        rupees(r.stayEarningsPaise),
        rupees(r.payanaFeePaise),
        rupees(r.payanaFeeGstPaise),
        rupees(r.tdsPaise),
        rupees(r.tcsPaise),
        rupees(r.netPayoutPaise),
        r.statusLabel,
        r.utr,
        r.paidAt ? r.paidAt.slice(0, 10) : "",
      ]
        .map((v) => sanitizeCsvCell(v as any))
        .join(",")
    );
  }
  lines.push("");
  lines.push(["Total paid this month (INR)", rupees(s.totals.paidPaise)].map(sanitizeCsvCell).join(","));
  lines.push(["Processing (INR)", rupees(s.totals.processingPaise)].map(sanitizeCsvCell).join(","));
  lines.push(["Scheduled (INR)", rupees(s.totals.scheduledPaise)].map(sanitizeCsvCell).join(","));
  lines.push(["On hold (INR)", rupees(s.totals.onHoldPaise)].map(sanitizeCsvCell).join(","));
  return lines.join("\r\n") + "\r\n";
}
