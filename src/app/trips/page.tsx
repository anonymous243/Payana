"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  PayanaLogo,
  MapPinIcon,
  ShieldCheckIcon,
  CloseIcon,
  StarIcon,
} from "@/components/icons";
import { useI18n } from "@/lib/i18n";
import { ReviewModal } from "@/components/ReviewModal";

interface TripBooking {
  id: string;
  stayId: string;
  stayName: string;
  category: string;
  city: string;
  state: string;
  address: string;
  landmark: string;
  coverImage: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  hostName: string;
  hostAvatar: string;
  hostPhone: string;
  totalPaid: number;
  basePrice: number;
  guestFee: number;
  guestFeeGst: number;
  savingsVsTypicalOta?: number;
  savingsVsAirbnb?: number;
  status: "Confirmed" | "Checked-in" | "Completed" | "Cancelled" | "Escrow Frozen / Dispute Raised" | string;
  checkInTime?: string;
  checkOutTime?: string;
  disputeReason?: string;
  disputeOpenedAt?: string;
  disputeTicket?: string;
  disputeNotes?: string;
  mealPlan: string;
  specialRequests: string;
  /** The guest's own review rating, if they wrote one. */
  myReviewRating?: number | null;
}

const DISRUPTION_REASONS = [
  { id: "unreachable", title: "Host unreachable / locked out of premises", desc: "Caretaker absent, gate locked, or host not answering calls/WhatsApp." },
  { id: "misrepresented", title: "Severe property misrepresentation / unhygienic", desc: "Cleanliness issues, broken amenities, or drastically differs from photos." },
  { id: "extra_cash", title: "Host demanding off-platform cash payments", desc: "Caretaker asking for unauthorized AC, linen, or cleaning surcharges." },
  { id: "safety", title: "Safety concern or basic utility outage", desc: "No electricity, water supply failure, or compromised security." },
];

