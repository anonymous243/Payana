"use client";

import Link from "next/link";
import { PayanaLogo } from "@/components/icons";

/**
 * Shown when a page crashes, instead of a blank screen. No error details are shown to
 * the visitor; only Next's short digest, so support can match it to the server log.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="min-h-screen bg-canvas text-brand flex flex-col items-center justify-center px-4 py-16 text-center">
      <Link href="/" className="mb-8 inline-block">
        <PayanaLogo />
      </Link>

      <span className="inline-block px-3.5 py-1 rounded-full bg-accent-wash text-accent-ink text-xs font-bold uppercase tracking-widest mb-4">
        Something went wrong
      </span>

      <h1 className="text-3xl sm:text-4xl font-serif font-bold text-brand max-w-lg leading-tight">
        This page did not load properly
      </h1>

      <p className="mt-4 text-sm sm:text-base text-[#526560] max-w-md leading-relaxed">
        Please try again. If you were paying for a booking, check My Trips before trying to pay
        again.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button type="button" onClick={() => reset()} className="btn btn-primary btn-md">
          Try again
        </button>
        <Link href="/trips" className="btn btn-secondary btn-md">
          My Trips
        </Link>
        <Link href="/" className="btn btn-secondary btn-md">
          Home
        </Link>
      </div>

      {error.digest && (
        <p className="mt-8 text-xs text-subtle">
          Reference for support: <span className="font-mono">{error.digest}</span>
        </p>
      )}
    </main>
  );
}
