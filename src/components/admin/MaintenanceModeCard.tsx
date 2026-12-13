"use client";

import React, { useCallback, useEffect, useState } from "react";

type State = {
  paused: boolean;
  message: string | null;
  defaultMessage: string;
  pausedAt: string | null;
  pausedBy: string | null;
};

const inputClass =
  "w-full px-3 py-2 rounded-xl border border-line bg-white text-xs text-brand focus:outline-none focus:ring-2 focus:ring-emerald-600/30";

/**
 * Maintenance mode control: pause / resume new bookings.
 * Needs settings:manage and a fresh authenticator code (step-up); every change is audited.
 */
export function MaintenanceModeCard({ onToast }: { onToast: (msg: string) => void }) {
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState<null | (() => Promise<void>)>(null);
  const [totpCode, setTotpCode] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/maintenance", { credentials: "include", cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load maintenance state.");
      setState(data);
      setMessage(data.message || "");
      setLoadError(null);
    } catch (err: any) {
      setLoadError(err.message || "Could not load maintenance state.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async (paused: boolean) => {
    setError(null);
    if (reason.trim().length < 5) {
      setError("Give a short reason (at least 5 characters). It goes in the audit log.");
      return;
    }
    if (paused && !window.confirm("Pause ALL new bookings on payana.in now? Guests will see a notice.")) return;

    const run = async () => {
      setBusy(true);
      try {
        const res = await fetch("/api/admin/maintenance", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paused, reason: reason.trim(), message: message.trim() || undefined }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
          setStepUp(() => run);
          return;
        }
        if (!res.ok) throw new Error(data.error || "Update failed.");
        setState(data);
        setReason("");
        onToast(paused ? "New bookings paused." : "New bookings resumed.");
      } catch (err: any) {
        setError(err.message || "Update failed.");
      } finally {
        setBusy(false);
      }
    };
    await run();
  };

  const submitStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const retry = stepUp;
    try {
      const res = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Verification failed.");
      setStepUp(null);
      setTotpCode("");
      if (retry) await retry();
    } catch (err: any) {
      setError(err.message || "Verification failed.");
    }
  };

  const paused = state?.paused === true;

  return (
    <div
      className={`p-6 rounded-2xl border shadow-xs space-y-4 ${
        paused ? "bg-amber-50 border-amber-300" : "bg-white border-line"
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-brand">Maintenance mode: pause new bookings</h2>
          <p className="text-xs text-brand/60 mt-1">
            Stops new checkouts and holds. Payments already in progress still confirm. Browsing, cancellations,
            refunds and host/admin tools keep working.
          </p>
        </div>
        <span
          className={`self-start sm:self-auto px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide ${
            paused ? "bg-amber-500 text-white" : "bg-emerald-100 text-emerald-800"
          }`}
        >
          {state ? (paused ? "Bookings paused" : "Bookings open") : "Loading…"}
        </span>
      </div>

      {loadError && <p className="text-xs text-red-700">{loadError}</p>}

      {paused && state && (
        <p className="text-xs text-brand/70">
          Paused {state.pausedAt ? `at ${new Date(state.pausedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST` : ""}
          {state.pausedBy ? ` by ${state.pausedBy}` : ""}.
        </p>
      )}

      {state && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 block">
            <span className="text-[11px] font-semibold text-brand/70">Message guests see (optional)</span>
            <input
              className={inputClass}
              maxLength={280}
              value={message}
              disabled={paused}
              placeholder={state.defaultMessage}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <label className="space-y-1 block">
            <span className="text-[11px] font-semibold text-brand/70">Reason (audit log, required)</span>
            <input
              className={inputClass}
              maxLength={500}
              value={reason}
              placeholder={paused ? "e.g. Payment issue fixed" : "e.g. Razorpay outage"}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </div>
      )}

      {error && <p className="text-xs text-red-700">{error}</p>}

      {state && (
        <div className="flex justify-end">
          {paused ? (
            <button
              disabled={busy}
              onClick={() => submit(false)}
              className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {busy ? "Working…" : "Resume bookings"}
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() => submit(true)}
              className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {busy ? "Working…" : "Pause new bookings"}
            </button>
          )}
        </div>
      )}

      {stepUp && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={submitStepUp}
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
                  setStepUp(null);
                  setTotpCode("");
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={totpCode.length !== 6}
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
