"use client";

import React, { useState } from "react";
import Link from "next/link";

export interface BookingActionsInput {
  bookingRef: string;
  status: string;
  refundRequired: boolean;
  paymentReviewRequired: boolean;
  refundReason: string | null;
  cancellationStatus: string | null;
  cancellationReason: string | null;
  totalAmountInr: number;
  totalPaidInr: number;
}

const inputClass = "mt-1 w-full px-3 py-2 rounded-xl border bg-white text-xs";
const DISPUTE_STATUS = "Escrow Frozen / Dispute Raised";

/**
 * Admin actions on one booking (moved here from the old bookings-list popup):
 * a link to the payment problems queue, the cancellation-review decision, and freeze / unfreeze payout.
 * Every action needs a fresh authenticator code when the server asks for it.
 */
export function BookingActionsPanel({ b, onChanged }: { b: BookingActionsInput; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [refundInr, setRefundInr] = useState("");
  const [note, setNote] = useState("");
  const [retry, setRetry] = useState<null | (() => Promise<void>)>(null);
  const [totpCode, setTotpCode] = useState("");

  const inReview = b.cancellationStatus === "CANCELLATION_REVIEW";
  const finance = b.refundRequired || b.paymentReviewRequired;

  /** POST and handle "needs authenticator code" by asking for it, then retrying once. */
  const post = (url: string, body: unknown, ok: (data: any) => string) => {
    const run = async () => {
      setBusy(true);
      setMessage(null);
      try {
        const res = await fetch(url, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 403 && (data?.code === "STEP_UP_REQUIRED" || /step-up/i.test(String(data?.error || "")))) {
          setRetry(() => run);
          return;
        }
        if (!res.ok) throw new Error(data.error || "Action failed.");
        setMessage({ tone: "ok", text: ok(data) });
        onChanged();
      } catch (err: any) {
        setMessage({ tone: "err", text: err.message || "Action failed." });
      } finally {
        setBusy(false);
      }
    };
    return run();
  };

  const review = (decision: "settle" | "decline") => {
    if (!note.trim()) {
      setMessage({ tone: "err", text: "Add a reason first. It goes in the audit log." });
      return;
    }
    if (decision === "settle") {
      const rupees = Number(refundInr);
      if (refundInr === "" || !Number.isFinite(rupees) || rupees < 0) {
        setMessage({ tone: "err", text: "Enter the refund amount in rupees (0 or more)." });
        return;
      }
      return post(
        `/api/admin/bookings/${encodeURIComponent(b.bookingRef)}/cancel-override`,
        { reason: note.trim(), refund_amount_paise: Math.round(rupees * 100) },
        (d) => d.message || "Booking cancelled and refund recorded."
      );
    }
    return post(
      `/api/admin/bookings/${encodeURIComponent(b.bookingRef)}/cancellation-review`,
      { action: "decline", reason: note.trim() },
      () => "Cancellation request declined. The booking stays active."
    );
  };

  const escrow = (action: "freeze_escrow" | "unfreeze_escrow") =>
    post(
      "/api/admin/escrow/action",
      { bookingId: b.bookingRef, action, note: "From the admin booking page" },
      (d) => d.message || (action === "freeze_escrow" ? "Payout frozen." : "Payout unfrozen.")
    );

  const verifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const again = retry;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Verification failed.");
      setRetry(null);
      setTotpCode("");
    } catch (err: any) {
      setMessage({ tone: "err", text: err.message || "Verification failed." });
      setBusy(false);
      return;
    }
    setBusy(false);
    if (again) await again();
  };

  return (
    <div className="bg-white rounded-2xl border border-line p-4 space-y-4 text-xs">
      <h2 className="text-sm font-bold text-brand">Actions</h2>

      {message && (
        <p
          className={`p-2 rounded-lg border ${
            message.tone === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          {message.text}
        </p>
      )}

      {finance && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-300 space-y-2">
          <div className="font-bold text-rose-950">Payment problem</div>
          <p className="text-rose-900 text-[11px] leading-relaxed">
            {b.refundReason || "The amount received does not match this booking."} Refunds and closing it are done from
            the payment problems queue, which shows refunds already made so nothing is refunded twice.
          </p>
          <Link href="/admin/finance/payment-problems" className="inline-block text-xs font-bold text-rose-800 hover:underline">
            Open payment problems →
          </Link>
        </div>
      )}

      {inReview && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 space-y-3">
          <div className="font-bold text-amber-950">Cancellation request waiting for review</div>
          <p className="text-amber-900 text-[11px] leading-relaxed">
            {b.cancellationReason === "PAYOUT_ALREADY_IN_BATCH"
              ? "The host payout is already in a bank batch or paid. Put the payout on hold in Finance (or reject its batch) before cancelling."
              : b.cancellationReason === "LEGACY_BOOKING_NO_SNAPSHOT"
              ? "This booking has no saved cancellation policy, so the refund must be decided by hand. The rooms stay blocked until you settle or decline."
              : b.cancellationReason || "Needs a manual decision."}
          </p>
          <label className="block font-bold text-amber-950">
            Refund to guest (₹), paid ₹{b.totalPaidInr.toLocaleString("en-IN")}
            <input
              type="number"
              min={0}
              step="0.01"
              value={refundInr}
              onChange={(e) => setRefundInr(e.target.value)}
              className={`${inputClass} border-amber-300`}
              placeholder="Amount in rupees (capped at what was paid)"
            />
          </label>
          <label className="block font-bold text-amber-950">
            Reason (audit log)
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={`${inputClass} border-amber-300`}
              placeholder="e.g. Guest cancelled 10 days before check-in"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              disabled={busy}
              onClick={() => review("settle")}
              className="px-3 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-bold disabled:opacity-50"
            >
              Cancel &amp; refund
            </button>
            <button
              disabled={busy}
              onClick={() => review("decline")}
              className="px-3 py-2 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl font-bold disabled:opacity-50"
            >
              Decline request
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {b.status === DISPUTE_STATUS ? (
          <button
            disabled={busy}
            onClick={() => escrow("unfreeze_escrow")}
            className="px-3 py-2 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-xl font-bold disabled:opacity-50"
          >
            Unfreeze payout (issue resolved)
          </button>
        ) : (
          <button
            disabled={busy}
            onClick={() => {
              if (window.confirm("Freeze the host payout for this booking while an issue is checked?")) escrow("freeze_escrow");
            }}
            className="px-3 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-xl font-bold disabled:opacity-50"
          >
            Freeze payout (report issue)
          </button>
        )}
        <span className="text-[11px] text-brand/60">Host payouts are paid from Finance → Host payouts.</span>
      </div>

      {retry && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={verifyCode}
            className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-line space-y-4"
          >
            <h3 className="text-sm font-bold text-brand">Confirm with your authenticator</h3>
            <p className="text-xs text-brand/70">This action needs a fresh 6-digit code (valid for 5 minutes).</p>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="w-full px-3 py-2 rounded-xl border border-line bg-white text-xs text-brand font-mono tracking-widest text-center"
              placeholder="000000"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="px-4 py-2 rounded-xl border border-line text-xs font-semibold text-brand"
                onClick={() => {
                  setRetry(null);
                  setTotpCode("");
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || totpCode.length !== 6}
                className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
              >
                Verify
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
