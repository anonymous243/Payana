"use client";

import React, { useState } from "react";

export interface SuspendTarget {
  id: string;
  rawUserId?: string;
  name: string;
  role: string;
  status: string;
}

export interface SuspendResult {
  accountStatus: "ACTIVE" | "SUSPENDED";
  listingsChanged: number;
  openBookings: { asGuest: number; asHost: number };
}

const inputClass =
  "w-full px-3 py-2 rounded-xl border border-line bg-white text-xs text-brand focus:outline-none focus:ring-2 focus:ring-emerald-600/30";

/**
 * Suspend or reinstate a host/guest account. Super admin only, needs a fresh
 * authenticator code; every change is audited with the reason.
 */
export function UserSuspendModal({
  user,
  onClose,
  onDone,
}: {
  user: SuspendTarget;
  onClose: () => void;
  onDone: (result: SuspendResult) => void;
}) {
  const suspending = user.status !== "Suspended";
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");

  const send = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(user.rawUserId || user.id)}/status`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: suspending ? "suspend" : "reinstate", reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setNeedsCode(true);
        return;
      }
      if (!res.ok) throw new Error(data.error || "Update failed.");
      onDone(data as SuspendResult);
    } catch (err: any) {
      setError(err.message || "Update failed.");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) {
      setError("Give a short reason (at least 5 characters). It goes in the audit log.");
      return;
    }
    await send();
  };

  const verifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setNeedsCode(false);
      setTotpCode("");
    } catch (err: any) {
      setError(err.message || "Verification failed.");
      setBusy(false);
      return;
    }
    await send();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
      {needsCode ? (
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
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="px-4 py-2 rounded-xl border border-line text-xs font-semibold text-brand"
              onClick={onClose}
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
      ) : (
        <form
          onSubmit={submit}
          className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-line space-y-4"
        >
          <h3 className="text-sm font-bold text-brand">
            {suspending ? "Suspend" : "Reinstate"} {user.role === "host" ? "host" : "guest"}: {user.name}
          </h3>
          {suspending ? (
            <ul className="text-xs text-brand/75 list-disc pl-4 space-y-1">
              <li>They are signed out everywhere and cannot log in.</li>
              {user.role === "host" && <li>All their listings are taken off the site.</li>}
              <li>Existing bookings are not cancelled. You will see how many need a decision.</li>
            </ul>
          ) : (
            <ul className="text-xs text-brand/75 list-disc pl-4 space-y-1">
              <li>They can log in again.</li>
              {user.role === "host" && <li>Their listings go back to the status they had before.</li>}
            </ul>
          )}
          <label className="space-y-1 block">
            <span className="text-[11px] font-semibold text-brand/70">Reason (audit log, required)</span>
            <textarea
              autoFocus
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={inputClass}
              placeholder={suspending ? "e.g. Fake listing photos reported by guests" : "e.g. Issue resolved after call"}
            />
          </label>
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="px-4 py-2 rounded-xl border border-line text-xs font-semibold text-brand"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`px-4 py-2 rounded-xl text-white text-xs font-bold disabled:opacity-50 ${
                suspending ? "bg-red-700 hover:bg-red-800" : "bg-emerald-700 hover:bg-emerald-800"
              }`}
            >
              {busy ? "Working…" : suspending ? "Suspend account" : "Reinstate account"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
