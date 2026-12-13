"use client";

import React, { useState } from "react";

const inputClass =
  "w-full px-3 py-2 rounded-xl border border-line bg-white text-xs text-brand focus:outline-none focus:ring-2 focus:ring-emerald-600/30";

/**
 * Admin confirms guest arrival (host payout unlocks 24h later) or reports a no-show
 * (goes to the cancellation review queue; nothing is cancelled or refunded automatically).
 * Uses the same server rules as the host button; admin needs bookings:write + a fresh
 * authenticator code, and the action is audited.
 */
export function AdminCheckInActions({ bookingId, onChanged }: { bookingId: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [noShowOpen, setNoShowOpen] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<null | { action: "check_in" | "no_show"; note?: string }>(null);
  const [totpCode, setTotpCode] = useState("");

  const send = async (action: "check_in" | "no_show", noteText?: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/host/bookings/${encodeURIComponent(bookingId)}/check-in`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "no_show" ? { action, note: noteText || undefined } : { action }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setPending({ action, note: noteText });
        return;
      }
      if (!res.ok) throw new Error(data.error || "Update failed.");
      setPending(null);
      setNoShowOpen(false);
      setMessage(
        action === "check_in"
          ? `Guest arrival confirmed. Host payout unlocks ${
              data.payoutEligibleAt
                ? new Date(data.payoutEligibleAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST"
                : "in 24 hours"
            }.`
          : "No-show reported. The booking is now in the cancellation review queue."
      );
      onChanged();
    } catch (err: any) {
      setError(err.message || "Update failed.");
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const retry = pending;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Verification failed.");
      setTotpCode("");
      setPending(null);
    } catch (err: any) {
      setError(err.message || "Verification failed.");
      setBusy(false);
      return;
    }
    if (retry) await send(retry.action, retry.note);
  };

  return (
    <div className="mt-3 space-y-2">
      {message && <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2">{message}</p>}
      {error && <p className="text-xs text-red-700">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy}
          onClick={() => {
            if (window.confirm("Confirm the guest has arrived? The host payout unlocks 24 hours from now.")) send("check_in");
          }}
          className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-50"
        >
          Guest arrived
        </button>
        <button
          disabled={busy}
          onClick={() => setNoShowOpen((v) => !v)}
          className="px-3 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-bold disabled:opacity-50"
        >
          Report no-show
        </button>
      </div>

      {noShowOpen && (
        <div className="space-y-2">
          <textarea
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={inputClass}
            placeholder="What happened? (optional, e.g. guest unreachable by phone)"
          />
          <button
            disabled={busy}
            onClick={() => send("no_show", note.trim())}
            className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold disabled:opacity-50"
          >
            Send to cancellation review
          </button>
        </div>
      )}

      {pending && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={verifyCode}
            className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-line space-y-4"
          >
            <h3 className="text-sm font-bold text-brand">Confirm with your authenticator</h3>
            <p className="text-xs text-brand/70">This change needs a fresh 6-digit code (valid for 5 minutes).</p>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className={`${inputClass} font-mono tracking-widest text-center`}
              placeholder="000000"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="px-4 py-2 rounded-xl border border-line text-xs font-semibold text-brand"
                onClick={() => {
                  setPending(null);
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
