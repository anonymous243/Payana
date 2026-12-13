"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { useDashboard } from "../_lib/context";

export function CalendarTab() {
  const {
    currentYear,
    currentMonth,
    blockedDates,
    customRates,
    setInspectingGuest,
    basePrice,
    inr,
    daysInMonth,
    firstDayOfMonth,
    monthNames,
    handlePrevMonth,
    handleNextMonth,
    formatDateKey,
    getDateStatus,
    handleOpenDateModal,
  } = useDashboard();

  return (
    <div className="bg-white rounded-3xl p-6 sm:p-8 border border-line shadow-xs space-y-6 animate-in fade-in duration-200">
      
      {/* Calendar Header with Month Navigation & Surge Toggle */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-line">
        <div>
          <h3 className="text-xl sm:text-2xl font-serif font-bold text-brand flex items-center gap-2">
            <span>Interactive Availability &amp; Date Blocking</span>
          </h3>
          <p className="text-xs text-subtle mt-1">
            Click any date to block rooms for personal family stays or harvest maintenance. Booked guest dates are locked automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Month Navigator */}
          <div className="flex items-center gap-1 bg-sand-deep p-1 rounded-2xl border border-line">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-xl hover:bg-white transition-colors"
            >
              <ChevronLeftIcon className="w-4 h-4 text-brand" />
            </button>
            <span className="px-3 text-xs font-bold text-brand min-w-[130px] text-center">
              {monthNames[currentMonth]} {currentYear}
            </span>
            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-xl hover:bg-white transition-colors"
            >
              <ChevronRightIcon className="w-4 h-4 text-brand" />
            </button>
          </div>
        </div>
      </div>

      {/* Legend & Stats Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-sand border border-line text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-md bg-brand" />
            <strong className="text-brand">Confirmed Guest Booking</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-md bg-accent-wash border border-accent-soft" />
            <strong className="text-accent-ink">Blocked by Host</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-md bg-[#fff7ed] border border-[#fb923c]" />
            <strong className="text-[#c2410c]">⚡ Custom Host Rate ({Object.keys(customRates).length} Active)</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-md bg-white border border-line" />
            <span className="text-[#526560]">Standard price</span>
          </span>
        </div>

        <div className="text-2xs text-subtle">
          Standard price: <strong className="text-brand">{basePrice ? `${inr(basePrice)}/night` : "not set"}</strong> · change it in your listing
        </div>
      </div>

      {/* Monthly Calendar Grid */}
      <div className="overflow-x-auto">
        <div className="min-w-[680px]">
          {/* Days of week header */}
          <div className="grid grid-cols-7 gap-2 mb-2 text-center text-xs font-bold uppercase text-subtle tracking-wider">
            <div>Sun</div>
            <div>Mon</div>
            <div>Tue</div>
            <div>Wed</div>
            <div>Thu</div>
            <div>Fri</div>
            <div>Sat</div>
          </div>

          {/* Days cells */}
          <div className="grid grid-cols-7 gap-2">
            {/* Empty cells before first day */}
            {Array.from({ length: firstDayOfMonth(currentYear, currentMonth) }).map((_, idx) => (
              <div key={`empty-${idx}`} className="h-24 sm:h-28 rounded-2xl bg-[#fcfbf9]/50 border border-transparent" />
            ))}

            {/* Month days */}
            {Array.from({ length: daysInMonth(currentYear, currentMonth) }).map((_, dayIdx) => {
              const day = dayIdx + 1;
              const dateKey = formatDateKey(currentYear, currentMonth, day);
              const status = getDateStatus(dateKey);
              const customRate = customRates[dateKey];
              const activePrice = customRate ? customRate.price : basePrice;

              return (
                <div
                  key={dateKey}
                  onClick={() => {
                    if (status.type === "booked") {
                      setInspectingGuest(status.booking);
                    } else {
                      handleOpenDateModal(dateKey);
                    }
                  }}
                  className={`h-24 sm:h-28 rounded-2xl p-2.5 border transition-all cursor-pointer flex flex-col justify-between text-left relative overflow-hidden group ${
                    status.type === "booked"
                      ? "bg-brand text-white border-brand shadow-xs hover:ring-2 hover:ring-[#4ade80]"
                      : status.type === "blocked"
                      ? "bg-accent-wash text-accent-ink border-accent-soft shadow-xs hover:bg-[#fde68a]"
                      : customRate
                      ? "bg-[#fff7ed] text-[#9a3412] border-[#fb923c] shadow-xs hover:border-[#ea580c] hover:shadow-md"
                      : "bg-white text-brand border-line hover:border-brand hover:shadow-md"
                  }`}
                >
                  {/* Day number & surge/custom tag */}
                  <div className="flex items-center justify-between">
                    <span className={`text-xs sm:text-sm font-bold ${
                      status.type === "booked"
                        ? "text-white"
                        : status.type === "blocked"
                        ? "text-accent-ink"
                        : customRate
                        ? "text-[#c2410c] font-black"
                        : "text-brand"
                    }`}>
                      {day}
                    </span>
                    
                    {customRate && status.type === "available" && (
                      <span className="text-2xs px-1.5 py-0.2 rounded-full bg-[#ffedd5] text-[#c2410c] font-extrabold border border-[#fb923c]/60 flex items-center gap-0.5">
                        <span>⚡</span>
                        <span>Custom</span>
                      </span>
                    )}

                    {status.type === "blocked" && (
                      <span className="text-2xs">🔒</span>
                    )}
                  </div>

                  {/* Content description */}
                  <div>
                    {status.type === "booked" && (
                      <div className="space-y-0.5">
                        <span className="px-1.5 py-0.5 rounded bg-[#4ade80]/20 text-[#4ade80] text-2xs font-bold block truncate">
                          ✓ {status.booking.guestName.split(" ")[0]}
                        </span>
                        <span className="text-2xs text-white/70 block truncate">
                          {status.booking.guests} Guests
                        </span>
                      </div>
                    )}

                    {status.type === "blocked" && (
                      <div className="space-y-0.5">
                        <span className="text-2xs font-bold uppercase tracking-wider block truncate">
                          Blocked
                        </span>
                        <span className="text-2xs text-accent-ink/80 block truncate">
                          {status.entry.reason}
                        </span>
                      </div>
                    )}

                    {status.type === "available" && (
                      <div>
                        <div className="flex items-baseline gap-1">
                          <span className={`text-xs font-bold block ${
                            customRate ? "text-[#c2410c] font-black" : "text-brand"
                          }`}>
                            ₹{activePrice.toLocaleString("en-IN")}
                          </span>
                        </div>
                        {customRate?.note ? (
                          <span className="text-2xs text-[#9a3412] font-semibold block truncate">
                            {customRate.note}
                          </span>
                        ) : (
                          <span className="text-2xs text-success font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                            Click to Set Price
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Quick Date Range Blocker Form */}
      <div className="pt-6 border-t border-line grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-2xl bg-sand border border-line space-y-2">
          <div className="text-xs font-bold text-brand">Total Blocked Dates</div>
          <div className="text-2xs text-[#6c7f7a]">
            You have {blockedDates.length} {blockedDates.length === 1 ? "date" : "dates"} blocked.
          </div>
        </div>
      </div>
    </div>
  );
}
