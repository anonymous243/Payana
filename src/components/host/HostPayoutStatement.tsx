"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { HostStatement } from "@/lib/finance/hostStatement";

const inr = (paise: number | null | undefined) =>
  paise === null || paise === undefined
    ? "—"
    : `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};

const STATUS_STYLE: Record<string, string> = {
  PAID: "bg-emerald-50 text-emerald-800 border-emerald-200",
  IN_BATCH: "bg-sky-50 text-sky-800 border-sky-200",
  SCHEDULED: "bg-amber-50 text-amber-800 border-amber-200",
  ON_HOLD: "bg-red-50 text-red-800 border-red-200",
  CANCELLED: "bg-gray-100 text-gray-600 border-gray-200",
};

/** The host's real payout statement: month picker, totals, per-booking lines and CSV download. */
export function HostPayoutStatement() {
  const [month, setMonth] = useState<string | null>(null);
  const [data, setData] = useState<HostStatement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (m: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/host/payouts${m ? `?month=${m}` : ""}`, { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not load your payout statement.");
      setData(body);
      setMonth(body.month);
    } catch (err: any) {
      setError(err.message || "Could not load your payout statement.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(null);
  }, [load]);

  const outstanding = data ? data.outstanding.processingPaise + data.outstanding.scheduledPaise : 0;

  return (
    <div className="bg-white rounded-3xl p-6 border border-line shadow-xs space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-serif font-bold text-brand">Payout statement</h3>
          <p className="text-xs text-subtle mt-1">
            What Payana has paid you and what is on the way. A payout is scheduled 24 hours after you mark the guest
            as checked in (or after check-out), then sent to your verified bank account.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={month || ""}
            disabled={!data}
            onChange={(e) => load(e.target.value)}
            className="px-3 py-2 rounded-xl border border-line bg-white text-xs font-semibold text-brand"
          >
            {(data?.months || []).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
          <a
            href={month ? `/api/host/payouts?month=${month}&format=csv` : "#"}
            className={`px-3 py-2 rounded-xl text-xs font-bold text-white bg-brand hover:bg-[#164438] ${
              !data || data.rows.length === 0 ? "pointer-events-none opacity-50" : ""
            }`}
          >
            Download CSV
          </a>
        </div>
      </div>

      {error && <p className="text-xs text-red-700">{error}</p>}
      {loading && !data && <p className="text-xs text-subtle">Loading…</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ["Paid in " + monthLabel(data.month), data.totals.paidPaise, "text-emerald-700"],
              ["On the way (all months)", outstanding, "text-brand"],
              ["On hold (all months)", data.outstanding.onHoldPaise, data.outstanding.onHoldPaise ? "text-red-700" : "text-brand"],
              ["Payana fees this month", data.totals.payanaFeesPaise, "text-brand"],
            ].map(([label, value, tone]) => (
              <div key={label as string} className="p-4 rounded-2xl bg-sand border border-line">
                <div className="text-2xs text-subtle">{label as string}</div>
                <div className={`text-lg font-bold font-mono mt-1 ${tone}`}>{inr(value as number)}</div>
              </div>
            ))}
          </div>

          <div className="text-xs text-subtle">
            Bank account:{" "}
            {data.bank.accountLast4 ? (
              <span className="font-semibold text-brand">
                {data.bank.bankName || "Bank"} •••• {data.bank.accountLast4}
              </span>
            ) : (
              <span className="font-semibold text-red-700">not added yet</span>
            )}
            {data.bank.accountLast4 && !data.bank.verified && (
              <span className="ml-2 text-amber-700 font-semibold">(waiting for verification; payouts start after it)</span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-sand text-subtle font-bold border-b border-line">
                  <th className="py-2.5 px-3">Booking</th>
                  <th className="py-2.5 px-3">Stay</th>
                  <th className="py-2.5 px-3 text-right">Stay earnings</th>
                  <th className="py-2.5 px-3 text-right">Payana fee + GST</th>
                  <th className="py-2.5 px-3 text-right">Tax withheld</th>
                  <th className="py-2.5 px-3 text-right">Net payout</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efe8db]">
                {data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-subtle">
                      No payouts in {monthLabel(data.month)}.
                    </td>
                  </tr>
                ) : (
                  data.rows.map((r) => (
                    <tr key={r.payoutId}>
                      <td className="py-3 px-3">
                        <div className="font-mono font-bold text-brand">{r.bookingRef || "—"}</div>
                        <div className="text-2xs text-subtle truncate max-w-[180px]">{r.propertyTitle || ""}</div>
                      </td>
                      <td className="py-3 px-3 text-brand whitespace-nowrap">
                        {r.checkIn || "—"} → {r.checkOut || "—"}
                        {r.nights ? <span className="text-subtle"> · {r.nights}n</span> : null}
                      </td>
                      <td className="py-3 px-3 text-right font-mono">{inr(r.stayEarningsPaise)}</td>
                      <td className="py-3 px-3 text-right font-mono text-[#8a571c]">
                        {r.payanaFeePaise === null ? "—" : `−${inr((r.payanaFeePaise || 0) + (r.payanaFeeGstPaise || 0))}`}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-[#8a571c]">
                        {(r.tdsPaise || 0) + (r.tcsPaise || 0) > 0 ? `−${inr((r.tdsPaise || 0) + (r.tcsPaise || 0))}` : "—"}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-brand">{inr(r.netPayoutPaise)}</td>
                      <td className="py-3 px-3">
                        <span
                          title={r.statusNote}
                          className={`px-2 py-0.5 rounded-full border text-2xs font-bold ${STATUS_STYLE[r.status] || ""}`}
                        >
                          {r.statusLabel}
                        </span>
                        {r.utr && <div className="text-2xs text-subtle font-mono mt-1">UTR {r.utr}</div>}
                        {r.paidAt && (
                          <div className="text-2xs text-subtle">
                            {new Date(r.paidAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="text-2xs text-subtle">
            Stay earnings = room charges after discounts plus cleaning fee. Amounts come from the price saved when each
            booking was made. Use the bank reference (UTR) to match a payment in your bank statement.
          </p>
        </>
      )}
    </div>
  );
}
