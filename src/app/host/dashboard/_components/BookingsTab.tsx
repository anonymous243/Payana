"use client";

import Link from "next/link";
import { CalendarIcon, ClockIcon, CheckCircle2Icon } from "@/components/icons";
import { useI18n } from "@/lib/i18n";
import { useDashboard } from "../_lib/context";

const DISPUTE = "Escrow Frozen / Dispute Raised"; // stored status value; shown as "Problem reported"

function statusLabel(status: string): string {
  if (status === "Checked-in") return "Checked in";
  if (status === DISPUTE) return "Problem reported";
  return status;
}

function statusClass(status: string): string {
  if (status === DISPUTE) return "bg-danger-wash text-danger border border-danger";
  if (status === "Checked-in") return "bg-success-wash text-success border border-success";
  if (status === "Confirmed") return "bg-brand text-white";
  if (status === "Completed") return "bg-sand text-muted";
  return "bg-danger-wash text-danger";
}

export function BookingsTab() {
  const { t } = useI18n();
  const {
    bookings,
    bookingFilter,
    setBookingFilter,
    searchQuery,
    setSearchQuery,
    setInspectingGuest,
    handleCancelBooking,
    handleCheckInGuest,
    handleReportNoShow,
    filteredBookings,
    inr,
  } = useDashboard();

  const filters = [
    { id: "all", label: "All", count: bookings.length },
    { id: "confirmed", label: "Upcoming", count: bookings.filter((b) => b.status === "Confirmed").length },
    { id: "checked_in", label: "Checked in", count: bookings.filter((b) => b.status === "Checked-in").length },
    { id: "completed", label: "Completed", count: bookings.filter((b) => b.status === "Completed").length },
  ] as const;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Filters & search */}
      <div className="card p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setBookingFilter(f.id)}
              className={`min-h-9 px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                bookingFilter === f.id ? "bg-brand text-white shadow-xs" : "bg-sand-deep text-brand"
              }`}
            >
              <span>{f.label}</span>
              <span
                className={`px-1.5 rounded-full text-2xs ${
                  bookingFilter === f.id ? "bg-white/20 text-white" : "bg-black/10 text-brand"
                }`}
              >
                {f.count}
              </span>
            </button>
          ))}
        </div>

        <input
          type="text"
          placeholder="Search guest, booking or listing…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="min-h-9 px-3.5 py-1.5 rounded-xl border border-line text-xs focus:outline-none focus:ring-2 focus:ring-brand w-full md:w-64 bg-sand"
        />
      </div>

      {filteredBookings.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-line space-y-3">
          <h3 className="font-serif font-bold text-lg text-brand">
            {bookings.length === 0 ? "No bookings yet" : t("host.noBookingsFilter")}
          </h3>
          <p className="text-xs text-subtle">
            {bookings.length === 0
              ? "Paid bookings for your listings will appear here. You also get an email for each new booking."
              : "Try another filter or clear the search."}
          </p>
          {bookings.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setBookingFilter("all");
                setSearchQuery("");
              }}
              className="btn btn-primary btn-sm"
            >
              {t("host.viewAllBookings")}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredBookings.map((booking) => {
            const isDispute = booking.status === DISPUTE;
            return (
              <div
                key={booking.id}
                className={`bg-white rounded-3xl p-5 sm:p-6 border space-y-4 ${
                  isDispute
                    ? "border-danger ring-2 ring-danger/20"
                    : booking.status === "Checked-in"
                    ? "border-success"
                    : "border-line"
                }`}
              >
                {/* Guest, dates, status */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-line">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="w-12 h-12 rounded-full border-2 border-brand shrink-0 bg-sand-deep flex items-center justify-center font-serif font-bold text-brand">
                      {String(booking.guestName || "G").trim().charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-bold text-base sm:text-lg text-brand truncate">{booking.guestName}</h3>
                      <div className="text-xs text-subtle mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span>
                          {booking.guests} {booking.guests === 1 ? "guest" : "guests"}
                        </span>
                        <span aria-hidden>•</span>
                        <span className="font-mono font-bold text-brand">#{booking.id}</span>
                        {booking.bookedAt && (
                          <>
                            <span aria-hidden>•</span>
                            <span>Booked {booking.bookedAt}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                    <span className="px-3 py-1 rounded-full bg-sand-deep text-brand text-xs font-bold flex items-center gap-1">
                      <CalendarIcon className="w-3.5 h-3.5" />
                      <span>
                        {booking.checkIn} → {booking.checkOut} ({booking.nights} {booking.nights === 1 ? "night" : "nights"})
                      </span>
                    </span>
                    <span className={`px-3 py-1 rounded-full text-xs font-bold ${statusClass(booking.status)}`}>
                      {statusLabel(booking.status)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  {/* Listing, requests, payout state */}
                  <div className="md:col-span-7 space-y-2.5">
                    <div className="text-xs text-muted">
                      <strong className="text-brand">Listing:</strong> {booking.propertyTitle}
                    </div>

                    {booking.specialRequests && (
                      <div className="p-3.5 rounded-2xl bg-sand border border-line text-xs text-ink">
                        <strong className="text-brand">Guest&apos;s note:</strong>
                        <p className="mt-0.5">{booking.specialRequests}</p>
                      </div>
                    )}

                    {booking.status === "Checked-in" && booking.escrowSettlesAt && (
                      <div className="p-3 rounded-2xl bg-success-wash border border-success/30 text-xs text-success flex items-start gap-2">
                        <ClockIcon className="w-4 h-4 shrink-0 mt-0.5" />
                        <div>
                          <strong>Payout pending:</strong> {inr(booking.hostNetPayout)} becomes eligible on{" "}
                          {new Date(booking.escrowSettlesAt).toLocaleString("en-IN")} if the guest reports no problem, and
                          is paid in the next payout batch to your verified bank account.
                        </div>
                      </div>
                    )}

                    {isDispute && (
                      <div className="p-4 rounded-2xl bg-danger-wash border border-danger/40 text-xs text-danger space-y-2">
                        <div className="font-bold text-sm">The guest reported a problem · payout on hold</div>
                        <p className="leading-relaxed">
                          {booking.disputeReason && (
                            <>
                              Guest reported: <strong>&ldquo;{booking.disputeReason}&rdquo;</strong>.{" "}
                            </>
                          )}
                          Your payout of {inr(booking.hostNetPayout)} is on hold until Payana support has reviewed it.
                        </p>
                        {booking.disputeNotes && (
                          <p className="bg-white/80 p-2.5 rounded-xl border border-danger/20">
                            <strong>Guest&apos;s note:</strong> {booking.disputeNotes}
                          </p>
                        )}
                        <a
                          href={`mailto:support@payana.in?subject=${encodeURIComponent(`Guest problem report: booking ${booking.id}`)}`}
                          className="btn btn-secondary btn-sm inline-flex"
                        >
                          Email Payana support
                        </a>
                      </div>
                    )}

                    {(booking.status === "Cancelled" || booking.status === "Refund Pending") && (
                      <div className="p-3 rounded-2xl bg-sand border border-line text-xs text-muted">
                        This booking was cancelled. The dates are free again and no payout is made for it.
                      </div>
                    )}
                  </div>

                  {/* Money (server figures) and actions */}
                  <div className="md:col-span-5 bg-sand p-4 rounded-2xl border border-line flex flex-col gap-3">
                    <div className="flex justify-between items-baseline gap-3">
                      <div className="text-xs text-muted space-y-0.5">
                        <div>Guest paid {inr(booking.totalAmount)}</div>
                        <div>Payana fee + GST −{inr(booking.hostFee + booking.hostFeeGst)}</div>
                      </div>
                      <div className="text-right">
                        <span className="text-2xs text-muted block">Your payout</span>
                        <span className="text-2xl font-bold font-serif text-brand">{inr(booking.hostNetPayout)}</span>
                      </div>
                    </div>

                    {booking.status === "Confirmed" && booking.noShowReportedAt && (
                      <div className="py-2.5 px-3 rounded-xl bg-accent-wash text-accent-ink text-xs font-semibold">
                        No-show reported. Payana support is reviewing this booking.
                      </div>
                    )}

                    {booking.status === "Confirmed" && !booking.noShowReportedAt && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleCheckInGuest(booking.id)}
                          className="btn btn-primary btn-md flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle2Icon className="w-4 h-4" />
                          <span>Guest checked in</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReportNoShow(booking.id)}
                          className="btn btn-secondary btn-md"
                        >
                          Guest didn&apos;t arrive
                        </button>
                      </div>
                    )}

                    {booking.status === "Checked-in" && (
                      <div className="py-2.5 px-3 rounded-xl bg-success-wash text-success text-xs font-semibold">
                        Checked in. The booking completes automatically after check-out.
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-2 border-t border-line">
                      <button
                        type="button"
                        onClick={() => setInspectingGuest(booking)}
                        className="btn btn-secondary btn-sm"
                      >
                        Guest details
                      </button>
                      {booking.status !== "Cancelled" && booking.status !== "Refund Pending" && (
                        <Link href={`/messages/${encodeURIComponent(booking.id)}`} className="btn btn-secondary btn-sm">
                          Message guest
                        </Link>
                      )}
                      {booking.status === "Confirmed" && (
                        <button
                          type="button"
                          onClick={() => handleCancelBooking(booking.id)}
                          className="btn btn-sm text-danger hover:bg-danger-wash ml-auto"
                        >
                          Cancel booking
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
