"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowRightIcon,
  KeyIcon,
  ExternalLinkIcon,
  AlertTriangleIcon,
} from "@/components/icons";

export default function AdminLoginPage() {
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  // Password + authenticator is the normal way in; the email code is for first sign-in
  // (before an authenticator or password exists) and for "forgot password".
  const [method, setMethod] = useState<"password" | "code">("password");
  const [totp, setTotp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Send Email OTP
  const handleSendOtp = async () => {
    if (!email || !email.includes("@")) {
      setError("Please enter a valid administrator email address.");
      return;
    }
    setError(null);
    setInfoMessage(null);
    setIsSendingOtp(true);

    try {
      const res = await fetch("/api/admin/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });

      let data: any = {};
      try {
        const text = await res.text();
        data = text ? JSON.parse(text) : {};
      } catch {
        data = {};
      }

      if (!res.ok) {
        throw new Error(data.error || `Failed to send OTP (HTTP ${res.status}).`);
      }

      setOtpSent(true);
      setInfoMessage(data.message || `✓ Verification code dispatched to ${email}. Valid for 10 minutes.`);
      setTimeout(() => setInfoMessage(null), 8000);
    } catch (err: any) {
      setError(err.message || "Failed to dispatch verification code.");
    } finally {
      setIsSendingOtp(false);
    }
  };

  // Submit Admin Credentials (Email OTP + Optional/Required TOTP)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          method === "password"
            ? { email: email.trim().toLowerCase(), password, totp: totp.trim() }
            : { email: email.trim().toLowerCase(), otp: otp.trim(), totp: totp.trim() }
        ),
      });

      let data: any = {};
      try {
        const text = await res.text();
        data = text ? JSON.parse(text) : {};
      } catch {
        data = {};
      }

      if (!res.ok) {
        if (data.requiresMfa) {
          setError("TOTP Authenticator code is required. Please enter the 6-digit code from your authenticator app.");
          return;
        }
        const message = data.hint
          ? `${data.error} (${data.hint})`
          : (data.error || `Authentication failed (HTTP ${res.status}).`);
        throw new Error(message);
      }

      setSuccess(true);
      const destination = data.redirect || (data.requiresMfaEnrollment ? "/admin/auth/mfa/setup" : "/admin");
      setTimeout(() => {
        window.location.href = destination;
      }, 400);
    } catch (err: any) {
      setError(err.message || "Authentication service encountered an unexpected error.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-brand text-white flex flex-col justify-between font-sans relative overflow-x-hidden overflow-y-auto">
      {/* FLOATING TOP NOTIFICATION OUTSIDE THE FORM */}
      {infoMessage && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-5 py-3 rounded-full bg-brand/95 border border-emerald-500/50 shadow-2xl backdrop-blur-md text-xs font-semibold text-emerald-200 animate-in fade-in slide-in-from-top-4 duration-300">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span>{infoMessage}</span>
          <button
            type="button"
            onClick={() => setInfoMessage(null)}
            className="ml-3 text-emerald-400 hover:text-white text-base leading-none transition-colors"
          >
            ×
          </button>
        </div>
      )}

      {/* BACKGROUND DECORATIVE ELEMENTS */}
      <div className="absolute top-0 right-0 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl -mr-20 -mt-20 pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-96 h-96 bg-teal-500/10 rounded-full blur-3xl -ml-20 -mb-20 pointer-events-none" />

      {/* TOP HEADER */}
      <header className="px-6 py-6 flex items-center justify-between z-10">
        <Link href="/" className="flex items-center gap-3 group">
          <img
            src="/images/payana-icon.png"
            alt="Payana Emblem"
            className="w-9 h-9 rounded-xl object-cover border border-accent-soft/40 shadow-sm group-hover:scale-105 transition-transform"
          />
          <div className="flex flex-col">
            <span className="text-sm font-bold text-white tracking-wide">Payana</span>
            <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-accent-soft">
              Internal Operations
            </span>
          </div>
        </Link>

        <Link
          href="/"
          className="text-xs font-semibold text-emerald-200/70 hover:text-white flex items-center gap-1.5 transition-colors"
        >
          <span>Back to Guest Portal</span>
          <ExternalLinkIcon className="w-3.5 h-3.5" />
        </Link>
      </header>

      {/* LOGIN CARD */}
      <main className="flex-1 flex items-center justify-center p-4 z-10">
        <div className="w-full max-w-md bg-brand/90 backdrop-blur-md border border-emerald-800/60 p-8 rounded-3xl shadow-2xl space-y-6">
          <div className="space-y-3 text-center">
            <img
              src="/images/payana-icon.png"
              alt="Payana Security Mark"
              className="w-16 h-16 rounded-2xl mx-auto object-cover border-2 border-accent-soft/60 shadow-xl"
            />
            <h1 className="text-2xl font-serif font-bold text-white pt-1">
              Admin Command Center
            </h1>
            <p className="text-xs text-emerald-200/70">
              Restricted portal for Payana platform operations, escrow management, and dispute resolution.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-950/80 border border-rose-700/60 text-xs text-rose-200 flex items-start gap-2.5">
              <AlertTriangleIcon className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-3.5 rounded-xl bg-emerald-950/80 border border-emerald-500/60 text-xs text-emerald-200 text-center font-bold">
              ✓ Credentials verified. Loading Command Center...
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Admin Email */}
            <div>
              <label className="block text-xs font-bold text-emerald-200 uppercase tracking-wider mb-1.5">
                Admin Email Address
              </label>
              <input
                type="email"
                name="username"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@payana.in"
                className="w-full px-4 py-2.5 rounded-xl bg-brand border border-emerald-800 text-white placeholder-emerald-700/60 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-400/40 focus:border-emerald-400 transition-all"
              />
            </div>

            {method === "password" ? (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="admin-password" className="block text-xs font-bold text-emerald-200 uppercase tracking-wider">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod("code");
                      setError(null);
                    }}
                    className="text-[10px] font-semibold text-accent-soft hover:underline"
                  >
                    Use email code instead
                  </button>
                </div>
                <div className="relative">
                  <KeyIcon className="w-4 h-4 text-emerald-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Your admin password"
                    className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-brand border border-emerald-800 text-white placeholder-emerald-700/60 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-400/40 focus:border-emerald-400 transition-all"
                  />
                </div>
              </div>
            ) : (
            <>
            {/* Email OTP */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-emerald-200 uppercase tracking-wider">
                  Email OTP Code
                </label>
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={isSendingOtp}
                  className="text-[10px] font-semibold text-accent-soft hover:underline disabled:opacity-50"
                >
                  {isSendingOtp ? "Sending..." : otpSent ? "Resend Code" : "Send Login Code"}
                </button>
              </div>
              <div className="relative">
                <KeyIcon className="w-4 h-4 text-emerald-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="Enter 6-digit code from email"
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-brand border border-emerald-800 text-white placeholder-emerald-700/60 text-xs font-mono font-bold tracking-widest focus:outline-none focus:ring-2 focus:ring-emerald-400/40 focus:border-emerald-400 transition-all"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setMethod("password");
                setError(null);
              }}
              className="text-[10px] font-semibold text-accent-soft hover:underline"
            >
              Use password instead
            </button>
            </>
            )}

            {/* TOTP Authenticator Code */}
            <div>
              <label className="block text-xs font-bold text-emerald-200 uppercase tracking-wider mb-1.5">
                TOTP Authenticator Code
                <span className="text-[10px] font-normal text-emerald-400/70 lowercase ml-1.5">(required once enrolled)</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={totp}
                onChange={(e) => setTotp(e.target.value)}
                placeholder="6-digit authenticator app code"
                className="w-full px-4 py-2.5 rounded-xl bg-brand border border-emerald-800 text-white placeholder-emerald-700/60 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-400/40 focus:border-emerald-400 transition-all"
              />
            </div>

            <button
              type="submit"
              disabled={isLoading || success}
              className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-bold text-xs shadow-lg shadow-emerald-950/40 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isLoading ? (
                <span>Verifying Credentials...</span>
              ) : success ? (
                <span>Access Granted ✓</span>
              ) : (
                <>
                  <span>Sign In to Command Center</span>
                  <ArrowRightIcon className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </main>

      {/* FOOTER */}
      <footer className="px-6 py-4 text-center text-[11px] text-emerald-400/50 z-10 border-t border-emerald-950/40">
        Payana Travel Technologies &amp; ZORVAK Studios LLP • Gangawati, Koppal, Karnataka
      </footer>
    </div>
  );
}
