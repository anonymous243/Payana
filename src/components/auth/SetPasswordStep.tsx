"use client";

import React, { useState } from "react";

/**
 * Shown right after an email-code sign-in: lets the guest/host create (or reset) a password,
 * so next time they sign in with email + password and the browser can fill it in.
 * The hidden username field + autocomplete="new-password" make Chrome/Android offer to save it.
 */
export function SetPasswordStep({
  email,
  setupToken,
  isReset,
  onDone,
}: {
  email: string;
  setupToken: string;
  /** True when the account already had a password (the "forgot password" path). */
  isReset: boolean;
  onDone: () => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 10) {
      setError("Use at least 10 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: password, setupToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Could not save your password. Please try again.");
        return;
      }
      onDone();
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong text-brand placeholder-[#9fb0aa] focus:outline-none focus:border-brand";

  return (
    <form onSubmit={save} className="space-y-4" autoComplete="on">
      <div>
        <h2 className="text-xl font-serif font-bold text-brand">
          {isReset ? "Set a new password" : "Create a password"}
        </h2>
        <p className="text-xs text-muted mt-1">
          {isReset
            ? "Choose a new password for your account. You'll be signed out on other devices."
            : "Next time, sign in with your email and password. Your browser can save it for you."}
        </p>
      </div>

      {error && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium">
          {error}
        </div>
      )}

      {/* Lets the browser store the password against the right email. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />

      <div>
        <label htmlFor="new-password" className="block text-xs font-semibold text-brand-hover mb-1.5">
          New password
        </label>
        <input
          id="new-password"
          name="new-password"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="At least 10 characters"
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="confirm-password" className="block text-xs font-semibold text-brand-hover mb-1.5">
          Confirm password
        </label>
        <input
          id="confirm-password"
          name="confirm-password"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          required
          maxLength={128}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={inputClass}
        />
      </div>
      <label className="flex items-center gap-2 text-xs text-muted">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
        Show password
      </label>

      <button type="submit" disabled={saving} className="btn btn-primary btn-md w-full">
        {saving ? "Saving…" : "Save password & continue"}
      </button>
      <button type="button" onClick={onDone} disabled={saving} className="w-full text-xs font-semibold text-brand hover:underline">
        {isReset ? "Cancel" : "Skip for now"}
      </button>
    </form>
  );
}
