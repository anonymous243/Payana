"use client";

import Link from "next/link";
import { PayanaLogo } from "@/components/icons";
import { useI18n } from "@/lib/i18n";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <main className="min-h-screen bg-canvas text-brand flex flex-col items-center justify-center px-4 py-16 text-center">
      <Link href="/" className="mb-8 inline-block">
        <PayanaLogo />
      </Link>

      <span className="inline-block px-3.5 py-1 rounded-full bg-accent-wash text-accent-ink text-xs font-bold uppercase tracking-widest mb-4">
        {t("notFound.badge")}
      </span>

      <h1 className="text-3xl sm:text-5xl font-serif font-bold text-brand max-w-lg leading-tight">
        {t("notFound.title")}
      </h1>

      <p className="mt-4 text-sm sm:text-base text-[#526560] max-w-md leading-relaxed">
        {t("notFound.subtitle")}
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/stays"
          className="btn btn-primary btn-md"
        >
          {t("notFound.exploreStays")}
        </Link>
        <Link
          href="/"
          className="btn btn-secondary btn-md"
        >
          {t("notFound.backHome")}
        </Link>
      </div>
    </main>
  );
}
