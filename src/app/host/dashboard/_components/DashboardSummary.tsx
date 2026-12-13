"use client";

import { useI18n } from "@/lib/i18n";
import { useDashboard } from "../_lib/context";

export function DashboardSummary() {
  const { t } = useI18n();
  const {
    hostName,
    bookings,
    activeBookings,
    totalGrossEarnings,
    totalHostNetPayout,
    checkedInCount,
    upcomingCount,
    inr,
  } = useDashboard();

  return (
    <>
    {/* Summary banner: all figures from the server */}
    <section className="bg-gradient-to-br from-brand via-[#103a30] to-[#164438] rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
      <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-accent-soft text-brand text-xs font-black uppercase tracking-wider">
              {t("host.hubBadge")}
            </span>
            <span className="px-3 py-1 rounded-full bg-white/10 text-white/90 text-xs font-semibold border border-white/15">
              {t("host.escrowBadge")}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-serif font-bold text-white mt-2.5">
            {hostName ? `${t("host.welcomeBack")}, ${hostName}` : t("host.welcomeBack")}
          </h1>
          <p className="text-xs sm:text-sm text-[#bedad1] mt-1 max-w-xl">
            {t("host.hubSubtitle")}
          </p>
        </div>

      </div>

      {/* 4 Key Performance Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-8 pt-6 border-t border-white/15 relative z-10">
        <div>
          <div className="text-xs text-[#a3cec1]">{t("host.grossValue")}</div>
          <div className="text-2xl font-bold font-serif text-white mt-1">
            {inr(totalGrossEarnings)}
          </div>
          <div className="text-2xs text-[#9fc7bb]">{activeBookings.length} paid {activeBookings.length === 1 ? "booking" : "bookings"}</div>
        </div>

        <div>
          <div className="text-xs text-[#a3cec1]">{t("host.inEscrow")}</div>
          <div className="text-2xl font-bold font-serif text-accent-soft mt-1">
            {inr(bookings.filter((b) => b.status === "Checked-in").reduce((s, b) => s + b.hostNetPayout, 0))}
          </div>
          <div className="text-2xs text-[#ffd88a] font-semibold">
            {checkedInCount} {checkedInCount === 1 ? "guest" : "guests"} checked in
          </div>
        </div>

        <div>
          <div className="text-xs text-[#a3cec1]">Your payouts (all paid bookings)</div>
          <div className="text-2xl font-bold font-serif text-white mt-1">
            {inr(totalHostNetPayout)}
          </div>
          <div className="text-2xs text-[#9fc7bb]">After Payana&apos;s fee</div>
        </div>

        <div>
          <div className="text-xs text-[#a3cec1]">Upcoming check-ins</div>
          <div className="text-2xl font-bold font-serif text-white mt-1">{upcomingCount}</div>
          <div className="text-2xs text-[#9fc7bb]">Confirmed and paid</div>
        </div>
      </div>
    </section>

    </>
  );
}
