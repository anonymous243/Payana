"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";

/** Payment problems queue: bookings where the money and the booking disagree, and payments with no booking. */

type Refund = { id: string; amountPaise: number; status: string; createdBy: string | null; razorpayRefundId: string | null; createdAt: string | null };
type Problem = {
  kind: string;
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
  refunds: Refund[];
  canCancel: boolean;
  canKeep: boolean;
};
type Orphan = { eventId: string; paymentId: string | null; orderId: string | null; amountPaise: number; at: string | null };

const KIND: Record<string, { label: string; tone: string; help: string }> = {
  UNDERPAID: {
    label: "Paid too little",
    tone: "bg-red-50 text-red-800 border-red-200",
    help: "Razorpay received less than the booking total, so the booking was not confirmed. Refund what was received, then close it as cancelled.",
  },
  CURRENCY: {
    label: "Wrong currency",
    tone: "bg-red-50 text-red-800 border-red-200",
    help: "The payment was not in INR. Refund it, then close the booking as cancelled.",
  },
  OVERPAID: {
    label: "Paid too much",
    tone: "bg-amber-50 text-amber-800 border-amber-200",
    help: "The booking is confirmed. The extra was queued for refund automatically. Check the refund below, then mark it resolved. Do not refund the extra again.",
  },
  LATE_NO_ROOM: {
    label: "Paid late, no room",
    tone: "bg-red-50 text-red-800 border-red-200",
    help: "The guest paid after the hold expired and the dates were taken. Refund the full amount, then close it as cancelled.",
  },
  REVIEW: {
    label: "Needs review",
    tone: "bg-amber-50 text-amber-800 border-amber-200",
    help: "Flagged for a payment check. Look at the booking page and refunds, then resolve.",
  },
  REFUND_FAILED: {
    label: "Refund failed",
    tone: "bg-red-50 text-red-800 border-red-200",
    help: "Razorpay refused a refund. Fix the cause (see Razorpay dashboard) and refund again. Failed refunds do not count against the limit.",
  },
  REFUND_STUCK: {
    label: "Refund waiting",
    tone: "bg-amber-50 text-amber-800 border-amber-200",
    help: "A refund has been pending for over an hour. The refund job retries every 10 minutes; check it is running in System Health.",
  },
};

const inr = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (v: string | null) =>
  v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";

