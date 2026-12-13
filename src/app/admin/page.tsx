"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";

/** Admin home: what needs attention today, a few real totals, and the latest bookings. No estimates. */

type Overview = {
  attention: { pendingListings: number; kycPending: number; paymentProblems: number; cancellationReviews: number; frozenPayouts: number };
  stats: { liveListings: number; upcomingStays: number; paidBookings30d: number; paidValue30dPaise: number; payoutsOwedPaise: number };
  recent: {
    bookingRef: string;
    guestName: string | null;
    status: string | null;
    checkIn: string | null;
    checkOut: string | null;
    amountPaise: number;
    propertyTitle: string | null;
    city: string | null;
  }[];
};

const inr = (p: number) => `₹${Math.round(p / 100).toLocaleString("en-IN")}`;

export default function AdminOverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/overview", { credentials: "include" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Could not load the overview.");
        setData(body);
      })
      .catch((e) => setError(e.message || "Could not load the overview."));
  }, []);

  const todo = data
    ? [
        { n: data.attention.paymentProblems, label: "Payment problems", href: "/admin/finance/payment-problems", urgent: true },
        { n: data.attention.cancellationReviews, label: "Cancellation requests to review", href: "/admin/bookings", urgent: true },
        { n: data.attention.frozenPayouts, label: "Bookings with frozen payouts", href: "/admin/bookings", urgent: false },
        { n: data.attention.pendingListings, label: "Listings waiting for approval", href: "/admin/stays", urgent: false },
        { n: data.attention.kycPending, label: "Host KYC to review", href: "/admin/kyc", urgent: false },
      ].filter((t) => t.n > 0)
    : [];

  const stats = data
    ? [
        { label: "Live listings", value: String(data.stats.liveListings) },
        { label: "Upcoming stays", value: String(data.stats.upcomingStays) },
        { label: "Paid bookings (30 days)", value: String(data.stats.paidBookings30d) },
        { label: "Paid by guests (30 days)", value: inr(data.stats.paidValue30dPaise) },
        { label: "Owed to hosts (not yet paid)", value: inr(data.stats.payoutsOwedPaise) },
      ]
    : [];

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-2xl font-serif font-bold text-brand">Overview</h1>
          <p className="text-xs text-brand/60 mt-0.5">What needs doing today, and the latest bookings.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/admin/stays" className="px-3.5 py-2 rounded-xl border border-line bg-white text-xs font-semibold text-brand hover:bg-sand">
            Listings
          </Link>
          <Link href="/admin/finance" className="px-3.5 py-2 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover">
            Host payouts
          </Link>
        </div>
      </div>

      {error && <p className="p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="text-sm text-brand/60">Loading…</p>}

      {data && (
        <>
          <section className="bg-white rounded-2xl border border-line p-5">
            <h2 className="text-sm font-bold text-brand">Needs attention</h2>
            {todo.length === 0 ? (
              <p className="text-sm text-brand/60 mt-2">Nothing waiting. All clear.</p>
            ) : (
              <ul className="mt-3 divide-y divide-sand">
                {todo.map((t) => (
                  <li key={t.label}>
                    <Link href={t.href} className="flex items-center justify-between py-2.5 text-sm hover:text-accent">
                      <span className="text-brand">{t.label}</span>
                      <span
                        className={`min-w-8 text-center px-2 py-0.5 rounded-full text-xs font-bold ${
                          t.urgent ? "bg-red-600 text-white" : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {t.n}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            {stats.map((s) => (
              <div key={s.label} className="bg-white rounded-2xl border border-line p-4">
                <div className="text-[11px] font-semibold text-brand/60">{s.label}</div>
                <div className="text-xl font-bold text-brand mt-1">{s.value}</div>
              </div>
            ))}
          </section>

          <section className="bg-white rounded-2xl border border-line overflow-hidden">
            <div className="p-5 pb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-brand">Latest bookings</h2>
              <Link href="/admin/bookings" className="text-xs font-semibold text-accent hover:underline">
                All bookings →
              </Link>
            </div>
            {data.recent.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-brand/60">No bookings yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-sand text-[10px] uppercase tracking-wider text-brand/60">
                    <tr>
                      <th className="py-2.5 px-5">Booking</th>
                      <th className="py-2.5 px-3">Guest</th>
                      <th className="py-2.5 px-3">Stay</th>
                      <th className="py-2.5 px-3">Dates</th>
                      <th className="py-2.5 px-3">Amount</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sand">
                    {data.recent.map((b) => (
                      <tr key={b.bookingRef} className="hover:bg-sand/60">
                        <td className="py-2.5 px-5 font-mono font-semibold">
                          <Link href={`/admin/bookings/${encodeURIComponent(b.bookingRef)}`} className="text-brand hover:text-accent">
                            {b.bookingRef}
                          </Link>
                        </td>
                        <td className="py-2.5 px-3 text-brand">{b.guestName || "—"}</td>
                        <td className="py-2.5 px-3 text-brand">
                          {b.propertyTitle || "—"}
                          {b.city && <span className="text-brand/50"> · {b.city}</span>}
                        </td>
                        <td className="py-2.5 px-3 text-brand/80">
                          {b.checkIn || "—"} → {b.checkOut || "—"}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-brand">{inr(b.amountPaise)}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-full border border-line bg-sand font-semibold text-brand">
                            {b.status || "—"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
