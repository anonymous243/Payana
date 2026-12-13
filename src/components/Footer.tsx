"use client";

import React from "react";
import Link from "next/link";
import { PayanaLogo } from "./icons";
import { LanguageSelector } from "./LanguageSelector";
import { useI18n } from "@/lib/i18n";

const FOOTER_DESTINATIONS = ["Hampi", "Badami", "Coorg", "Kerala", "Goa", "Udaipur"];

const FOOTER_CATEGORIES = [
  { id: "homestays", labelKey: "hero.homestays" },
  { id: "havelis-heritage", labelKey: "hero.havelisHeritage" },
  { id: "plantations", labelKey: "hero.plantations" },
  { id: "cottages", labelKey: "hero.cottages" },
  { id: "farmstays", labelKey: "hero.farmstays" },
  { id: "beach-villas", labelKey: "hero.beachVillas" },
];

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="bg-sand border-t border-line text-muted text-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          
          {/* Brand Info */}
          <div className="space-y-4">
            <Link href="/" className="inline-block">
              <PayanaLogo className="h-9" />
            </Link>
            <p className="text-muted leading-relaxed">
              {t("footer.aboutText")}
            </p>
            <div className="text-xs text-subtle leading-relaxed pt-1">
              <span className="font-semibold text-brand">{t("footer.registeredAddress")}</span>
            </div>
            <div className="pt-1 text-xs flex items-center gap-2">
              <span className="text-subtle">{t("footer.helpdesk")}</span>
              <a
                href="mailto:support@payana.in"
                className="font-semibold text-brand hover:text-accent-ink hover:underline"
              >
                support@payana.in
              </a>
            </div>
          </div>

          {/* Column 1: Top Destinations */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-brand">
              {t("footer.topDestinations")}
            </h4>
            <ul className="space-y-2">
              {FOOTER_DESTINATIONS.map((place) => (
                <li key={place}>
                  <Link href={`/stays?destination=${encodeURIComponent(place)}`} className="hover:text-accent-ink transition-colors">
                    {place}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Column 2: Stay Collections (the same category ids the search and /stays use) */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-brand">
              {t("footer.stayCollections")}
            </h4>
            <ul className="space-y-2">
              {FOOTER_CATEGORIES.map((c) => (
                <li key={c.id}>
                  <Link href={`/stays?category=${c.id}`} className="hover:text-accent-ink transition-colors">
                    {t(c.labelKey)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Column 3: The Payana Network (100% Real, Active Pages) */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-brand">
              {t("footer.payanaPlatform")}
            </h4>
            <ul className="space-y-2.5">
              <li>
                <Link
                  href="/why-choose-payana"
                  className="font-bold text-accent-ink hover:underline transition-colors flex items-center gap-1.5"
                >
                  <span></span>
                  <span>{t("footer.whyChooseUs")}</span>
                </Link>
              </li>
              <li>
                <Link href="/stays" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-accent-ink transition-colors font-medium">
                  {t("footer.exploreVerified")}
                </Link>
              </li>
              <li>
                <Link href="/about" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-accent-ink transition-colors font-medium">
                  About Payana
                </Link>
              </li>
              <li>
                <Link href="/help" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-accent-ink transition-colors font-medium">
                  Help &amp; FAQ
                </Link>
              </li>
              <li>
                <Link href="/contact" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-accent-ink transition-colors font-medium">
                  Contact us
                </Link>
              </li>
              <li>
                <Link href="/terms" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-accent-ink transition-colors font-medium">
                  {t("footer.terms")}
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-accent-ink transition-colors font-medium">
                  {t("footer.privacy")}
                </Link>
              </li>
              <li>
                <a
                  href="mailto:support@payana.in"
                  className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-accent-ink transition-colors font-medium flex items-center gap-1.5 text-brand"
                >
                  support@payana.in
                </a>
              </li>
            </ul>
          </div>

        </div>

        {/* Bottom Bar with High Contrast Text */}
        <div className="mt-12 pt-8 border-t border-line flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 text-xs text-subtle">
            <span>© 2026 ZORVAK Studios LLP. {t("footer.allRightsReserved")}</span>
            <span>·</span>
            <span>{t("common.brandName")}™</span>
            <span>·</span>
            <Link href="/terms" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-brand hover:underline">
              {t("footer.terms")}
            </Link>
            <span>·</span>
            <Link href="/privacy" className="inline-flex items-center min-h-10 sm:min-h-0 hover:text-brand hover:underline">
              {t("footer.privacy")}
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            <span>{t("footer.sslSecured")}</span>
            <span className="text-line-strong">·</span>
            <span>{t("footer.paymentsByRazorpay")}</span>
            <span className="text-line-strong">·</span>
            <div className="inline-flex items-center gap-1.5">
              <LanguageSelector variant="minimal" />
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