export default function PaymentProblemsPage() {
  const [problems, setProblems] = useState<Problem[]>([]);
  const [orphans, setOrphans] = useState<Orphan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [refundInr, setRefundInr] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [retry, setRetry] = useState<null | (() => Promise<void>)>(null);
  const [code, setCode] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/finance/payment-problems", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load payment problems.");
      setProblems(data.problems || []);
      setOrphans(data.orphanPayments || []);
    } catch (e: any) {
      setError(e.message || "Could not load payment problems.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const act = (p: Problem, action: "refund" | "cancel" | "keep") => {
    if (reason.trim().length < 5) {
      setMessage({ tone: "err", text: "Write a short reason first (it goes in the audit log)." });
      return;
    }
    let amountPaise: number | undefined;
    if (action === "refund") {
      const r = Number(refundInr);
      if (!Number.isFinite(r) || r <= 0) {
        setMessage({ tone: "err", text: "Enter the refund amount in rupees." });
        return;
      }
      amountPaise = Math.round(r * 100);
      if (amountPaise > p.refundableLeftPaise) {
        setMessage({ tone: "err", text: `Only ${inr(p.refundableLeftPaise)} is left to refund on this booking.` });
        return;
      }
      if (!window.confirm(`Refund ${inr(amountPaise)} to the guest for ${p.bookingRef}?`)) return;
    } else if (action === "cancel") {
      if (!window.confirm(`Close ${p.bookingRef} as cancelled and release its nights?`)) return;
    } else if (!window.confirm(`Mark ${p.bookingRef} resolved and keep the booking?`)) return;

    const run = async () => {
      setBusy(true);
      setMessage(null);
      try {
        const res = await fetch("/api/admin/finance/payment-problems/action", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookingRef: p.bookingRef, action, amountPaise, reason: reason.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
          setRetry(() => run);
          return;
        }
        if (!res.ok) throw new Error(data.error || "Action failed.");
        setMessage({ tone: "ok", text: data.message || "Done." });
        setRefundInr("");
        setReason("");
        await load();
      } catch (e: any) {
        setMessage({ tone: "err", text: e.message || "Action failed." });
      } finally {
        setBusy(false);
      }
    };
    return run();
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    const again = retry;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Verification failed.");
      setRetry(null);
      setCode("");
    } catch (err: any) {
      setMessage({ tone: "err", text: err.message || "Verification failed." });
      setBusy(false);
      return;
    }
    setBusy(false);
    if (again) await again();
  };

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="bg-white p-6 rounded-2xl border border-line">
        <h1 className="text-2xl font-serif font-bold text-brand">Payment problems</h1>
        <p className="text-xs text-brand/60 mt-1">
          Bookings where what Razorpay received does not match the booking, refunds that failed, and payments with no booking.
          Every action needs your authenticator code and a reason.
        </p>
      </div>

      {message && (
        <p
          className={`p-3 rounded-xl border text-sm ${
            message.tone === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          {message.text}
        </p>
      )}

      {error ? (
        <p className="p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</p>
      ) : loading ? (
        <p className="text-sm text-brand/60">Loading…</p>
      ) : problems.length === 0 ? (
        <p className="p-10 bg-white rounded-2xl border border-line text-center text-sm text-brand/60">
          No payment problems right now.
        </p>
      ) : (
        <div className="space-y-3">
          {problems.map((p) => {
            const k = KIND[p.kind] || KIND.REVIEW;
            const isOpen = open === p.bookingId;
            return (
              <div key={p.bookingId} className="bg-white rounded-2xl border border-line overflow-hidden">
                <button
                  onClick={() => {
                    setOpen(isOpen ? null : p.bookingId);
                    setMessage(null);
                    setRefundInr("");
                    setReason("");
                  }}
                  className="w-full p-4 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-sand/60"
                >
                  <div className="flex items-center gap-3">
                    <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${k.tone}`}>{k.label}</span>
                    <div>
                      <div className="font-mono font-bold text-sm text-brand">{p.bookingRef}</div>
                      <div className="text-xs text-brand/60">
                        {p.guestName || "Guest"} · {p.propertyTitle || "—"} · {p.checkIn || "—"} → {p.checkOut || "—"}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-right text-brand">
                    <div>
                      Total <strong>{inr(p.totalPaise)}</strong> · Paid <strong>{inr(p.paidPaise)}</strong>
                    </div>
                    <div className="text-brand/60">Refunded / refunding {inr(p.activeRefundPaise)}</div>
                  </div>
                </button>

                {isOpen && (
                  <div className="border-t border-line p-4 space-y-4 text-sm">
                    <p className="text-xs p-3 rounded-xl bg-sand border border-line text-brand">{k.help}</p>
                    {p.reason && <p className="text-xs text-brand/70">System note: {p.reason}</p>}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div>Status: <strong>{p.status || "—"}</strong></div>
                      <div>Extra paid: <strong>{inr(p.excessPaise)}</strong></div>
                      <div>Left to refund: <strong>{inr(p.refundableLeftPaise)}</strong></div>
                      <div>Updated: {when(p.updatedAt)}</div>
                      <div className="col-span-2 font-mono break-all">Payment: {p.paymentId || "—"}</div>
                      <div className="col-span-2 font-mono break-all">Order: {p.orderId || "—"}</div>
                    </div>

                    <div>
                      <div className="text-xs font-bold text-brand mb-1">Refunds</div>
                      {p.refunds.length === 0 ? (
                        <p className="text-xs text-brand/60">None yet.</p>
                      ) : (
                        <ul className="text-xs space-y-1">
                          {p.refunds.map((r) => (
                            <li key={r.id} className="flex flex-wrap gap-3">
                              <strong>{inr(r.amountPaise)}</strong>
                              <span className={r.status === "FAILED" ? "text-red-700" : r.status === "REFUNDED" ? "text-emerald-700" : "text-amber-700"}>
                                {r.status}
                              </span>
                              <span className="text-brand/60">{r.createdBy || "—"}</span>
                              <span className="text-brand/60">{when(r.createdAt)}</span>
                              {r.razorpayRefundId && <span className="font-mono text-brand/60">{r.razorpayRefundId}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <label className="block text-xs font-bold text-brand">
                      Reason (audit log)
                      <input
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={500}
                        className="mt-1 w-full px-3 py-2 rounded-xl border border-line bg-white text-sm font-normal"
                        placeholder="e.g. Checked Razorpay: ₹4,000 received for a ₹4,200 booking"
                      />
                    </label>

                    <div className="flex flex-wrap items-end gap-2">
                      {p.refundableLeftPaise > 0 && (
                        <>
                          <label className="text-xs font-bold text-brand">
                            Refund (₹)
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={refundInr}
                              onChange={(e) => setRefundInr(e.target.value)}
                              className="mt-1 block w-36 px-3 py-2 rounded-xl border border-line bg-white text-sm font-normal"
                              placeholder={(p.refundableLeftPaise / 100).toFixed(2)}
                            />
                          </label>
                          <button
                            disabled={busy}
                            onClick={() => act(p, "refund")}
                            className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold disabled:opacity-50"
                          >
                            Refund
                          </button>
                        </>
                      )}
                      <button
                        disabled={busy || !p.canCancel}
                        title={p.canCancel ? "" : "Only for unconfirmed bookings, after everything paid is refunded"}
                        onClick={() => act(p, "cancel")}
                        className="px-4 py-2 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold disabled:opacity-40"
                      >
                        Close as cancelled
                      </button>
                      <button
                        disabled={busy || !p.canKeep}
                        title={p.canKeep ? "" : "Only for confirmed bookings whose extra amount is refunded"}
                        onClick={() => act(p, "keep")}
                        className="px-4 py-2 rounded-xl bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-xs font-bold disabled:opacity-40"
                      >
                        Mark resolved (keep booking)
                      </button>
                      <Link
                        href={`/admin/bookings/${encodeURIComponent(p.bookingRef)}`}
                        className="ml-auto text-xs font-semibold text-accent hover:underline"
                      >
                        Open booking →
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-line p-5">
        <h2 className="text-sm font-bold text-brand">Payments with no booking (last 90 days)</h2>
        <p className="text-xs text-brand/60 mt-1">
          Razorpay says these were paid, but no booking has the order id. Find the guest in the Razorpay dashboard and refund it there.
        </p>
        {orphans.length === 0 ? (
          <p className="text-xs text-brand/60 mt-3">None.</p>
        ) : (
          <ul className="mt-3 text-xs space-y-1">
            {orphans.map((o) => (
              <li key={o.eventId} className="flex flex-wrap gap-3 font-mono">
                <strong className="font-sans">{inr(o.amountPaise)}</strong>
                <span>pay: {o.paymentId || "—"}</span>
                <span>order: {o.orderId || "—"}</span>
                <span className="font-sans text-brand/60">{when(o.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {retry && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={verify} className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-line space-y-4">
            <h3 className="text-sm font-bold text-brand">Confirm with your authenticator</h3>
            <p className="text-xs text-brand/70">Money actions need a fresh 6-digit code (valid for 5 minutes).</p>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="w-full px-3 py-2 rounded-xl border border-line text-center font-mono tracking-widest"
              placeholder="000000"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRetry(null);
                  setCode("");
                }}
                className="px-4 py-2 rounded-xl border border-line text-xs font-semibold"
              >
                Cancel
              </button>
              <button type="submit" disabled={busy || code.length !== 6} className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold disabled:opacity-50">
                Verify
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