export default function TripsPage() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [userBookings, setUserBookings] = useState<TripBooking[]>([]);
  
  // Escrow Dispute Modal State
  const [disputeModalBooking, setDisputeModalBooking] = useState<TripBooking | null>(null);
  const [selectedReason, setSelectedReason] = useState(DISRUPTION_REASONS[0].title);
  const [disputeNotes, setDisputeNotes] = useState("");
  const [isFreezing, setIsFreezing] = useState(false);
  const [actionSuccessToast, setActionSuccessToast] = useState<string | null>(null);

  // Review form (completed stays)
  const [reviewBooking, setReviewBooking] = useState<TripBooking | null>(null);

  // Cancellation Modal State
  const [cancelModalBooking, setCancelModalBooking] = useState<TripBooking | null>(null);
  const [cancelPreview, setCancelPreview] = useState<any | null>(null);
  const [loadingCancelPreview, setLoadingCancelPreview] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Only real bookings from the server for the signed-in guest. No sample trips, no browser copies,
  // no made-up prices or host contacts.
  const [loadState, setLoadState] = useState<"loading" | "ready" | "signed_out" | "error">("loading");

  useEffect(() => {
    fetch("/api/bookings?scope=trips")
      .then(async (res) => {
        if (res.status === 401) {
          setLoadState("signed_out");
          return;
        }
        if (!res.ok) throw new Error("load failed");
        const data = await res.json();
        const rows: any[] = Array.isArray(data?.bookings) ? data.bookings : [];
        const trips: TripBooking[] = rows
          .filter((b) => b.status !== "Pending Payment")
          .map((b) => {
            const checkIn = String(b.check_in || "").slice(0, 10);
            const checkOut = String(b.check_out || "").slice(0, 10);
            const nights =
              checkIn && checkOut
                ? Math.max(1, Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86400000))
                : 0;
            return {
              id: b.booking_ref || b.id,
              stayId: String(b.property_id || ""),
              stayName: b.property_title || "Your stay",
              category: b.property_category || "",
              city: b.property_city || "",
              state: b.property_state || "",
              address: "",
              landmark: "",
              coverImage: b.property_cover_image || "",
              checkIn,
              checkOut,
              checkInTime: b.property_check_in_time || "",
              checkOutTime: b.property_check_out_time || "",
              nights,
              guests: Number(b.guests) || 0,
              hostName: b.host_name || "",
              hostAvatar: "",
              hostPhone: "",
              totalPaid: parseFloat(b.total_paid) || 0,
              basePrice: 0,
              guestFee: 0,
              guestFeeGst: 0,
              status: b.status,
              disputeReason: b.dispute_reason,
              disputeOpenedAt: b.dispute_opened_at,
              disputeTicket: b.dispute_ticket,
              disputeNotes: b.dispute_notes,
              mealPlan: "",
              specialRequests: b.special_requests || "",
              myReviewRating: b.my_review_rating ? Number(b.my_review_rating) : null,
            };
          });
        setUserBookings(trips);
        // Link from the review email: /trips?review=PYN-...
        const wanted = new URLSearchParams(window.location.search).get("review");
        const target = wanted ? trips.find((x) => x.id === wanted && x.status === "Completed" && !x.myReviewRating) : undefined;
        if (target) {
          setActiveTab("past");
          setReviewBooking(target);
        }
        setLoadState("ready");
      })
      .catch(() => setLoadState("error"));
  }, []);


  const upcomingList = userBookings.filter(
    (b) => b.status === "Confirmed" || b.status === "Checked-in" || b.status === "Escrow Frozen / Dispute Raised"
  );
  const pastList = userBookings.filter((b) => b.status === "Completed");
  const cancelledList = userBookings.filter((b) => b.status === "Cancelled" || b.status === "Refund Pending");

  const handlePrintVoucher = (_booking: TripBooking) => {
    window.print();
  };

  // Reports a problem with the stay. The server records it and puts the host payout on hold;
  // nothing is shown as done unless the server confirms it.
  const handleFreezeEscrow = async () => {
    if (!disputeModalBooking) return;
    setIsFreezing(true);
    try {
      const res = await fetch("/api/bookings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingRef: disputeModalBooking.id,
          status: "Escrow Frozen / Dispute Raised",
          disputeReason: selectedReason,
          disputeNotes: disputeNotes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "We could not record your report. Please email support@payana.in.");

      const nowIso = new Date().toISOString();
      setUserBookings((prev) =>
        prev.map((b) =>
          b.id === disputeModalBooking.id
            ? {
                ...b,
                status: "Escrow Frozen / Dispute Raised",
                disputeReason: selectedReason,
                disputeOpenedAt: nowIso,
                disputeTicket: data.ticket,
                disputeNotes: disputeNotes,
              }
            : b
        )
      );
      setDisputeModalBooking(null);
      setDisputeNotes("");
      setActionSuccessToast(`Problem reported (ticket ${data.ticket || ""}). The host payout is on hold and Payana support will contact you by email.`);
      setTimeout(() => setActionSuccessToast(null), 6000);
    } catch (err: any) {
      setActionSuccessToast(err.message || "We could not record your report. Please email support@payana.in.");
      setTimeout(() => setActionSuccessToast(null), 6000);
    } finally {
      setIsFreezing(false);
    }
  };

  // Withdraws a problem report the guest raised (server restores the previous status).
  const handleUnfreezeEscrow = async (bookingId: string) => {
    try {
      const res = await fetch("/api/bookings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingRef: bookingId, status: "Confirmed" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not withdraw the report.");
      setUserBookings((prev) =>
        prev.map((b) =>
          b.id === bookingId
            ? { ...b, status: data.status || "Confirmed", disputeReason: undefined, disputeOpenedAt: undefined, disputeTicket: undefined }
            : b
        )
      );
      setActionSuccessToast("Report withdrawn. Your booking is back to normal.");
    } catch (err: any) {
      setActionSuccessToast(err.message || "Could not withdraw the report.");
    }
    setTimeout(() => setActionSuccessToast(null), 4000);
  };

  const handleOpenCancelModal = async (trip: TripBooking) => {
    setCancelModalBooking(trip);
    setCancelPreview(null);
    setCancelReason("");
    setCancelError(null);
    setLoadingCancelPreview(true);

    try {
      const res = await fetch(`/api/bookings/${trip.id}/cancel-preview`, {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data.preview) {
        setCancelPreview(data.preview);
      } else {
        setCancelError(data.error || "Failed to load cancellation preview.");
      }
    } catch {
      setCancelError("Network error loading cancellation preview.");
    } finally {
      setLoadingCancelPreview(false);
    }
  };

  const handleConfirmCancellation = async () => {
    if (!cancelModalBooking) return;
    setIsCancelling(true);
    setCancelError(null);

    const calc = cancelPreview?.cancellation_calculation;
    const payload: any = {
      reason: cancelReason || "Guest requested cancellation",
    };

    if (calc?.line_items?.total_refund_paise !== undefined) {
      payload.expected_refund_paise = calc.line_items.total_refund_paise;
    }
    if (calc?.cutoff_hours !== undefined) {
      payload.expected_cutoff_hours = calc.cutoff_hours;
    }

    try {
      const res = await fetch(`/api/bookings/${cancelModalBooking.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.status === 409) {
        setCancelError("The cancellation cutoff tier changed while reviewing. Please review the updated refund breakdown below and confirm.");
        if (data.recomputed) {
          setCancelPreview((prev: any) => ({
            ...prev,
            cancellation_calculation: data.recomputed,
          }));
        }
        setIsCancelling(false);
        return;
      }

      if (!res.ok) {
        setCancelError(data.error || "Cancellation could not be completed.");
        setIsCancelling(false);
        return;
      }

      setUserBookings((prev) =>
        prev.map((b) =>
          b.id === cancelModalBooking.id
            ? { ...b, status: "Cancelled" as any }
            : b
        )
      );

      setCancelModalBooking(null);
      setActionSuccessToast(`Booking #${cancelModalBooking.id} has been cancelled. ${data.message || ""}`);
      setActiveTab("cancelled");
    } catch {
      setCancelError("Network error submitting cancellation.");
    } finally {
      setIsCancelling(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-brand flex flex-col justify-between">
      {/* Top Navigation */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-6">
          <Link href="/" className="hover:opacity-90">
            <PayanaLogo className="h-8 sm:h-9" />
          </Link>
          <span className="hidden md:inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sand-deep text-brand text-xs font-bold">
            Traveler Itinerary Hub
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/wishlist"
            className="btn btn-secondary btn-sm max-[359px]:hidden"
          >
            Wishlist
          </Link>
          <Link
            href="/stays"
            className="btn btn-primary btn-sm"
          >
            Explore Stays
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        
        {/* Toast Alert */}
        {actionSuccessToast && (
          <div className="bg-brand text-white px-5 py-4 rounded-2xl shadow-xl flex items-center justify-between gap-3 border border-[#a7f3d0] animate-in fade-in duration-200">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
              <ShieldCheckIcon className="w-5 h-5 text-[#4ade80] shrink-0" />
              <span>{actionSuccessToast}</span>
            </div>
            <button type="button" onClick={() => setActionSuccessToast(null)} className="text-white/60 hover:text-white text-xs font-bold">
              Dismiss
            </button>
          </div>
        )}

        {/* Banner: Savings & Welcome */}
        <section className="bg-brand rounded-3xl p-6 sm:p-8 text-white shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <span className="px-3 py-1 rounded-full bg-accent-soft text-brand text-xs font-black uppercase tracking-wider">
              Payana Journeys
            </span>
            <h1 className="text-2xl sm:text-3xl font-serif font-bold text-white">
              {t("trips.title")}
            </h1>
            <p className="text-xs sm:text-sm text-[#bedad1] max-w-lg leading-relaxed">
              {t("trips.subtitle")}
            </p>
          </div>

        </section>

        {/* Tab Selection */}
        <div className="flex border-b border-line gap-1 sm:gap-4 overflow-x-auto no-scrollbar">
          {[
            { id: "upcoming", label: `${t("trips.upcomingTab")} (${upcomingList.length})` },
            { id: "past", label: `${t("trips.pastTab")} (${pastList.length})` },
            { id: "cancelled", label: `${t("trips.cancelledTab")} (${cancelledList.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`py-3 px-4 text-xs sm:text-sm font-bold border-b-2 whitespace-nowrap transition-all ${
                activeTab === tab.id
                  ? "border-brand text-brand bg-white rounded-t-xl"
                  : "border-transparent text-subtle hover:text-brand"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* TAB 1: UPCOMING TRIPS */}
        {activeTab === "upcoming" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {loadState === "signed_out" ? (
              <div className="bg-white rounded-3xl p-12 text-center border border-line space-y-3">
                <h3 className="text-lg font-serif font-bold text-brand">Sign in to see your trips</h3>
                <Link href="/login?next=/trips" className="btn btn-primary btn-sm inline-flex">
                  Sign in
                </Link>
              </div>
            ) : loadState === "error" ? (
              <div className="bg-white rounded-3xl p-12 text-center border border-line space-y-3">
                <h3 className="text-lg font-serif font-bold text-brand">We couldn&apos;t load your trips</h3>
                <p className="text-xs text-subtle">Please refresh the page. If this keeps happening, email support@payana.in.</p>
              </div>
            ) : loadState === "loading" ? (
              <div className="bg-white rounded-3xl p-12 text-center border border-line text-xs text-subtle">Loading your trips…</div>
            ) : upcomingList.length === 0 ? (
              <div className="bg-white rounded-3xl p-12 text-center border border-line space-y-4">
                <div className="text-4xl"></div>
                <h3 className="text-lg font-serif font-bold text-brand">{t("trips.noUpcomingTitle")}</h3>
                <p className="text-xs text-subtle max-w-sm mx-auto">
                  {t("trips.noUpcomingDesc")}
                </p>
                <Link
                  href="/stays"
                  className="btn btn-primary btn-md"
                >
                  {t("trips.browseCurated")}
                </Link>
              </div>
            ) : (
              upcomingList.map((trip) => {
                const isFrozen = trip.status === "Escrow Frozen / Dispute Raised";

                return (
                  <div
                    key={trip.id}
                    className={`bg-white rounded-3xl border ${
                      isFrozen ? "border-red-300 ring-2 ring-red-400/20" : "border-line"
                    } shadow-md overflow-hidden hover:shadow-md transition-shadow`}
                  >
                    {/* Top Status Header */}
                    <div className={`px-6 py-3 border-b flex flex-wrap items-center justify-between gap-3 text-xs ${
                      isFrozen ? "bg-red-50 border-red-200" : "bg-[#f5f1e8] border-line"
                    }`}>
                      <div className="flex items-center gap-2">
                        <span className={`w-2.5 h-2.5 rounded-full ${isFrozen ? "bg-red-600" : "bg-success"}`} />
                        <strong className={isFrozen ? "text-red-700" : "text-brand"}>
                          {isFrozen ? "Problem reported · payout on hold" : "Confirmed"}
                        </strong>
                        <span className="text-[#71847f]">· Booking ID:</span>
                        <span className="font-mono font-bold text-brand">{trip.id}</span>
                      </div>

                    </div>

                    {/* Main Boarding-Pass Grid */}
                    <div className="p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                      
                      {/* Stay Image & Location */}
                      <div className="lg:col-span-5 space-y-4">
                        <div className="relative rounded-2xl overflow-hidden aspect-[4/3] border border-line">
                          {trip.coverImage ? (
                            <img loading="lazy" decoding="async" src={trip.coverImage} alt={trip.stayName} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full bg-sand-deep" />
                          )}
                          {trip.category && (
                            <div className="absolute top-3 left-3 px-3 py-1 bg-black/60 backdrop-blur-md rounded-full text-white text-2xs font-bold">
                              {trip.category}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <h2 className="font-serif font-bold text-lg sm:text-xl text-brand leading-snug">
                            {trip.stayName}
                          </h2>
                          <div className="text-xs text-muted flex items-start gap-1.5">
                            <MapPinIcon className="w-4 h-4 text-accent-ink shrink-0 mt-0.5" />
                            <span>
                              <strong>{[trip.city, trip.state].filter(Boolean).join(", ")}</strong>
                            </span>
                          </div>
                        </div>

                        {/* Driving Directions CTA */}
                        <a
                          href={`https://maps.google.com/?q=${encodeURIComponent(`${trip.stayName}, ${trip.city}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sand-deep text-brand text-xs font-bold hover:bg-sand-deep transition-colors"
                        >
                          <span>Open in Google Maps</span>
                        </a>
                      </div>

                      {/* Stay Dates, Host Card & Actions */}
                      <div className="lg:col-span-7 space-y-5">
                        
                        {/* Dates & Guests Block */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 rounded-2xl bg-[#faf8f3] border border-line">
                          <div>
                            <div className="text-2xs uppercase font-bold text-[#71847f]">Check-In</div>
                            <div className="text-sm font-bold text-brand mt-0.5">{trip.checkIn}</div>
                            {trip.checkInTime && <div className="text-2xs text-[#586b66]">From {trip.checkInTime}</div>}
                          </div>

                          <div>
                            <div className="text-2xs uppercase font-bold text-[#71847f]">Check-Out</div>
                            <div className="text-sm font-bold text-brand mt-0.5">{trip.checkOut}</div>
                            {trip.checkOutTime && <div className="text-2xs text-[#586b66]">Until {trip.checkOutTime}</div>}
                          </div>

                          <div className="col-span-2 sm:col-span-1">
                            <div className="text-2xs uppercase font-bold text-[#71847f]">Party Size</div>
                            <div className="text-sm font-bold text-brand mt-0.5">
                              {trip.guests} Guests · {trip.nights} Nights
                            </div>
                          </div>
                        </div>

                        {/* Host card: name only. Guest and host talk through Payana messages (no phone/email shown). */}
                        <div className="card p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                          <div>
                            <div className="text-2xs font-bold uppercase tracking-wider text-accent-ink">Your host</div>
                            <div className="text-sm font-bold text-brand">{trip.hostName || "Verified Payana host"}</div>
                            <div className="text-2xs text-[#697d77]">
                              {trip.status === "Cancelled" || trip.status === "Refund Pending"
                                ? "Questions about this booking? Contact Payana support."
                                : "Ask about directions, arrival time or the stay. Keep payments on Payana."}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2 shrink-0 self-stretch sm:self-auto">
                            {trip.status !== "Cancelled" && trip.status !== "Refund Pending" && (
                              <Link
                                href={`/messages/${encodeURIComponent(trip.id)}`}
                                className="btn btn-secondary btn-sm text-center"
                              >
                                Message host
                              </Link>
                            )}
                            <Link
                              href={`/support?booking=${encodeURIComponent(trip.id)}`}
                              className="btn btn-secondary btn-sm text-center"
                            >
                              Contact support
                            </Link>
                          </div>
                        </div>

                        {/* ── GENUINE TRUST: ESCROW STATUS & EMERGENCY DISRUPTION ── */}
                        {!isFrozen ? (
                          <div className="p-4 rounded-2xl bg-success-wash border border-[#a7f3d0] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5 text-xs">
                            <div className="flex items-start gap-3">
                              <div className="w-8 h-8 rounded-full bg-success text-white flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                                <ShieldCheckIcon className="w-4 h-4" />
                              </div>
                              <div>
                                <div className="font-bold text-brand flex items-center gap-1.5">
                                  <span>The host is paid after you check in</span>
                                </div>
                                <p className="text-[#2c483f] mt-0.5 leading-relaxed">
                                  If something is wrong when you arrive (you cannot get in, the host is unreachable, or the stay is not as described), report it and we hold the host's payout while we review it.
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => setDisputeModalBooking(trip)}
                              className="px-3.5 py-2.5 rounded-xl bg-white border border-[#f87171] text-danger hover:bg-danger-wash font-bold text-xs transition-all shadow-xs shrink-0 self-stretch sm:self-auto flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                            >
                              <span>Report a problem</span>
                            </button>
                          </div>
                        ) : (
                          <div className="p-4 sm:p-5 rounded-2xl bg-danger-wash border-2 border-[#ef4444] text-xs space-y-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-2">
                                <span className="w-3 h-3 rounded-full bg-danger" />
                                <span className="font-bold text-danger text-sm">
                                  Problem reported · payout on hold
                                </span>
                              </div>
                              {trip.disputeTicket && (
                                <span className="font-mono text-xs font-bold px-2 py-0.5 bg-white border border-line text-danger rounded-md">
                                  #{trip.disputeTicket}
                                </span>
                              )}
                            </div>

                            <div className="bg-white/80 rounded-xl p-3 border border-[#fecaca] text-[#7f1d1d] space-y-1">
                              <p><strong>Reported Reason:</strong> {trip.disputeReason || "Not given"}</p>
                              <p><strong>What happens now:</strong> the host&apos;s payout is on hold while Payana support reviews your report. We will contact you by email{trip.disputeTicket ? ` about ticket ${trip.disputeTicket}` : ""}.</p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <Link
                                href={`/support?booking=${encodeURIComponent(trip.id)}`}
                                className="btn btn-primary btn-sm flex items-center gap-1.5"
                              >
                                <span>Contact Payana support</span>
                              </Link>
                              <button
                                type="button"
                                onClick={() => handleUnfreezeEscrow(trip.id)}
                                className="px-3.5 py-2 bg-white border border-line-strong text-ink hover:bg-sand font-semibold text-xs rounded-xl transition-colors ml-auto cursor-pointer"
                              >
                                Problem solved, withdraw report
                              </button>
                            </div>
                          </div>
                        )}


                        {/* Meal notes */}
                        {trip.mealPlan && (
                          <div className="p-3.5 rounded-xl bg-[#f2f7f4] border border-[#d3e5dc] text-xs text-[#22443a] flex items-start gap-2.5">
                            <span className="text-base"></span>
                            <div>
                              <strong className="text-brand">Confirmed Meal Preference:</strong> {trip.mealPlan}
                            </div>
                          </div>
                        )}

                        {/* Print Voucher & GST Invoice */}
                        <div className="pt-2 border-t border-line flex flex-wrap items-center justify-between gap-3">
                          <div className="text-xs">
                            <span className="text-[#728580]">Total Paid (All Taxes &amp; GST Inc.):</span>{" "}
                            <strong className="text-sm font-bold font-serif text-brand">
                              ₹{trip.totalPaid.toLocaleString("en-IN")}
                            </strong>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handlePrintVoucher(trip)}
                              className="btn btn-secondary btn-sm"
                            >
                              Printable Voucher
                            </button>
                            {/* Real Server-Generated GST Tax Invoice (PDF) */}
                            <a
                              href={`/api/bookings/${trip.id}/invoice?format=pdf`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-4 py-2 rounded-xl bg-[#f5efe2] text-xs font-bold text-brand hover:bg-[#ece2d0] transition-colors cursor-pointer inline-flex items-center gap-1.5"
                            >
                              <span>Tax Invoice (PDF)</span>
                            </a>

                            {/* Credit Note for Cancelled Reservations */}
                            {trip.status?.toLowerCase().includes("cancel") && (
                              <a
                                href={`/api/bookings/${trip.id}/credit-note?format=pdf`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-4 py-2 rounded-xl bg-amber-50 text-xs font-bold text-amber-900 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                              >
                                <span>↩ Credit Note (PDF)</span>
                              </a>
                            )}
                            {trip.status === "Confirmed" && (
                              <button
                                type="button"
                                onClick={() => handleOpenCancelModal(trip)}
                                className="px-4 py-2 rounded-xl border border-red-300 text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 transition-colors cursor-pointer"
                              >
                                ✕ Cancel Booking
                              </button>
                            )}
                          </div>
                        </div>

                      </div>

                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: PAST MEMORIES */}
        {activeTab === "past" && (
          <div className="space-y-4 animate-in fade-in duration-200">
            {pastList.map((past) => (
              <div
                key={past.id}
                className="bg-white rounded-3xl p-6 border border-line shadow-xs flex flex-col sm:flex-row gap-6 items-center"
              >
                {past.coverImage ? (
                  <img loading="lazy" decoding="async" src={past.coverImage} alt={past.stayName} className="w-full sm:w-52 h-36 rounded-2xl object-cover shrink-0" />
                ) : (
                  <div className="w-full sm:w-52 h-36 rounded-2xl bg-sand-deep shrink-0" />
                )}
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-accent-ink uppercase">{past.category}</span>
                    <span className="text-xs font-bold text-success">✓ Completed Journey</span>
                  </div>
                  <h3 className="text-base font-serif font-bold text-brand">{past.stayName}</h3>
                  <div className="text-xs text-subtle">{past.city}, {past.state} · {past.checkIn}</div>
                  
                  {past.myReviewRating ? (
                    <div className="flex items-center gap-2 pt-2">
                      <span className="text-xs font-bold text-brand">Your rating:</span>
                      <span className="flex" aria-label={`${past.myReviewRating} out of 5`}>
                        {[1, 2, 3, 4, 5].map((s) => (
                          <StarIcon key={s} className={`w-4 h-4 ${s <= (past.myReviewRating || 0) ? "text-accent" : "text-[#d9d2c3]"}`} />
                        ))}
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs text-muted pt-2">Tell other travellers how it was.</p>
                  )}
                </div>

                <div className="flex flex-col gap-2 shrink-0 w-full sm:w-auto">
                  <Link
                    href={`/stays/${past.stayId}`}
                    className="btn btn-primary btn-md text-center"
                  >
                    Book Again
                  </Link>
                  {!past.myReviewRating && (
                    <button type="button" onClick={() => setReviewBooking(past)} className="btn btn-secondary btn-sm text-center">
                      Write a review
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* TAB 3: CANCELLED & REFUNDS */}
        {activeTab === "cancelled" &&
          (cancelledList.length === 0 ? (
            <div className="card p-8 text-center space-y-2">
              <h3 className="text-base font-serif font-bold text-brand">No cancelled bookings</h3>
              <p className="text-xs text-muted max-w-md mx-auto">
                Bookings you cancel appear here with their refund status.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {cancelledList.map((trip) => (
                <li key={trip.id} className="card p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-brand truncate">{trip.stayName}</p>
                    <p className="text-xs text-muted">
                      {trip.checkIn} → {trip.checkOut} · <span className="font-mono">{trip.id}</span>
                    </p>
                  </div>
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-sand text-muted">
                    {trip.status === "Refund Pending" ? "Refund in progress" : "Cancelled"}
                  </span>
                </li>
              ))}
            </ul>
          ))}

      </main>

      {/* ── EMERGENCY ESCROW DISRUPTION MODAL ── */}
      {disputeModalBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-xl border border-red-200 animate-in zoom-in-95 duration-150">
            
            {/* Header */}
            <div className="bg-danger p-6 text-white relative">
              <button
                type="button"
                onClick={() => setDisputeModalBooking(null)}
                className="absolute top-5 right-5 text-white/80 hover:text-white"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-xs font-bold uppercase tracking-wider">
                  Report a problem
                </span>
              </div>
              <h3 className="text-xl font-serif font-bold">
                Report a problem with your stay
              </h3>
              <p className="text-xs text-white/80 mt-1">
                Booking Ref: <span className="font-mono font-bold text-white">{disputeModalBooking.id}</span> · {disputeModalBooking.stayName}
              </p>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5">
              <div className="rounded-2xl bg-[#fff1f2] border border-[#fecdd3] p-3.5 text-xs text-[#9f1239] space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <ShieldCheckIcon className="w-4 h-4 text-[#e11d48]" />
                  <span>What happens when you report a problem</span>
                </div>
                <p className="leading-relaxed text-[#881337]">
                  Your report is recorded straight away and the host&apos;s payout is put on hold. Payana support reviews it and contacts you by email to agree the next steps, including any refund.
                </p>
              </div>

              <div>
                <label className="text-xs font-bold text-brand mb-2 block">
                  What went wrong?
                </label>
                <div className="space-y-2">
                  {DISRUPTION_REASONS.map((reason) => (
                    <label
                      key={reason.id}
                      onClick={() => setSelectedReason(reason.title)}
                      className={`block p-3 rounded-2xl border-2 transition-all cursor-pointer ${
                        selectedReason === reason.title
                          ? "border-danger bg-danger-wash"
                          : "border-line hover:border-line-strong"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-brand">{reason.title}</span>
                        <input
                          type="radio"
                          name="disruption_reason"
                          checked={selectedReason === reason.title}
                          onChange={() => setSelectedReason(reason.title)}
                          className="accent-danger"
                        />
                      </div>
                      <p className="text-2xs text-subtle mt-0.5">{reason.desc}</p>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-brand mb-1.5 block">
                  Additional Details / Evidence (Optional)
                </label>
                <textarea
                  value={disputeNotes}
                  onChange={(e) => setDisputeNotes(e.target.value)}
                  placeholder="e.g. Caretaker not at property, mobile switched off since 2 PM. Waiting outside gate."
                  rows={2}
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-line-strong focus:outline-none focus:border-danger resize-none"
                />
              </div>

              {/* Actions */}
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDisputeModalBooking(null)}
                  className="px-5 py-3 rounded-xl border border-line-strong text-xs font-bold text-muted hover:bg-sand cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleFreezeEscrow}
                  disabled={isFreezing}
                  className="flex-1 py-3 bg-danger hover:bg-danger disabled:opacity-70 text-white font-bold text-xs rounded-xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                >
                  {isFreezing ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Sending your report…</span>
                    </>
                  ) : (
                    <>
                      <span>Send report</span>
                    </>
                  )}
                </button>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* Cancellation Modal */}
      {cancelModalBooking && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-line shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="p-6 bg-canvas border-b border-line flex items-center justify-between">
              <div>
                <span className="text-2xs font-bold uppercase tracking-wider text-red-700 bg-red-100 px-2.5 py-0.5 rounded-full">
                  Cancellation &amp; Refund Review
                </span>
                <h3 className="font-serif font-bold text-lg text-brand mt-1">
                  Cancel {cancelModalBooking.stayName}
                </h3>
                <p className="text-xs text-[#71847f]">Booking Reference: #{cancelModalBooking.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setCancelModalBooking(null)}
                className="text-[#71847f] hover:text-brand p-1.5 rounded-full hover:bg-[#f0ebe1] text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {/* Content */}
            <div className="p-6 overflow-y-auto space-y-5 text-xs text-brand-hover">
              {loadingCancelPreview ? (
                <div className="py-12 text-center space-y-3">
                  <div className="w-6 h-6 border-2 border-brand border-t-transparent rounded-full animate-spin mx-auto" />
                  <p className="text-xs text-muted">Calculating real-time cancellation policy and statutory GST refund...</p>
                </div>
              ) : cancelError && !cancelPreview ? (
                <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 space-y-1">
                  <p className="font-bold">Unable to load cancellation preview</p>
                  <p>{cancelError}</p>
                </div>
              ) : (
                <>
                  {cancelError && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-800 font-medium">
                      {cancelError}
                    </div>
                  )}

                  {cancelPreview?.is_admin_review_required ? (
                    <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
                      <div className="font-bold flex items-center gap-1.5">
                        <span>ℹ️</span>
                        <span>Administrator Review Required</span>
                      </div>
                      <p className="leading-relaxed">
                        This reservation was placed under a special or legacy policy without an automatic refund tier.
                        Confirming cancellation will immediately submit this booking to our operations concierge desk for manual verification and refund calculation.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Policy Summary */}
                      <div className="p-4 rounded-2xl bg-sand border border-[#e5dfd3] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-brand text-sm">
                            {cancelPreview?.cancellation_calculation?.policy_name || "Standard"} Policy
                          </span>
                          <span className="text-2xs font-semibold text-[#5a736a]">
                            {cancelPreview?.cancellation_calculation?.hours_before_checkin > 0
                              ? `${Math.round(cancelPreview?.cancellation_calculation?.hours_before_checkin)}h until check-in`
                              : "Post-checkin"}
                          </span>
                        </div>
                        <p className="text-2xs text-muted leading-relaxed">
                          {cancelPreview?.cancellation_calculation?.explanation}
                        </p>
                      </div>

                      {/* Refund Line Items Breakdown */}
                      <div className="rounded-2xl border border-line overflow-hidden">
                        <div className="bg-[#f2eee3] px-4 py-2 font-bold text-brand text-2xs uppercase tracking-wider">
                          Refund Ledger (Exact Integer Paise)
                        </div>
                        <div className="p-4 space-y-2 bg-white text-xs">
                          <div className="flex justify-between py-1 border-b border-[#f5f1e8]">
                            <span className="text-muted">
                              Room Tariff Refund ({((cancelPreview?.cancellation_calculation?.refund_room_rate_bps || 0) / 100).toFixed(0)}%)
                            </span>
                            <span className="font-mono font-bold text-brand">
                              ₹{((cancelPreview?.cancellation_calculation?.line_items?.room_tariff_paise || 0) / 100).toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between py-1 border-b border-[#f5f1e8]">
                            <span className="text-muted">Room Accommodation GST Refund</span>
                            <span className="font-mono font-bold text-brand">
                              ₹{((cancelPreview?.cancellation_calculation?.line_items?.room_gst_paise || 0) / 100).toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between py-1 border-b border-[#f5f1e8]">
                            <span className="text-muted">Cleaning Fee Refund</span>
                            <span className="font-mono font-bold text-brand">
                              ₹{((cancelPreview?.cancellation_calculation?.line_items?.cleaning_fee_paise || 0) / 100).toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between py-1 border-b border-[#f5f1e8]">
                            <span className="text-muted">Payana Platform Fee Refund</span>
                            <span className="font-mono font-bold text-brand">
                              ₹{((cancelPreview?.cancellation_calculation?.line_items?.platform_fee_paise || 0) / 100).toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between py-1 border-b border-[#f5f1e8]">
                            <span className="text-muted">Platform Fee GST Refund (18%)</span>
                            <span className="font-mono font-bold text-brand">
                              ₹{((cancelPreview?.cancellation_calculation?.line_items?.platform_fee_gst_paise || 0) / 100).toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between pt-2 text-sm font-bold text-brand">
                            <span>Total Estimated Refund</span>
                            <span className="font-serif text-success text-base">
                              ₹{(cancelPreview?.cancellation_calculation?.line_items?.total_refund_inr || 0).toLocaleString("en-IN")}
                            </span>
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  {/* Reason Input */}
                  <div>
                    <label className="text-xs font-bold text-brand mb-1.5 block">
                      Cancellation Reason (Optional)
                    </label>
                    <input
                      type="text"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="e.g. Change of travel plans, flight reschedule"
                      className="w-full px-3.5 py-2 text-xs rounded-xl border border-line-strong focus:outline-none focus:border-brand"
                    />
                  </div>
                </>
              )}
            </div>

            {/* Footer Buttons */}
            <div className="p-4 bg-canvas border-t border-line flex gap-3">
              <button
                type="button"
                onClick={() => setCancelModalBooking(null)}
                disabled={isCancelling}
                className="px-5 py-2.5 rounded-xl border border-line-strong text-xs font-bold text-muted hover:bg-sand"
              >
                Keep Reservation
              </button>
              <button
                type="button"
                onClick={handleConfirmCancellation}
                disabled={isCancelling || loadingCancelPreview}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl transition-all shadow-md flex items-center justify-center gap-2"
              >
                {isCancelling ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Processing Cancellation...</span>
                  </>
                ) : (
                  <span>Confirm Cancellation &amp; Process Refund</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewBooking && (
        <ReviewModal
          bookingRef={reviewBooking.id}
          stayName={reviewBooking.stayName}
          onClose={() => setReviewBooking(null)}
          onSubmitted={(rating) => {
            const id = reviewBooking.id;
            setUserBookings((prev) => prev.map((b) => (b.id === id ? { ...b, myReviewRating: rating } : b)));
            setReviewBooking(null);
            setActionSuccessToast("Thank you! Your review will appear after a quick check by our team.");
            setTimeout(() => setActionSuccessToast(null), 4000);
          }}
        />
      )}

      {/* Footer minimal */}      <footer className="w-full border-t border-line py-4 text-center text-xs text-[#71827e] mt-12">
        © {new Date().getFullYear()} ZORVAK Studios LLP · Payana
      </footer>
    </div>
  );
}
