"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";

/** Disputes: bookings where a guest reported a problem during the stay, or the host payout was frozen. */

type Dispute = {
  bookingRef: string;
  guestName: string | null;
  status: string | null;
  checkIn: string | null;
  checkOut: string | null;
  paidPaise: number;
  reason: string | null;
  ticket: string | null;
  openedAt: string | null;
  propertyTitle: string | null;
  city: string | null;
};

const inr = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const when = (v: string | null) =>
  v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";

export default function AdminDisputesPage() {
  const [list, setList] = useState<Dispute[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/disputes", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not load disputes.");
        setList(data.disputes || []);
      })
      .catch((e) => setError(e.message || "Could not load disputes."));
  }, []);

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="bg-white p-6 rounded-2xl border border-line">
        <h1 className="text-2xl font-serif font-bold text-brand">Disputes</h1>
        <p className="text-xs text-brand/60 mt-1">
          Guests who reported a problem during their stay, and bookings with a frozen host payout. Open a booking to
          freeze or unfreeze the payout. Money problems (wrong amount, late payment, failed refund) are in{" "}
          <Link href="/admin/finance/payment-problems" className="text-accent font-semibold hover:underline">
            Payment problems
          </Link>
          .
        </p>
      </div>

      {error && <p className="p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</p>}
      {!list && !error && <p className="text-sm text-brand/60">Loading…</p>}
      {list && list.length === 0 && (
        <p className="p-10 bg-white rounded-2xl border border-line text-center text-sm text-brand/60">No open disputes.</p>
      )}

      {list && list.length > 0 && (
        <div className="space-y-3">
          {list.map((d) => (
            <div key={d.bookingRef} className="bg-white rounded-2xl border border-line p-5 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-mono font-bold text-sm text-brand">
                    {d.bookingRef}
                    {d.ticket && <span className="ml-2 text-xs font-normal text-brand/60">Ticket {d.ticket}</span>}
                  </div>
                  <div className="text-xs text-brand/60">
                    {d.guestName || "Guest"} · {d.propertyTitle || "—"}
                    {d.city ? `, ${d.city}` : ""} · {d.checkIn || "—"} → {d.checkOut || "—"}
                  </div>
                </div>
                <div className="text-right text-xs">
                  <span className="px-2 py-0.5 rounded-full border border-line bg-sand font-semibold text-brand">
                    {d.status || "—"}
                  </span>
                  <div className="mt-1 text-brand/60">Paid {inr(d.paidPaise)}</div>
                </div>
              </div>
              <p className="text-sm text-brand/80 whitespace-pre-line">{d.reason || "No description from the guest."}</p>
              <div className="flex items-center justify-between text-xs">
                <span className="text-brand/50">Opened {when(d.openedAt)}</span>
                <Link href={`/admin/bookings/${encodeURIComponent(d.bookingRef)}`} className="font-semibold text-accent hover:underline">
                  Open booking →
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
