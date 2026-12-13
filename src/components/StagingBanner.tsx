import React from "react";
import { isStaging } from "@/lib/config";

export function StagingBanner() {
  // Only display in staging environment
  if (!isStaging()) {
    return null;
  }

  return (
    <aside
      aria-label="Staging environment warning"
      className="w-full bg-accent-wash border-b border-[#fcd34d] text-accent-ink px-4 py-2 text-xs sm:text-sm font-medium sticky top-0 z-[100] shadow-xs"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-accent-soft text-white font-bold text-xs">
            !
          </span>
          <span>
            <strong>STAGING ENVIRONMENT:</strong> Staging sandbox active. All payments are simulated in Razorpay Test Mode. Do not use real financial or sensitive credentials.
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-full bg-[#fde68a] text-[#78350f] text-[11px] font-mono font-bold tracking-wide uppercase border border-accent-soft/40">
            APP_ENV=staging
          </span>
          <span className="text-xs text-accent-ink font-medium hidden md:inline">
            noindex • mail-allowlist active
          </span>
        </div>
      </div>
    </aside>
  );
}
