"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PayanaLogo, CheckIcon } from "@/components/icons";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { useI18n } from "@/lib/i18n";
import { hostHomePath } from "@/lib/hostRouting";
import { SetPasswordStep } from "@/components/auth/SetPasswordStep";

export default function HostLoginPage() {
  const { t } = useI18n();
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [step, setStep] = useState<"input" | "otp" | "setpassword" | "success">("input");
  // Returning hosts sign in with email + password; the email code is the fallback / reset path.
  const [usePassword, setUsePassword] = useState(true);
  const [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false);
  const [setupToken, setSetupToken] = useState("");
  const [hadPassword, setHadPassword] = useState(false);
  const [signedInUserId, setSignedInUserId] = useState<string | undefined>(undefined);
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [timer, setTimer] = useState(30);
  const [isNewUser, setIsNewUser] = useState(false);
  const [hostName, setHostName] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  // Phone sign-in turns on by itself when the server says SMS is ready (see src/lib/phoneLogin.ts).
  const [phoneAvailable, setPhoneAvailable] = useState(false);
  useEffect(() => {
    fetch("/api/auth/providers", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setPhoneAvailable(data?.phone === true))
      .catch(() => {});
  }, []);

  useEffect(() => {
    // Prefetch destination routes for instant post-login transition
    router.prefetch("/host/dashboard");
    router.prefetch("/host/onboard");

    // Check if host is already authenticated to avoid unnecessary login
    let mounted = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!mounted || !data?.authenticated || !data?.user) return;
        if (data.user.role === "host") {
          hostHomePath(data.user.id).then((path) => {
            if (mounted) router.replace(path);
          });
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, [router]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (step === "otp" && timer > 0) {
      interval = setInterval(() => setTimer((t) => t - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [step, timer]);

  const handleRequestOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!identifier) return;
    setLoading(true);
    setErrorMessage("");

    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier,
          role: "host",
          name: hostName || undefined,
          website: honeypot || undefined,
          turnstileToken: turnstileToken || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(data.error || "Failed to dispatch verification OTP.");
      } else {
        setStep("otp");
        setTimer(60);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || "Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const goToHostHome = (userId?: string) => {
    setStep("success");
    // Listings are looked up on the server, so a new device lands in the right place.
    const destination = isNewUser ? Promise.resolve("/host/onboard") : hostHomePath(userId);
    Promise.all([destination, new Promise((r) => setTimeout(r, 1200))]).then(([path]) => router.push(path));
  };

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier || !password) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const res = await fetch("/api/auth/login-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: identifier, password, role: "host" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(data.error || "Incorrect email or password.");
        return;
      }
      setPassword("");
      goToHostHome(data.user?.id);
    } catch {
      setErrorMessage("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleOtpChange = (index: number, val: string) => {
    if (val.length > 1) {
      val = val.slice(-1);
    }
    const newOtp = [...otp];
    newOtp[index] = val;
    setOtp(newOtp);

    // Auto-focus next input
    if (val && index < 5) {
      const nextInput = document.getElementById(`otp-input-${index + 1}`);
      nextInput?.focus();
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = otp.join("");
    if (code.length < 6) {
      setErrorMessage("Please enter all 6 digits of the OTP.");
      return;
    }

    setLoading(true);
    setErrorMessage("");

    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier,
          code,
          role: "host",
          name: hostName || undefined,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorMessage(data.error || "Invalid verification code.");
      } else if (typeof data.passwordSetupToken === "string" && (!data.hasPassword || forgot)) {
        // Offer to create a password (or set a new one after "forgot password").
        setSignedInUserId(data.user?.id);
        setSetupToken(data.passwordSetupToken);
        setHadPassword(Boolean(data.hasPassword));
        setStep("setpassword");
      } else {
        goToHostHome(data.user?.id);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to verify code.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-between text-brand animate-in fade-in duration-300">
      {/* Floating Island Header with Curved Radius Corners */}
      <div className="w-full px-4 sm:px-6 pt-3 sm:pt-4 z-20">
        <header className="max-w-5xl mx-auto rounded-2xl border border-line bg-white/90 backdrop-blur-md px-5 sm:px-6 py-3.5 shadow-xs flex items-center justify-center">
          <Link href="/" className="hover:opacity-90 transition-opacity">
            <PayanaLogo className="h-9 sm:h-10" />
          </Link>
        </header>
      </div>

      {/* Main Auth Container */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="w-full max-w-4xl bg-white rounded-3xl shadow-xl border border-[#e6e0d4] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          
          {/* Left Hero & Value Proposition */}
          <div className="lg:col-span-5 bg-gradient-to-br from-brand to-[#164438] p-8 text-white flex flex-col justify-between relative overflow-hidden">
            <div className="space-y-4 relative z-10">
              <span className="inline-block px-3 py-1 bg-accent-soft/20 text-accent-soft text-xs font-bold rounded-full uppercase tracking-wider">
                {t("hostLogin.heroBadge")}
              </span>
              <h2 className="text-2xl sm:text-3xl font-serif font-bold text-white leading-snug">
                {t("hostLogin.heroTitle")}
              </h2>
              <p className="text-xs sm:text-sm text-[#bfd7d0] leading-relaxed">
                {t("hostLogin.heroDesc")}
              </p>
            </div>

            <div className="space-y-3.5 my-8 relative z-10">
              {[
                t("hostLogin.feat1"),
                t("hostLogin.feat2"),
                t("hostLogin.feat3"),
                t("hostLogin.feat4"),
              ].map((feat, i) => (
                <div key={i} className="flex items-start gap-2.5">
                  <div className="w-5 h-5 rounded-full bg-[#1b5042] text-accent-soft flex items-center justify-center shrink-0 mt-0.5">
                    <CheckIcon className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs text-[#e1eee9] leading-tight">{feat}</span>
                </div>
              ))}
            </div>

            <div className="p-4 rounded-2xl bg-white/10 backdrop-blur-md border border-white/10 relative z-10">
              <div className="text-xs font-semibold text-accent-soft">{t("hostLogin.guaranteeTitle")}</div>
              <div className="text-2xs text-white/80 mt-1">
                {t("hostLogin.guaranteeDesc")}
              </div>
            </div>
          </div>

          {/* Right Form Card */}
          <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
            
            {step === "input" && (
              <div className="space-y-6">
                <div className="flex flex-col items-center text-center">
                  <div className="w-12 h-12 rounded-2xl bg-brand p-2 flex items-center justify-center border border-accent-soft/30 shadow-md mb-3 transition-transform duration-300 hover:scale-105">
                    <img
                      src="/images/payana-icon.png"
                      alt="Payana Emblem"
                      className="w-full h-full object-contain rounded-xl"
                    />
                  </div>
                  <h1 className="text-2xl font-serif font-bold text-brand transition-all duration-300 ease-in-out">
                    {isNewUser ? t("hostLogin.createAccountTitle") : t("hostLogin.signInTitle")}
                  </h1>
                  <p className="text-xs sm:text-sm text-[#61746f] mt-1 max-w-sm transition-all duration-300 ease-in-out">
                    {isNewUser
                      ? t("hostLogin.createAccountDesc")
                      : t("hostLogin.signInDesc")}
                  </p>
                </div>

                {/* Error Banner */}
                {errorMessage && (
                  <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium">
                    {errorMessage}
                  </div>
                )}

                {!phoneAvailable && (
                  <div className="p-3 bg-[#fbf9f4] border border-line rounded-xl text-xs text-[#526560] leading-relaxed">
                    {t("hostLogin.phoneUnavailable")}{" "}
                    <a href="mailto:support@payana.in" className="text-accent underline font-medium hover:text-[#995c1c]">
                      support@payana.in
                    </a>
                  </div>
                )}

                {!isNewUser && usePassword ? (
                  <form onSubmit={handlePasswordSignIn} className="space-y-4">
                    <div>
                      <label htmlFor="host-pw-email" className="block text-xs font-bold text-brand-hover mb-1.5">
                        {t("hostLogin.emailLabel")}
                      </label>
                      <input
                        id="host-pw-email"
                        name="username"
                        type="email"
                        autoComplete="username"
                        required
                        placeholder="host@estate.com"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        className="w-full px-4 py-3 text-sm rounded-xl border border-line-strong text-[#142f28] placeholder-[#9fb0aa] focus:outline-none focus:border-brand"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="host-pw-password" className="block text-xs font-bold text-brand-hover">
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
                        id="host-pw-password"
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                        maxLength={128}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-4 py-3 text-sm rounded-xl border border-line-strong text-[#142f28] focus:outline-none focus:border-brand"
                      />
                    </div>
                    <button type="submit" disabled={loading} className="btn btn-primary btn-lg w-full">
                      {loading ? "Signing in..." : "Sign in to Host Portal"}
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
                <form onSubmit={handleRequestOtp} className="space-y-4">
                  {/* Collapsible Name Input with Smooth Height & Opacity Transition */}
                  <div
                    className={`transition-all duration-300 ease-in-out overflow-hidden ${
                      isNewUser
                        ? "max-h-28 opacity-100 translate-y-0"
                        : "max-h-0 opacity-0 -translate-y-2 pointer-events-none"
                    }`}
                  >
                    <label className="block text-xs font-bold text-brand-hover mb-1.5">
                      {t("hostLogin.fullNameLabel")}
                    </label>
                    <input
                      type="text"
                      required={isNewUser}
                      placeholder="e.g., Col. Rajesh Sharma"
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      className="w-full px-4 py-3 text-sm rounded-xl border border-line-strong text-[#142f28] placeholder-[#9fb0aa] focus:outline-none focus:border-brand transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-brand-hover mb-1.5">
                      {phoneAvailable ? "Email or mobile number" : t("hostLogin.emailLabel")}
                    </label>
                    <div className="flex rounded-xl border border-line-strong overflow-hidden focus-within:border-brand transition-colors">
                      <input
                        type={phoneAvailable ? "text" : "email"}
                        inputMode={phoneAvailable ? "text" : "email"}
                        autoComplete={phoneAvailable ? "username" : "email"}
                        required
                        placeholder={phoneAvailable ? "host@estate.com or 98XXXXXXXX" : "host@estate.com"}
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        className="flex-1 px-4 py-3 text-sm text-[#142f28] placeholder-[#9fb0aa] focus:outline-none"
                      />
                    </div>
                  </div>

                  <TurnstileWidget
                    honeypot={honeypot}
                    onHoneypotChange={setHoneypot}
                    onToken={setTurnstileToken}
                  />

                  <button
                    type="submit"
                    disabled={loading}
                    className="btn btn-primary btn-lg w-full flex items-center justify-center gap-2 group"
                  >
                    <span>
                      {loading
                        ? t("hostLogin.sendingOtp")
                        : isNewUser
                        ? t("hostLogin.createAndSend")
                        : t("hostLogin.sendCodeBtn")}
                    </span>
                    <span className="group-hover:translate-x-1 transition-transform">→</span>
                  </button>
                  {!isNewUser && (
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

                <div className="pt-2 border-t border-line flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMessage("");
                      setIsNewUser(!isNewUser);
                    }}
                    className="group text-brand font-semibold hover:text-brand-hover transition-colors inline-flex items-center gap-1.5"
                  >
                    <span>
                      {isNewUser ? t("hostLogin.switchToSignIn") : t("hostLogin.switchToSignUp")}
                    </span>
                    <span className="text-accent-soft group-hover:translate-x-1 transition-transform duration-200">
                      →
                    </span>
                  </button>
                  <Link href="/stays" className="text-[#687a75] hover:text-brand transition-colors">
                    {t("common.cancel")}
                  </Link>
                </div>

                <div className="text-xs text-[#61746f]">
                  Are you a guest?{" "}
                  <Link href="/login" className="font-semibold text-brand underline hover:text-accent-ink">
                    Guest sign-in →
                  </Link>
                </div>
              </div>
            )}

            {step === "otp" && (
              <form onSubmit={handleVerifyOtp} className="space-y-6">
                {errorMessage && (
                  <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium text-left">
                    {errorMessage}
                  </div>
                )}
                <div className="flex flex-col items-center text-center">
                  <div className="w-full flex justify-start mb-2">
                    <button
                      type="button"
                      onClick={() => { setStep("input"); setErrorMessage(""); }}
                      className="text-xs font-semibold text-brand hover:underline inline-flex items-center gap-1"
                    >
                      ← {t("hostLogin.changeEmail")}
                    </button>
                  </div>
                  <div className="w-12 h-12 rounded-2xl bg-brand p-2 flex items-center justify-center border border-accent-soft/30 shadow-md mb-3">
                    <img
                      src="/images/payana-icon.png"
                      alt="Payana Emblem"
                      className="w-full h-full object-contain rounded-xl"
                    />
                  </div>
                  <h2 className="text-2xl font-serif font-bold text-brand">
                    {t("hostLogin.enterOtpTitle")}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#61746f] mt-1 max-w-sm">
                    {t("hostLogin.sentViaEmail")}{" "}
                    <strong className="text-brand">{identifier}</strong>
                  </p>
                </div>

                {/* 6 OTP boxes */}
                <div className="flex justify-between gap-2 sm:gap-3">
                  {[0, 1, 2, 3, 4, 5].map((idx) => (
                    <input
                      key={idx}
                      id={`otp-input-${idx}`}
                      type="text"
                      maxLength={1}
                      value={otp[idx]}
                      onChange={(e) => handleOtpChange(idx, e.target.value)}
                      placeholder="•"
                      className="w-11 sm:w-12 h-14 text-center text-xl font-bold border border-line-strong rounded-xl text-brand focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all bg-[#faf8f3]"
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#72847f]">
                    {timer > 0 ? (
                      `${t("hostLogin.resendIn")} ${timer}s`
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleRequestOtp()}
                        disabled={loading}
                        className="text-accent-ink font-bold hover:underline"
                      >
                        {t("hostLogin.resendNow")}
                      </button>
                    )}
                  </span>
                  <span className="text-[#72847f] font-mono">{t("hostLogin.expiryNotice")}</span>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="btn btn-primary btn-lg w-full"
                >
                  {loading ? "Verifying..." : "Verify & Enter Host Portal"}
                </button>
              </form>
            )}

            {step === "setpassword" && (
              <SetPasswordStep
                email={identifier}
                setupToken={setupToken}
                isReset={hadPassword}
                onDone={() => goToHostHome(signedInUserId)}
              />
            )}

            {step === "success" && (
              <div className="py-12 text-center space-y-4 animate-in fade-in zoom-in-95 duration-200">
                <div className="w-16 h-16 mx-auto rounded-full bg-[#e3f2ed] text-brand flex items-center justify-center shadow-inner">
                  <CheckIcon className="w-8 h-8" />
                </div>
                <h3 className="text-2xl font-serif font-bold text-brand">
                  Identity Verified!
                </h3>
                <p className="text-sm text-[#5f706b]">
                  {isNewUser
                    ? "Redirecting to Property Setup..."
                    : "Opening your Host Dashboard..."}
                </p>
              </div>
            )}

          </div>

        </div>
      </main>

      {/* Footer minimal */}
      <footer className="w-full border-t border-line py-4 text-center text-xs text-[#71827e]">
        © 2026 ZORVAK Studios LLP. All rights reserved. · Secure Indian Hospitality Network
      </footer>
    </div>
  );
}
