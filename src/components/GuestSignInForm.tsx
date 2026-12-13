"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { CheckIcon } from "./icons";
import { useI18n } from "@/lib/i18n";
import { TurnstileWidget } from "./TurnstileWidget";
import { SetPasswordStep } from "./auth/SetPasswordStep";

type Mode = "signin" | "signup";
type Step = "input" | "otp" | "finish" | "setpassword" | "success";

/**
 * Guest sign-in and sign-up, shared by the /login page and the sign-in popup.
 *  - Sign in: email + password (browser autofill), or an email code instead / "forgot password".
 *  - Sign up: name + email -> code -> account created -> create a password (skippable).
 *  - After any email-code sign-in without a password, we offer to create one.
 *  If the email has no account, the server says so only AFTER the code is verified
 *  (so nobody can probe which emails are registered), and we ask for the name.
 * Signed-in state lives only in the server session cookie; nothing goes to localStorage.
 */
export function GuestSignInForm({
  onSignedIn,
  headingLevel = "h2",
  initialMode = "signin",
}: {
  /** Called with the signed-in user's role, so hosts can be sent to their dashboard. */
  onSignedIn: (user: { role: string }) => void;
  headingLevel?: "h1" | "h2";
  initialMode?: Mode;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<Step>("input");
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [signupToken, setSignupToken] = useState("");
  // Password sign-in is the default for "Sign in"; the code flow is the fallback.
  const [usePassword, setUsePassword] = useState(true);
  const [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false);
  const [setupToken, setSetupToken] = useState("");
  const [hadPassword, setHadPassword] = useState(false);
  const [pendingRole, setPendingRole] = useState("guest");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const Heading = headingLevel;
  // "Continue with Google" shows only when the server has Google sign-in switched on.
  const [googleEnabled, setGoogleEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/auth/providers", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => active && setGoogleEnabled(d?.google === true))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const switchMode = (m: Mode) => {
    setMode(m);
    setErrorMessage("");
    setNotice("");
    setForgot(false);
    setUsePassword(true);
  };

  /** After an email-code sign-in: offer to create (or, after "forgot password", reset) a password. */
  const afterCodeSignIn = (role: string, data: any) => {
    if (typeof data?.passwordSetupToken === "string" && (!data.hasPassword || forgot)) {
      setSetupToken(data.passwordSetupToken);
      setHadPassword(Boolean(data.hasPassword));
      setPendingRole(role);
      setStep("setpassword");
      return;
    }
    signedIn(role);
  };

  const signInWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const res = await fetch("/api/auth/login-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, role: "guest" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(typeof data.error === "string" ? data.error : "Incorrect email or password.");
        return;
      }
      setPassword("");
      signedIn(data.user?.role === "host" ? "host" : "guest");
    } catch {
      setErrorMessage("Network error. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const signedIn = (role: string) => {
    setStep("success");
    try {
      localStorage.removeItem("payana_guest_user"); // left over from older versions of the site
    } catch {}
    window.dispatchEvent(new Event("payana_guest_auth_changed"));
    setTimeout(() => onSignedIn({ role }), 900);
  };

  const requestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email) return;
    if (mode === "signup" && name.trim().length < 2) {
      setErrorMessage("Please enter your name.");
      return;
    }
    setLoading(true);
    setErrorMessage("");
    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: email,
          role: "guest",
          website: honeypot || undefined,
          turnstileToken: turnstileToken || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(typeof data.error === "string" ? data.error : "We couldn't send the code. Please try again.");
      } else {
        setOtp(["", "", "", "", "", ""]);
        setStep("otp");
      }
    } catch {
      setErrorMessage("Network error. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const setDigit = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (digits.length > 1) {
      // Pasting the whole code fills every box.
      const filled = digits.slice(0, 6).split("");
      setOtp([...filled, ...Array(6 - filled.length).fill("")]);
      document.getElementById(`guest-otp-${Math.min(filled.length, 5)}`)?.focus();
      return;
    }
    const next = [...otp];
    next[index] = digits;
    setOtp(next);
    if (digits && index < 5) document.getElementById(`guest-otp-${index + 1}`)?.focus();
  };

  const onOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otp[index] && index > 0) {
      document.getElementById(`guest-otp-${index - 1}`)?.focus();
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = otp.join("");
    if (code.length < 6) {
      setErrorMessage("Please enter all 6 digits of the code.");
      return;
    }
    setLoading(true);
    setErrorMessage("");
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: email,
          code,
          role: "guest",
          name: mode === "signup" ? name.trim() : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(typeof data.error === "string" ? data.error : "That code didn't work. Please try again.");
        return;
      }
      if (data.needsSignup && typeof data.signupToken === "string") {
        setSignupToken(data.signupToken);
        setNotice("We couldn't find an account for this email. Add your name to finish signing up.");
        setStep("finish");
        return;
      }
      afterCodeSignIn(data.user?.role === "host" ? "host" : "guest", data);
    } catch {
      setErrorMessage("Network error. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const finishSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setErrorMessage("Please enter your name.");
      return;
    }
    setLoading(true);
    setErrorMessage("");
    try {
      const res = await fetch("/api/auth/complete-signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signupToken, name: name.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "SIGNUP_EXPIRED") {
          setStep("input");
          setNotice("");
        }
        setErrorMessage(typeof data.error === "string" ? data.error : "Could not finish signing up. Please try again.");
        return;
      }
      afterCodeSignIn("guest", data); // complete-signup only ever creates guests
    } catch {
      setErrorMessage("Network error. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const nameField = (id: string) => (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-brand-hover mb-1.5">
        Your full name
      </label>
      <input
        id={id}
        type="text"
        required
        autoComplete="name"
        maxLength={80}
        placeholder="As on your ID, e.g. Priya Sharma"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong text-brand placeholder-[#9fb0aa] focus:outline-none focus:border-brand"
      />
    </div>
  );

  return (
    <div>
      {errorMessage && (
        <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium">
          {errorMessage}
        </div>
      )}

      {step === "input" && (
        <div className="space-y-5">
          {/* Payana emblem, same as the host sign-in page */}
          <div className="flex justify-center">
            <div className="w-14 h-14 rounded-2xl bg-brand p-2 flex items-center justify-center border border-accent-soft/30 shadow-md">
              <Image
                src="/images/payana-icon.png"
                alt="Payana"
                width={40}
                height={40}
                priority
                className="w-full h-full object-contain rounded-xl"
              />
            </div>
          </div>

          <div className="text-center">
            <Heading className="text-2xl font-serif font-bold text-brand">
              {mode === "signin" ? "Welcome back" : "Create your Payana account"}
            </Heading>
            <p className="text-sm text-muted mt-2">
              {mode === "signin" ? "New to Payana? " : "Already have an account? "}
              <button
                type="button"
                onClick={() => switchMode(mode === "signin" ? "signup" : "signin")}
                className="font-bold text-accent-ink underline underline-offset-2 hover:text-brand"
              >
                {mode === "signin" ? "Sign up" : "Sign in"}
              </button>
            </p>
            <p className="text-xs text-subtle mt-1">
              {mode === "signup"
                ? "Book verified stays, keep your trips in one place, and message hosts."
                : usePassword
                ? "Sign in with your email and password."
                : forgot
                ? "We'll email you a code, then you can set a new password."
                : "We'll email you a 6-digit code."}
            </p>
          </div>

          {mode === "signin" && usePassword ? (
            <form onSubmit={signInWithPassword} className="space-y-4">
              <div>
                <label htmlFor="guest-pw-email" className="block text-xs font-semibold text-brand-hover mb-1.5">
                  {t("checkout.email")}
                </label>
                <input
                  id="guest-pw-email"
                  name="username"
                  type="email"
                  required
                  autoComplete="username"
                  placeholder={t("auth.emailPlaceholder")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong text-brand placeholder-[#9fb0aa] focus:outline-none focus:border-brand"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="guest-pw-password" className="block text-xs font-semibold text-brand-hover">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setForgot(true);
                      setUsePassword(false);
                      setErrorMessage("");
                    }}
                    className="text-xs font-semibold text-accent-ink hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  id="guest-pw-password"
                  name="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong text-brand focus:outline-none focus:border-brand"
                />
              </div>
              <button type="submit" disabled={loading} className="btn btn-primary btn-md w-full">
                {loading ? "Signing in…" : "Sign in"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setUsePassword(false);
                  setForgot(false);
                  setErrorMessage("");
                }}
                className="w-full text-xs font-semibold text-brand hover:underline"
              >
                No password yet? Email me a sign-in code
              </button>
            </form>
          ) : (
          <form onSubmit={requestOtp} className="space-y-4">
            {mode === "signup" && nameField("guest-signup-name")}
            <div>
              <label htmlFor="guest-signin-email" className="block text-xs font-semibold text-brand-hover mb-1.5">
                {t("checkout.email")}
              </label>
              <input
                id="guest-signin-email"
                type="email"
                required
                autoComplete="email"
                placeholder={t("auth.emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong text-brand placeholder-[#9fb0aa] focus:outline-none focus:border-brand"
              />
            </div>

            <TurnstileWidget honeypot={honeypot} onHoneypotChange={setHoneypot} onToken={setTurnstileToken} />

            <button type="submit" disabled={loading} className="btn btn-primary btn-md w-full">
              {loading ? t("auth.sendingOtp") : mode === "signin" ? "Send sign-in code" : "Send code & create account"}
            </button>
            {mode === "signin" && (
              <button
                type="button"
                onClick={() => {
                  setUsePassword(true);
                  setForgot(false);
                  setErrorMessage("");
                }}
                className="w-full text-xs font-semibold text-brand hover:underline"
              >
                Sign in with password instead
              </button>
            )}
          </form>
          )}

          {googleEnabled && (
            <>
              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-line" />
                <span className="flex-shrink mx-3 text-xs text-muted font-medium">or</span>
                <div className="flex-grow border-t border-line" />
              </div>
              <a
                href="/api/auth/google"
                onClick={(e) => {
                  e.preventDefault();
                  // Come back to this page (the /login page passes its own ?next=).
                  const here = new URLSearchParams(window.location.search).get("next") ||
                    (window.location.pathname === "/login" ? "/" : `${window.location.pathname}${window.location.search}`);
                  window.location.href = `/api/auth/google?next=${encodeURIComponent(here)}`;
                }}
                className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl border border-line-strong bg-white hover:bg-sand text-sm font-semibold text-brand transition-colors"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                <span>Continue with Google</span>
              </a>
            </>
          )}

          <div className="border-t border-line pt-3 space-y-2">
            <p className="text-xs text-brand">
              Are you a host?{" "}
              <Link href="/host/login" className="font-semibold text-accent-ink underline hover:text-brand">
                Host sign-in →
              </Link>
            </p>
            <p className="text-xs text-muted leading-relaxed">
              Phone sign-in is not available yet. Trouble signing in?{" "}
              <Link href="/contact" className="text-accent-ink underline font-medium">
                Contact us
              </Link>
              .
            </p>
          </div>
        </div>
      )}

      {step === "otp" && (
        <form onSubmit={verifyOtp} className="space-y-5 text-center">
          <div>
            <Heading className="text-xl font-serif font-bold text-brand">Enter the 6-digit code</Heading>
            <p className="text-xs text-muted mt-1">
              We sent it to <span className="font-semibold text-brand">{email}</span>
            </p>
          </div>

          <div className="flex justify-center gap-2">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <input
                key={idx}
                id={`guest-otp-${idx}`}
                type="text"
                inputMode="numeric"
                autoComplete={idx === 0 ? "one-time-code" : "off"}
                aria-label={`Digit ${idx + 1}`}
                maxLength={6}
                value={otp[idx]}
                onChange={(e) => setDigit(idx, e.target.value)}
                onKeyDown={(e) => onOtpKeyDown(idx, e)}
                className="w-10 sm:w-11 h-12 text-center text-lg font-bold border border-line-strong rounded-xl text-brand focus:outline-none focus:border-brand"
              />
            ))}
          </div>

          <button type="submit" disabled={loading} className="btn btn-primary btn-md w-full">
            {loading ? "Verifying…" : mode === "signin" ? "Verify & sign in" : "Verify & create account"}
          </button>

          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => {
                setStep("input");
                setErrorMessage("");
              }}
              className="text-brand font-semibold hover:underline"
            >
              ← Change email
            </button>
            <button type="button" onClick={() => requestOtp()} disabled={loading} className="text-accent-ink font-semibold hover:underline">
              Resend code
            </button>
          </div>
        </form>
      )}

      {step === "finish" && (
        <form onSubmit={finishSignup} className="space-y-4">
          <div>
            <Heading className="text-xl font-serif font-bold text-brand">Finish signing up</Heading>
            {notice && (
              <p role="status" className="mt-2 p-3 rounded-xl bg-sand border border-line text-xs text-brand">
                {notice}
              </p>
            )}
            <p className="text-xs text-muted mt-2">
              Email verified: <span className="font-semibold text-brand">{email}</span>
            </p>
          </div>
          {nameField("guest-finish-name")}
          <button type="submit" disabled={loading} className="btn btn-primary btn-md w-full">
            {loading ? "Creating account…" : "Create account & sign in"}
          </button>
          <p className="text-2xs text-subtle">
            By creating an account you agree to our{" "}
            <Link href="/terms" className="underline">
              Terms
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="underline">
              Privacy Policy
            </Link>
            .
          </p>
        </form>
      )}

      {step === "setpassword" && (
        <SetPasswordStep
          email={email}
          setupToken={setupToken}
          isReset={hadPassword}
          onDone={() => signedIn(pendingRole)}
        />
      )}

      {step === "success" && (
        <div className="py-8 text-center space-y-3" role="status">
          <div className="w-14 h-14 mx-auto rounded-full bg-[#e8f4f0] text-brand flex items-center justify-center">
            <CheckIcon className="w-6 h-6" />
          </div>
          <p className="text-xl font-bold text-brand">You&apos;re signed in</p>
        </div>
      )}
    </div>
  );
}
