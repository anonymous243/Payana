"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";

/** Settlement check: what Razorpay paid into the bank on a day, matched against our bookings and refunds. */

type Row = {
  entityId: string;
  type: string;
  amountPaise: number;
  feePaise: number;
  taxPaise: number;
  orderId: string | null;
  paymentId: string | null;
  settlementId: string | null;
  settlementUtr: string | null;
  settledAt: string | null;
  method: string | null;
  status: string;
  note: string | null;
  bookingId: string | null;
  bookingRef: string | null;
  ourAmountPaise: number | null;
};

type Summary = {
  date: string;
  counts: Record<string, number>;
  totals: {
    paymentsPaise: number;
    refundsPaise: number;
    feesPaise: number;
    taxPaise: number;
    creditPaise: number;
    debitPaise: number;
    netPaise: number;
  };
  settlements: Array<{ settlementId: string; utr: string | null; entries: number }>;
  rows: Row[];
};

const STATUS: Record<string, { label: string; tone: string }> = {
  OK: { label: "Matches", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  NO_BOOKING: { label: "No booking", tone: "bg-red-50 text-red-700 border-red-200" },
  AMOUNT_MISMATCH: { label: "Amount differs", tone: "bg-red-50 text-red-700 border-red-200" },
  BOOKING_NOT_CONFIRMED: { label: "Booking not confirmed", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  NO_REFUND_RECORD: { label: "No refund record", tone: "bg-red-50 text-red-700 border-red-200" },
  REFUND_NOT_MARKED_DONE: { label: "Refund not marked done", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  OTHER: { label: "Check by hand", tone: "bg-sand text-brand border-line" },
};

const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function yesterdayIST(): string {
  const now = new Date(Date.now() + 5.5 * 3600e3 - 24 * 3600e3);
  return now.toISOString().slice(0, 10);
}

export default function SettlementsPage() {
  const [date, setDate] = useState(yesterdayIST);
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [onlyProblems, setOnlyProblems] = useState(true);

  const load = useCallback(async (d: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/finance/settlements?date=${encodeURIComponent(d)}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setData(null);
        setError(json?.error || "Could not load the settlement report.");
      } else {
        setData(json);
      }
    } catch {
      setData(null);
      setError("Could not load the settlement report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(date);
    // load once on open; later loads come from the button
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const problems = data ? data.rows.filter((r) => r.status !== "OK").length : 0;
  const rows = data ? (onlyProblems ? data.rows.filter((r) => r.status !== "OK") : data.rows) : [];

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="bg-white p-6 rounded-2xl border border-line">
        <h1 className="text-2xl font-serif font-bold text-brand">Settlement check</h1>
        <p className="text-xs text-brand/60 mt-1">
          What Razorpay paid into the bank on a day, matched against our bookings and refunds. Read-only: nothing is
          changed here. Fix problems from the booking or from Payment problems.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-xs font-bold text-brand">
            Settlement date
            <input
              type="date"
              value={date}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setDate(e.target.value)}
              className="block mt-1 px-3 py-2 rounded-xl border border-line text-sm"
            />
          </label>
          <button type="button" onClick={() => load(date)} disabled={loading || !date} className="btn btn-primary btn-md">
            {loading ? "Checking…" : "Check"}
          </button>
        </div>
      </div>

      {error ? (
        <p className="p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</p>
      ) : loading && !data ? (
        <p className="text-sm text-brand/60">Loading…</p>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ["Payments settled", inr(data.totals.paymentsPaise)],
              ["Refunds", inr(data.totals.refundsPaise)],
              ["Razorpay fee + tax", inr(data.totals.feesPaise + data.totals.taxPaise)],
              ["Net to bank", inr(data.totals.netPaise)],
            ].map(([label, value]) => (
              <div key={label} className="bg-white p-4 rounded-2xl border border-line">
                <div className="text-xs text-brand/60">{label}</div>
                <div className="text-lg font-bold text-brand mt-1">{value}</div>
              </div>
            ))}
          </div>

          {data.settlements.length > 0 && (
            <div className="bg-white p-4 rounded-2xl border border-line text-xs text-brand/70 space-y-1">
              <div className="font-bold text-brand">Bank transfers (UTR) that day</div>
              {data.settlements.map((s) => (
                <div key={s.settlementId} className="font-mono break-all">
                  {s.settlementId} · UTR {s.utr || "—"} · {s.entries} entries
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-bold text-brand">
              {data.rows.length === 0
                ? "Razorpay reports nothing settled on this day."
                : problems === 0
                ? `All ${data.rows.length} entries match.`
                : `${problems} of ${data.rows.length} entries need a look.`}
            </p>
            {data.rows.length > 0 && (
              <label className="text-xs text-brand flex items-center gap-2">
                <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
                Only show problems
              </label>
            )}
          </div>

          <div className="space-y-2">
            {rows.map((r) => {
              const s = STATUS[r.status] || STATUS.OTHER;
              return (
                <div key={`${r.type}-${r.entityId}`} className="bg-white p-4 rounded-2xl border border-line flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${s.tone}`}>{s.label}</span>
                      <span className="text-xs font-bold uppercase text-brand/60">{r.type}</span>
                      <span className="font-mono text-xs text-brand break-all">{r.entityId}</span>
                    </div>
                    {r.note && <p className="text-xs text-brand/70">{r.note}</p>}
                    <p className="text-xs text-brand/60">
                      {r.bookingId ? (
                        <Link href={`/admin/bookings/${r.bookingId}`} className="font-mono font-bold text-brand underline">
                          {r.bookingRef || "Open booking"}
                        </Link>
                      ) : (
                        "No booking linked"
                      )}
                      {r.orderId && <span className="font-mono"> · {r.orderId}</span>}
                      {r.method && <span> · {r.method}</span>}
                    </p>
                  </div>
                  <div className="text-right text-xs space-y-0.5 shrink-0">
                    <div className="text-sm font-bold text-brand">Razorpay {inr(r.amountPaise)}</div>
                    {r.ourAmountPaise !== null && <div className="text-brand/70">Ours {inr(r.ourAmountPaise)}</div>}
                    {(r.feePaise > 0 || r.taxPaise > 0) && (
                      <div className="text-brand/60">Fee {inr(r.feePaise)} + tax {inr(r.taxPaise)}</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}
