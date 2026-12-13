"use client";

import { CloseIcon } from "@/components/icons";
import { useDashboard } from "../_lib/context";

export function DateEditorModal() {
  const {
    blockedDates,
    customRates,
    selectedCalendarDate,
    setSelectedCalendarDate,
    dateModalTab,
    setDateModalTab,
    customPriceInput,
    setCustomPriceInput,
    customRateNote,
    setCustomRateNote,
    applyToRange,
    setApplyToRange,
    applyRangeEnd,
    setApplyRangeEnd,
    blockingReason,
    setBlockingReason,
    basePrice,
    inr,
    roundTo100,
    handleSaveCustomPrice,
    handleResetCustomPrice,
    handleToggleBlockDate,
  } = useDashboard();
  if (!selectedCalendarDate) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-xl border border-line space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-[#eee]">
          <div>
            <span className="text-2xs font-bold uppercase tracking-wider text-accent-soft">
              Date Pricing &amp; Availability Control
            </span>
            <h3 className="font-serif font-bold text-lg text-brand">
              Manage Date: {selectedCalendarDate}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setSelectedCalendarDate(null)}
            className="p-1 rounded-full hover:bg-sand-deep"
          >
            <CloseIcon className="w-5 h-5 text-subtle" />
          </button>
        </div>

        {/* Modal Tabs */}
        <div className="flex border-b border-line gap-2">
          <button
            type="button"
            onClick={() => setDateModalTab("pricing")}
            className={`pb-2.5 px-3 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 ${
              dateModalTab === "pricing"
                ? "border-brand text-brand"
                : "border-transparent text-subtle hover:text-brand"
            }`}
          >
            <span>⚡ Set Custom Price</span>
            {customRates[selectedCalendarDate] && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#ffedd5] text-[#c2410c] text-2xs font-extrabold">
                Active
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setDateModalTab("blocking")}
            className={`pb-2.5 px-3 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 ${
              dateModalTab === "blocking"
                ? "border-brand text-brand"
                : "border-transparent text-subtle hover:text-brand"
            }`}
          >
            <span>🔒 Block / Unblock Date</span>
            {blockedDates.some((b) => b.date === selectedCalendarDate) && (
              <span className="px-1.5 py-0.2 rounded-full bg-danger-wash text-[#991c1c] text-2xs font-extrabold">
                Blocked
              </span>
            )}
          </button>
        </div>

        {/* TAB CONTENT 1: CUSTOM PRICING */}
        {dateModalTab === "pricing" && (
          <div className="space-y-4">
            <p className="text-xs text-subtle">
              Increase or discount your nightly price on this specific date. Perfect for local festivals, long weekends, or mid-week workations.
            </p>

            {/* Base rate comparison */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-sand border border-line text-xs">
              <span className="text-subtle">Standard Base Rate:</span>
              <strong className="text-brand font-serif text-sm">{basePrice ? `${inr(basePrice)} / night` : "Not set"}</strong>
            </div>

            {/* Nightly Price Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-brand flex items-center justify-between">
                <span>Nightly Rate for {selectedCalendarDate}</span>
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-subtle">₹</span>
                <input
                  type="number"
                  min="1000"
                  step="100"
                  value={customPriceInput}
                  onChange={(e) => setCustomPriceInput(e.target.value)}
                  placeholder="e.g. 8500"
                  className="w-full pl-8 pr-4 py-2.5 rounded-xl border border-line text-sm font-bold text-brand bg-white focus:outline-none focus:ring-2 focus:ring-brand"
                />
              </div>
            </div>

            {/* Quick Bump Preset Buttons */}
            <div className="space-y-1.5">
              <span className="text-2xs font-bold text-subtle block">Quick Preset Rate Bumps:</span>
              <div className="flex flex-wrap gap-1.5">
                {(basePrice
                  ? [
                      { label: `Standard (${inr(basePrice)})`, val: String(basePrice) },
                      { label: `−10% (${inr(roundTo100(basePrice * 0.9))})`, val: String(roundTo100(basePrice * 0.9)) },
                      { label: `+10% (${inr(roundTo100(basePrice * 1.1))})`, val: String(roundTo100(basePrice * 1.1)) },
                      { label: `+25% (${inr(roundTo100(basePrice * 1.25))})`, val: String(roundTo100(basePrice * 1.25)) },
                    ]
                  : []
                ).map((btn) => (
                  <button
                    key={btn.val}
                    type="button"
                    onClick={() => setCustomPriceInput(btn.val)}
                    className={`px-2.5 py-1 rounded-xl text-2xs font-bold border transition-colors ${
                      customPriceInput === btn.val
                        ? "bg-brand text-white border-brand"
                        : "bg-sand-deep text-brand border-line hover:bg-sand-deep"
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Note / Reason */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-brand block">
                Reason / Event Note (Optional)
              </label>
              <input
                type="text"
                value={customRateNote}
                onChange={(e) => setCustomRateNote(e.target.value)}
                placeholder="e.g. Madikeri Dasara, Corporate Workation, Weekend Surge"
                className="w-full px-3.5 py-2 rounded-xl border border-line text-xs bg-sand text-brand focus:outline-none focus:ring-2 focus:ring-brand"
              />
            </div>

            {/* Multi-Date Range Option */}
            <div className="p-3 rounded-2xl bg-sand border border-line space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-brand">
                <input
                  type="checkbox"
                  checked={applyToRange}
                  onChange={(e) => setApplyToRange(e.target.checked)}
                  className="rounded text-brand focus:ring-brand"
                />
                <span>Apply this rate across multiple consecutive days</span>
              </label>

              {applyToRange && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-subtle">Until End Date:</span>
                  <input
                    type="date"
                    min={selectedCalendarDate}
                    value={applyRangeEnd}
                    onChange={(e) => setApplyRangeEnd(e.target.value)}
                    className="px-2.5 py-1 rounded-xl border border-line bg-white text-xs font-bold"
                  />
                </div>
              )}
            </div>

            {/* What this price means (no tax maths in the browser: exact amounts are on each booking) */}
            {(() => {
              const num = parseInt(customPriceInput.replace(/\D/g, ""), 10) || 0;
              if (!num) return null;
              return (
                <div className="p-3.5 rounded-2xl bg-sand border border-line text-xs text-muted">
                  Room price for this night: <strong className="text-brand">{inr(num)}</strong>. Payana&apos;s 4% host fee
                  ({inr(num * 0.04)}) and GST on that fee are deducted from your payout; the exact amounts are shown on each
                  booking and in your payout statement.
                </div>
              );
            })()}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {customRates[selectedCalendarDate] ? (
                <button
                  type="button"
                  onClick={() => handleResetCustomPrice(selectedCalendarDate)}
                  className="px-3.5 py-2 rounded-xl border border-danger text-danger hover:bg-danger-wash text-xs font-bold transition-colors"
                >
                  Back to standard price{basePrice ? ` (${inr(basePrice)})` : ""}
                </button>
              ) : <div />}

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setSelectedCalendarDate(null)}
                  className="px-4 py-2 rounded-xl border border-line text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveCustomPrice(selectedCalendarDate)}
                  className="btn btn-primary btn-md flex items-center gap-1.5"
                >
                  <span>✓ Save &amp; Update Price</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB CONTENT 2: BLOCKING */}
        {dateModalTab === "blocking" && (
          <>
            {blockedDates.some((b) => b.date === selectedCalendarDate) ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-accent-wash border border-accent-soft text-xs text-accent-ink">
                  🔒 <strong>This date is currently blocked</strong> for:
                  <div className="mt-1 font-bold text-sm">
                    {blockedDates.find((b) => b.date === selectedCalendarDate)?.reason}
                  </div>
                </div>
                <p className="text-xs text-subtle">
                  Unblocking this date will immediately make your stay available for guest reservations on the Payana platform.
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCalendarDate(null)}
                    className="px-4 py-2 rounded-xl border border-line text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleBlockDate(selectedCalendarDate)}
                    className="px-5 py-2.5 rounded-xl bg-success hover:bg-success text-white text-xs font-bold"
                  >
                    Unblock &amp; Make Available
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-subtle">
                  Block this date so travelers cannot make instant bookings. Perfect for family celebrations, private offline retreats, or estate maintenance.
                </p>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-brand">Select Reason for Blocking</label>
                  <select
                    value={blockingReason}
                    onChange={(e) => setBlockingReason(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-line text-xs bg-sand text-brand focus:outline-none focus:ring-2 focus:ring-brand"
                  >
                    <option value="Personal / Family Stay">Personal / Family Stay</option>
                    <option value="Annual Coffee Harvesting & Pulping">Annual Coffee Harvesting &amp; Pulping</option>
                    <option value="Private Estate Renovation & Painting">Private Estate Renovation &amp; Painting</option>
                    <option value="Offline Direct Phone Booking">Offline Direct Phone Booking</option>
                    <option value="Private Wedding / Traditional Function">Private Wedding / Traditional Function</option>
                  </select>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCalendarDate(null)}
                    className="px-4 py-2 rounded-xl border border-line text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleBlockDate(selectedCalendarDate)}
                    className="btn btn-primary btn-md"
                  >
                    🔒 Block This Date
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
