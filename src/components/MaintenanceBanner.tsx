"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * Site-wide notice shown while new bookings are paused (maintenance mode).
 * Hidden on admin pages; the admin console shows its own control.
 */
export function MaintenanceBanner() {
  const pathname = usePathname() || "";
  const [message, setMessage] = useState<string | null>(null);

  const isAdmin = pathname.startsWith("/admin");

  useEffect(() => {
    if (isAdmin) return;
    let cancelled = false;
    fetch("/api/status", { credentials: "omit" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setMessage(data?.bookingsPaused ? data.message || null : null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin, pathname]);

  if (isAdmin || !message) return null;

  return (
    <aside
      role="status"
      aria-live="polite"
      className="w-full bg-canvas border-b border-line text-brand px-4 py-2.5 text-xs sm:text-sm"
    >
      <div className="max-w-7xl mx-auto flex items-center gap-2">
        <span className="inline-flex items-center justify-center w-5 h-5 shrink-0 rounded-full bg-accent text-white font-bold text-xs">
          !
        </span>
        <span>{message}</span>
      </div>
    </aside>
  );
}
