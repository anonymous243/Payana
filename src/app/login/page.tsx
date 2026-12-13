"use client";

import { Suspense, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { PayanaLogo } from "@/components/icons";
import { GuestSignInForm } from "@/components/GuestSignInForm";
import { postSignInPath, safeNextPath } from "@/lib/searchParams";
import { GOOGLE_ERROR_MESSAGES } from "@/lib/googleOAuthMessages";

/**
 * Guest sign-in and sign-up page (/login?mode=signup opens the Sign up tab).
 * /login?next=/trips returns the guest to that page afterwards
 * (same-site paths only). Hosts have their own page at /host/login.
 */
function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  // Only our own fixed messages are shown; an unknown code shows nothing.
  const googleError = GOOGLE_ERROR_MESSAGES[searchParams.get("error") || ""] || "";
  // Hosts with no specific page to return to go to their dashboard, not the guest home page.
  const afterSignIn = (role: string) => postSignInPath(role, next);

  // Already signed in as a guest: go straight on.
  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.authenticated) return;
        if (data.user?.role === "guest") router.replace(next);
        else if (data.user?.role === "host") router.replace(postSignInPath("host", next));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [next, router]);

  return (
    <div className="min-h-screen bg-canvas flex flex-col">
      <header className="w-full px-4 sm:px-6 pt-4">
        <div className="max-w-5xl mx-auto rounded-2xl border border-line bg-white/90 px-5 py-3.5 flex items-center justify-between">
          <Link href="/" className="text-xs font-semibold text-brand/70 hover:text-brand">
            ← Back to Payana
          </Link>
          <Link href="/" aria-label="Payana home">
            <PayanaLogo className="h-8 sm:h-9" />
          </Link>
          <Link href="/host/login" className="text-xs font-semibold text-brand/70 hover:text-brand">
            Host sign-in
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white rounded-3xl p-6 sm:p-8 shadow-xl border border-line">
          {googleError && (
            <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium">
              {googleError}
            </div>
          )}
          <GuestSignInForm
            headingLevel="h1"
            initialMode={searchParams.get("mode") === "signup" ? "signup" : "signin"}
            onSignedIn={(u) => router.replace(afterSignIn(u.role))}
          />
        </div>
      </main>

      <footer className="py-4 text-center text-xs text-subtle">
        By continuing you agree to our{" "}
        <Link href="/terms" className="underline">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="underline">
          Privacy Policy
        </Link>
        .
      </footer>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <LoginContent />
    </Suspense>
  );
}
