"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  ShieldCheckIcon,
  KeyIcon,
  ArrowRightIcon,
  AlertTriangleIcon,
  ExternalLinkIcon,
} from "@/components/icons";

interface MfaSetupData {
  secretBase32: string;
  otpauthUri: string;
  qrCodeUrl: string;
  recoveryCodes: string[];
  instructions: string;
}

export default function AdminMfaSetupPage() {
  const [data, setData] = useState<MfaSetupData | null>(null);
  const [code, setCode] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  useEffect(() => {
    const fetchSetupData = async () => {
      try {
        const res = await fetch("/api/admin/auth/mfa/setup", {
          method: "GET",
          credentials: "include",
        });

        if (res.status === 401 || res.status === 403) {
          const json = await res.json().catch(() => ({}));
          // If unauthorized or not an admin, send to login
          if (!json.secretBase32) {
            window.location.href = "/admin/login";
            return;
          }
        }

        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || "Failed to initialize MFA setup.");
        }

        setData(json);
      } catch (err: any) {
        setError(err.message || "Failed to load MFA setup parameters.");
      } finally {
        setIsLoading(false);
      }
    };

    fetchSetupData();
  }, []);

  const handleCopyKey = () => {
    if (data?.secretBase32) {
      navigator.clipboard.writeText(data.secretBase32);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    }
  };

  const handleCopyRecoveryCodes = () => {
    if (data?.recoveryCodes) {
      navigator.clipboard.writeText(data.recoveryCodes.join("\n"));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code || code.trim().length !== 6) {
      setError("Please enter a valid 6-digit verification code from your authenticator app.");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const res = await fetch("/api/admin/auth/mfa/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ code: code.trim() }),
      });

      let resData: any = {};
      try {
        const text = await res.text();
        resData = text ? JSON.parse(text) : {};
      } catch {
        resData = {};
      }

      if (!res.ok) {
        throw new Error(resData.error || `MFA verification failed (HTTP ${res.status}).`);
      }

      setSuccess(true);
      setTimeout(() => {
        window.location.href = "/admin";
      }, 700);
    } catch (err: any) {
      setError(err.message || "Failed to verify authenticator code. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-brand text-white flex flex-col justify-between font-sans relative overflow-x-hidden">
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
          href="/admin/login"
          className="text-xs font-semibold text-emerald-200/70 hover:text-white flex items-center gap-1.5 transition-colors"
        >
          <span>Return to Admin Login</span>
          <ExternalLinkIcon className="w-3.5 h-3.5" />
        </Link>
      </header>

      {/* SETUP CARD */}
      <main className="flex-1 flex items-center justify-center p-4 z-10 my-4">
        <div className="w-full max-w-xl bg-brand/95 backdrop-blur-md border border-emerald-800/60 p-6 sm:p-8 rounded-3xl shadow-2xl space-y-6">
          <div className="space-y-2 text-center">
            <div className="inline-flex p-3 rounded-2xl bg-emerald-950/80 border border-accent-soft/40 text-accent-soft mb-1">
              <ShieldCheckIcon className="w-8 h-8" />
            </div>
            <h1 className="text-2xl font-serif font-bold text-white">
              Activate Multi-Factor Authentication
            </h1>
            <p className="text-xs text-emerald-200/70 max-w-md mx-auto">
              Payana platform security policy requires mandatory TOTP enrollment before granting administrator clearance.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-950/80 border border-rose-700/60 text-xs text-rose-200 flex items-start gap-2.5">
              <AlertTriangleIcon className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-4 rounded-xl bg-emerald-950/90 border border-emerald-500/70 text-xs text-emerald-200 text-center font-bold space-y-1">
              <div>✓ Multi-Factor Authentication Activated!</div>
              <div className="text-[11px] text-emerald-400 font-normal">Loading Admin Command Center...</div>
            </div>
          )}

          {isLoading ? (
            <div className="py-16 text-center text-xs text-emerald-300/80 animate-pulse flex flex-col items-center gap-3">
              <div className="w-8 h-8 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
              <span>Generating cryptographic TOTP key and recovery matrix...</span>
            </div>
          ) : data ? (
            <div className="space-y-6">
              {/* STEP 1: SCAN QR CODE */}
              <div className="p-4 rounded-2xl bg-black/30 border border-emerald-900/60 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-accent-soft uppercase tracking-wider">
                  <span className="w-5 h-5 rounded-full bg-accent-soft/20 flex items-center justify-center text-[10px]">1</span>
                  <span>Scan QR Code with Authenticator App</span>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-4 bg-brand p-4 rounded-xl border border-emerald-950/80">
                  <div className="bg-white p-2.5 rounded-xl shrink-0 shadow-lg">
                    <img
                      src={data.qrCodeUrl}
                      alt="TOTP QR Code"
                      className="w-36 h-36 object-contain"
                    />
                  </div>

                  <div className="space-y-2 text-xs text-emerald-200/80 text-center sm:text-left">
                    <p className="text-[11px] leading-relaxed">
                      Scan with Google Authenticator, 1Password, Bitwarden, or Apple Keychain.
                    </p>
                    <div className="space-y-1">
                      <span className="text-[10px] uppercase font-bold text-emerald-400 tracking-wider">Manual Secret Key:</span>
                      <div className="flex items-center gap-2 justify-center sm:justify-start">
                        <code className="bg-black/50 px-2 py-1 rounded text-xs text-amber-300 font-mono font-bold select-all break-all">
                          {data.secretBase32}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyKey}
                          className="text-[10px] text-emerald-300 hover:text-white px-2 py-1 rounded bg-emerald-900/40 border border-emerald-700/60 transition-colors"
                        >
                          {copiedKey ? "Copied ✓" : "Copy"}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* STEP 2: RECOVERY CODES */}
              <div className="p-4 rounded-2xl bg-black/30 border border-emerald-900/60 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold text-accent-soft uppercase tracking-wider">
                    <span className="w-5 h-5 rounded-full bg-accent-soft/20 flex items-center justify-center text-[10px]">2</span>
                    <span>Emergency Recovery Codes</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyRecoveryCodes}
                    className="text-[10px] text-accent-soft hover:text-amber-200 font-semibold transition-colors"
                  >
                    {copiedCodes ? "✓ All Copied" : "Copy All Codes"}
                  </button>
                </div>

                <p className="text-[11px] text-emerald-300/70">
                  Save these 8 one-time codes in a password manager. They allow account recovery if your authenticator device is lost.
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-brand p-3 rounded-xl border border-emerald-950/80">
                  {data.recoveryCodes.map((codeStr, idx) => (
                    <div
                      key={idx}
                      className="font-mono text-[11px] text-center py-1.5 px-2 bg-black/40 rounded border border-emerald-900/40 text-emerald-200 select-all"
                    >
                      {codeStr}
                    </div>
                  ))}
                </div>
              </div>

              {/* STEP 3: VERIFY AND ACTIVATE */}
              <form onSubmit={handleVerify} className="p-4 rounded-2xl bg-black/30 border border-emerald-900/60 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-accent-soft uppercase tracking-wider">
                  <span className="w-5 h-5 rounded-full bg-accent-soft/20 flex items-center justify-center text-[10px]">3</span>
                  <span>Enter 6-Digit App Code to Activate</span>
                </div>

                <div className="relative">
                  <KeyIcon className="w-5 h-5 text-emerald-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    maxLength={6}
                    autoFocus
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="w-full pl-11 pr-4 py-3 rounded-xl bg-brand border border-emerald-800 text-white placeholder-emerald-800 text-lg font-mono font-bold tracking-[0.5em] text-center focus:outline-none focus:ring-2 focus:ring-accent-soft/50 focus:border-accent-soft transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || success || code.length !== 6}
                  className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-bold text-xs shadow-lg shadow-emerald-950/40 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <span>Verifying Code & Activating MFA...</span>
                  ) : success ? (
                    <span>MFA Activated ✓</span>
                  ) : (
                    <>
                      <span>Activate & Enter Command Center</span>
                      <ArrowRightIcon className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </div>
          ) : null}
        </div>
      </main>

      {/* FOOTER */}
      <footer className="px-6 py-4 text-center text-[11px] text-emerald-400/50 z-10 border-t border-emerald-950/40">
        Payana Travel Technologies &amp; ZORVAK Studios LLP • Gangawati, Koppal, Karnataka
      </footer>
    </div>
  );
}
