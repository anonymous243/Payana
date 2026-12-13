"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SignInModal } from "@/components/Modals";
import { useI18n } from "@/lib/i18n";

export default function WhyChoosePayanaPage() {
  const { t } = useI18n();
  const [signInOpen, setSignInOpen] = useState(false);

  const comparisonRows = [
    {
      feature: t("whyPayana.row1Title"),
      other: t("whyPayana.row1Std"),
      payana: t("whyPayana.row1Payana"),
      payanaHighlight: true,
      note: "",
    },
    {
      feature: t("whyPayana.row2Title"),
      other: t("whyPayana.row2Std"),
      payana: t("whyPayana.row2Payana"),
      payanaHighlight: true,
      note: "",
    },
    {
      feature: t("whyPayana.row3Title"),
      other: t("whyPayana.row3Std"),
      payana: t("whyPayana.row3Payana"),
      payanaHighlight: false,
      note: "",
    },
    {
      feature: t("whyPayana.row4Title"),
      other: t("whyPayana.row4Std"),
      payana: t("whyPayana.row4Payana"),
      payanaHighlight: true,
      note: "",
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-canvas selection:bg-brand selection:text-accent-soft">
      <Navbar
        onOpenSignIn={() => setSignInOpen(true)}
        onOpenListProperty={() => {}}
      />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="pt-16 pb-10 sm:pt-20 sm:pb-14 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto text-center">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#f1ede3] border border-[#ded7cb] text-brand text-xs font-bold tracking-wide uppercase mb-4">
            <span></span>
            <span>{t("whyPayana.badge")}</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-serif font-bold text-brand tracking-tight leading-tight">
            {t("whyPayana.title")}
          </h1>
          <p className="mt-4 text-base sm:text-lg text-muted max-w-2xl mx-auto leading-relaxed">
            {t("whyPayana.subtitle")}
          </p>
        </section>

        {/* Structured Comparison Section */}
        <section className="py-8 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto">
          <div className="text-center mb-8">
            <h2 className="text-2xl sm:text-3xl font-serif font-bold text-brand tracking-tight">
              {t("whyPayana.tableTitle")}
            </h2>
            <p className="text-xs sm:text-sm text-subtle mt-1.5 font-normal">
              {t("whyPayana.tableSubtitle")}
            </p>
          </div>

          {/* Desktop & Tablet Comparison Table */}
          <div className="bg-white rounded-3xl border border-line shadow-xs overflow-hidden">
            {/* Table Header */}
            <div className="grid grid-cols-12 bg-sand border-b border-line py-4 px-6 text-xs font-bold text-subtle uppercase tracking-wider">
              <div className="col-span-4 sm:col-span-3">{t("whyPayana.colFeature")}</div>
              <div className="col-span-4 sm:col-span-4 text-subtle">{t("whyPayana.colStandard")}</div>
              <div className="col-span-4 sm:col-span-5 text-brand font-bold">{t("whyPayana.colPayana")}</div>
            </div>

            {/* Table Rows */}
            <div className="divide-y divide-sand">
              {comparisonRows.map((row, i) => (
                <div
                  key={i}
                  className="grid grid-cols-12 py-5 px-6 items-start gap-4 hover:bg-[#fafaf9] transition-colors"
                >
                  {/* Feature Name */}
                  <div className="col-span-12 sm:col-span-3">
                    <span className="text-sm font-bold text-brand">
                      {row.feature}
                    </span>
                    <span className="hidden sm:block text-2xs text-subtle mt-0.5">
                      {row.note}
                    </span>
                  </div>

                  {/* Other Platforms */}
                  <div className="col-span-6 sm:col-span-4 text-xs sm:text-sm text-danger font-medium bg-danger-wash sm:bg-transparent p-3 sm:p-0 rounded-xl sm:rounded-none">
                    <span className="sm:hidden block text-2xs font-bold uppercase text-subtle mb-1">
                      Other Platforms
                    </span>
                    {row.other}
                  </div>

                  {/* Payana */}
                  <div className="col-span-6 sm:col-span-5 text-xs sm:text-sm font-bold text-success bg-success-wash sm:bg-transparent p-3 sm:p-0 rounded-xl sm:rounded-none flex items-start gap-2">
                    <span className="sm:hidden block text-2xs font-bold uppercase text-success mb-1">
                      On Payana
                    </span>
                    <div>
                      <span className="inline-block bg-brand text-white text-2xs px-2.5 py-0.5 rounded-full mr-2 font-semibold">
                        {row.payana}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom Summary Callout */}
            <div className="bg-[#f1ede3] p-6 border-t border-[#ded7cb] flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <h4 className="text-sm font-bold text-brand">
                  {t("whyPayana.principleTitle")}
                </h4>
                <p className="text-xs text-muted mt-0.5">
                  {t("whyPayana.principleDesc")}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <Link
                  href="/host/login"
                  className="btn btn-primary btn-md"
                >
                  {t("whyPayana.listYourStay")}
                </Link>
                <Link
                  href="/stays"
                  className="btn btn-secondary btn-md"
                >
                  {t("whyPayana.exploreStays")}
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* The 4 Core Payana Principles */}
        <section className="py-12 sm:py-16 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto">
          <div className="text-center mb-10">
            <h2 className="text-2xl sm:text-3xl font-serif font-bold text-brand">
              {t("whyPayana.guaranteesTitle")}
            </h2>
            <p className="text-sm text-muted mt-2">
              {t("whyPayana.guaranteesSubtitle")}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="card p-6">
              <div className="text-2xl mb-3"></div>
              <h3 className="text-base font-bold text-brand mb-1">
                {t("whyPayana.g1Title")}
              </h3>
              <p className="text-xs sm:text-sm text-muted leading-relaxed">
                {t("whyPayana.g1Desc")}
              </p>
            </div>

            <div className="card p-6">
              <div className="text-2xl mb-3"></div>
              <h3 className="text-base font-bold text-brand mb-1">
                {t("whyPayana.g2Title")}
              </h3>
              <p className="text-xs sm:text-sm text-muted leading-relaxed">
                {t("whyPayana.g2Desc")}
              </p>
            </div>

            <div className="card p-6">
              <div className="text-2xl mb-3"></div>
              <h3 className="text-base font-bold text-brand mb-1">
                {t("whyPayana.g3Title")}
              </h3>
              <p className="text-xs sm:text-sm text-muted leading-relaxed">
                {t("whyPayana.g3Desc")}
              </p>
            </div>

            <div className="card p-6">
              <div className="text-2xl mb-3">🇮🇳</div>
              <h3 className="text-base font-bold text-brand mb-1">
                {t("whyPayana.g4Title")}
              </h3>
              <p className="text-xs sm:text-sm text-muted leading-relaxed">
                {t("whyPayana.g4Desc")}
              </p>
            </div>
          </div>
        </section>

        {/* Bottom CTA Block */}
        <section className="py-12 px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto mb-12">
          <div className="bg-brand text-white rounded-3xl p-8 sm:p-12 text-center shadow-xl space-y-6">
            <h2 className="text-2xl sm:text-3xl font-serif font-bold tracking-tight">
              {t("whyPayana.ctaTitle")}
            </h2>
            <p className="text-sm sm:text-base text-subtle max-w-lg mx-auto">
              {t("whyPayana.ctaSubtitle")}
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-2">
              <Link
                href="/stays"
                className="w-full sm:w-auto px-6 py-3 rounded-full bg-white text-brand text-xs sm:text-sm font-bold hover:bg-sand transition-all shadow-xs"
              >
                {t("whyPayana.exploreStays")}
              </Link>
              <Link
                href="/host/login"
                prefetch={true}
                className="w-full sm:w-auto px-6 py-3 rounded-full border border-white/30 text-white text-xs sm:text-sm font-bold hover:bg-white/10 transition-all"
              >
                {t("whyPayana.becomeHost")}
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer />

      <SignInModal
        isOpen={signInOpen}
        onClose={() => setSignInOpen(false)}
      />
    </div>
  );
}
