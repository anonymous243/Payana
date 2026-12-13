"use client";

import React, { useEffect, useState } from "react";

const inputClass =
  "w-full px-3.5 py-2.5 rounded-xl border border-line bg-white text-sm text-brand focus:outline-none focus:ring-2 focus:ring-brand/30";

/**
 * Admin: set or change your own sign-in password (used with your authenticator code).
 * Saving needs a fresh authenticator code; other sessions are signed out; the change is audited.
 */
export default function AdminPasswordPage() {
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [stepUp, setStepUp] = useState(false);
  const [totpCode, setTotpCode] = useState("");

  useEffect(() => {
    fetch("/api/admin/auth/password", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setHasPassword(Boolean(d?.hasPassword)))
      .catch(() => setHasPassword(false));
    fetch("/api/auth/me", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setEmail(d?.user?.email || ""))
      .catch(() => {});
  }, []);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth/password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setStepUp(true);
        return;
      }
      if (!res.ok) throw new Error(data.error || "Could not save the password.");
      setDone(true);
      setHasPassword(true);
      setPassword("");
      setConfirm("");
    } catch (err: any) {
      setError(err.message || "Could not save the password.");
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setDone(false);
    if (password.length < 12) return setError("Admin passwords need at least 12 characters.");
    if (password !== confirm) return setError("The two passwords don't match.");
    void save();
  };

  const submitStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setStepUp(false);
      setTotpCode("");
      await save();
    } catch (err: any) {
      setError(err.message || "Verification failed.");
    }
  };

  return (
    <div className="max-w-lg space-y-6">
      <div>
        <h1 className="text-xl font-bold text-brand">My password</h1>
        <p className="text-xs text-brand/60 mt-1">
          Sign in at /admin/login with your email, this password and your authenticator code. Your authenticator
          code is always required. Saving signs you out everywhere else.
        </p>
      </div>

      <div className="p-6 rounded-2xl border border-line bg-white shadow-xs space-y-4">
        <p className="text-xs font-semibold text-brand">
          {hasPassword === null ? "Loading…" : hasPassword ? "A password is set." : "No password set yet. You sign in with an email code."}
        </p>

        <form onSubmit={submit} className="space-y-3" autoComplete="on">
          <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-brand/70">{hasPassword ? "New password" : "Password"}</span>
            <input
              type="password"
              name="new-password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
              placeholder="At least 12 characters"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-brand/70">Confirm password</span>
            <input
              type="password"
              name="confirm-password"
              autoComplete="new-password"
              maxLength={128}
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={inputClass}
            />
          </label>

          {error && <p className="text-xs text-red-700">{error}</p>}
          {done && <p className="text-xs text-emerald-700 font-semibold">Password saved. Other sessions were signed out.</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold disabled:opacity-50"
            >
              {busy ? "Saving…" : hasPassword ? "Change password" : "Set password"}
            </button>
          </div>
        </form>
      </div>

      {stepUp && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={submitStepUp} className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-line space-y-4">
            <h3 className="text-sm font-bold text-brand">Confirm with your authenticator</h3>
            <p className="text-xs text-brand/70">Changing your password needs a fresh 6-digit code.</p>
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
                  setStepUp(false);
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
                Verify &amp; save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
