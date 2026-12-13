"use client";

import React, { useEffect, useState } from "react";
import Script from "next/script";
import { usePathname, useSearchParams } from "next/navigation";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function isValidGaMeasurementId(id: string | undefined): id is string {
  return typeof id === "string" && /^G-[A-Z0-9]{4,20}$/.test(id.trim());
}

const RAW_GA_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
const GA_ID = isValidGaMeasurementId(RAW_GA_ID) ? RAW_GA_ID.trim() : null;

export function Analytics() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (!GA_ID) return;
    const optOut =
      localStorage.getItem("payana_dpdp_analytics_opt_out") === "1" ||
      navigator.doNotTrack === "1";
    setAllowed(!optOut);
  }, []);

  useEffect(() => {
    if (!GA_ID || !allowed || typeof window.gtag !== "function") return;
    const qs = searchParams?.toString();
    const page_path = qs ? `${pathname}?${qs}` : pathname;
    window.gtag("config", GA_ID, {
      page_path,
      anonymize_ip: true,
    });
  }, [pathname, searchParams, allowed]);

  if (!GA_ID || !allowed) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
        strategy="afterInteractive"
      />
      <Script id="payana-ga4-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = gtag;
          gtag('js', new Date());
          gtag('config', '${GA_ID}', { anonymize_ip: true, send_page_view: true });
        `}
      </Script>
    </>
  );
}
