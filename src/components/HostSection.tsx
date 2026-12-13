"use client";

import Link from "next/link";
import { CheckIcon } from "./icons";
import { useI18n } from "@/lib/i18n";

interface HostSectionProps {
  onOpenListProperty?: () => void;
}

export function HostSection(_props: HostSectionProps = {}) {
  const { t } = useI18n();
  const benefits = [
    t("hostSection.point1Title"),
    t("hostSection.point2Title"),
    t("hostSection.point3Title"),
  ];

  return (
    <section className="py-16 sm:py-20 bg-brand text-white overflow-hidden relative">
      {/* Decorative subtle background pattern */}
      <div className="absolute right-0 top-0 bottom-0 w-1/2 opacity-10 pointer-events-none hidden lg:block">
        <svg viewBox="0 0 400 400" className="w-full h-full text-accent" fill="currentColor">
          <circle cx="200" cy="200" r="160" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="8 8" />
          <circle cx="200" cy="200" r="120" fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <span className="inline-block text-xs font-bold tracking-[0.2em] uppercase text-accent-soft">
              {t("hostSection.eyebrow")}
            </span>
            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-serif font-bold text-white leading-tight">
              {t("hostSection.title")}
            </h2>
            <p className="text-base text-[#bfd4ce] font-normal leading-relaxed max-w-xl">
              {t("hostSection.subtitle")}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              {benefits.map((benefit, i) => (
                <div key={i} className="flex items-start gap-2.5">
                  <div className="p-1 rounded-full bg-[#1b4e42] text-accent-soft shrink-0 mt-0.5">
                    <CheckIcon className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs sm:text-sm text-[#e0ece8]">{benefit}</span>
                </div>
              ))}
            </div>

            <div className="pt-4 flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <Link
                href="/host/login"
                prefetch={true}
                className="px-7 py-3.5 bg-accent-soft hover:bg-[#d98b06] text-[#0F4D3A] font-bold text-sm rounded-full transition-all duration-200 shadow-md hover:shadow-xl active:scale-95 inline-flex items-center gap-2"
              >
                <span>{t("hostSection.ctaButton")}</span>
                <span>→</span>
              </Link>
              <span className="text-xs text-[#9eb6ae]">
                {t("hostSection.ctaNote")}
              </span>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-[#1d4c40] bg-[#0f3a30] p-6 sm:p-8 text-white space-y-4">
              <div className="text-xs text-accent-soft font-semibold">{t("hostSection.eyebrow")}</div>
              <ul className="space-y-3 text-sm text-white/85">
                <li>You pay a fee only on confirmed bookings. No listing fee.</li>
                <li>Every listing is checked by our team before it goes live.</li>
                <li>Payouts to your bank account after the guest checks in.</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
