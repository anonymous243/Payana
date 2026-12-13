"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarIcon,
  SearchIcon,
  ClockIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  RefreshCwIcon,
} from "@/components/icons";

export default function AdminBookingsPage() {
  const [allBookings, setAllBookings] = useState<any[]>([]);
  const router = useRouter();
  const openBooking = (ref: string) => router.push(`/admin/bookings/${encodeURIComponent(ref)}`);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const fetchBookings = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/bookings", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data?.bookings && Array.isArray(data.bookings)) {
          const mappedDb = data.bookings.map((b: any) => ({
            id: b.booking_ref || b.id,
            guestName: b.guest_name || "Guest",
            guestPhone: b.guest_phone || "",
            guestEmail: b.guest_email || "",
            stayTitle: b.property_title || b.stay_title || "—",
            destination: b.destination || b.city || "",
            hostName: b.host_name || "",
            hostPhone: b.host_phone || "",
            checkIn: b.check_in,
            checkOut: b.check_out,
            nights: b.nights || 0,
            guests: b.guests || 0,
            basePrice: Number(b.base_price || 0),
            cleaningFee: Number(b.cleaning_fee || 0),
            guestFee: Number(b.guest_fee || 0),
            gst: Number(b.gst || 0),
            totalAmount: Number(b.total_amount || 0),
            totalPaid: Number(b.total_paid || b.total_amount || 0),
            hostNetPayout: Number(b.net_host_payout || b.host_payout || 0),
            status: b.status === "confirmed" ? "Confirmed" : b.status || "—",
            dietary: b.dietary_preference || b.dietary || "",
            refundRequired: Boolean(b.refund_required),
            paymentReviewRequired: Boolean(b.payment_review_required),
            cancellationStatus: String(b.cancellation_status || ""),
            cancellationReason: b.cancellation_reason || "",
            refundReason: b.refund_reason || "",
            bookedAt: b.created_at
              ? new Date(b.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
              : "Recent",
          }));
          setAllBookings(mappedDb);
        }
      }
    } catch (e) {
      console.error("Error loading admin reservations", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBookings();
  }, []);


  const isInCancellationReview = (b: any) => b.cancellationStatus === "CANCELLATION_REVIEW";

  const reviewNeededCount = allBookings.filter(
    (b) => b.paymentReviewRequired || b.refundRequired || isInCancellationReview(b)
  ).length;

  const filtered = allBookings.filter((b) => {
    let matchStatus = true;
    if (statusFilter === "review queue") {
      matchStatus = Boolean(
        b.paymentReviewRequired || b.refundRequired || isInCancellationReview(b)
      );
    } else if (statusFilter === "cancellation review") {
      matchStatus = isInCancellationReview(b);
    } else if (statusFilter !== "all") {
      matchStatus = b.status.toLowerCase().includes(statusFilter.toLowerCase());
    }

    const matchSearch =
      b.id.toLowerCase().includes(search.toLowerCase()) ||
      b.guestName.toLowerCase().includes(search.toLowerCase()) ||
      b.stayTitle.toLowerCase().includes(search.toLowerCase());
    return matchStatus && matchSearch;
  });

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="bg-white p-6 rounded-2xl border border-line shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif font-bold text-brand flex items-center gap-2.5">
            <CalendarIcon className="w-6 h-6 text-emerald-700" />
            Bookings &amp; Reservations
          </h1>
          <p className="text-xs text-brand/60 mt-1">
            View all guest bookings, payment status, stay dates, and food preferences.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchBookings}
            disabled={loading}
            className="p-2 rounded-xl bg-sand hover:bg-line text-brand border border-line transition-colors"
            title="Refresh reservations from database"
          >
            <RefreshCwIcon className={`w-3.5 h-3.5 ${loading ? "animate-spin text-emerald-600" : ""}`} />
          </button>
          <span className="text-xs font-bold text-brand/70 bg-sand px-3 py-1.5 rounded-xl border border-line">
            Total Bookings: {allBookings.length}
          </span>
        </div>
      </div>

      {/* REVIEW & REFUND QUEUE ALERT BANNER */}
      {reviewNeededCount > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2.5">
            <AlertTriangleIcon className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <div className="font-bold text-amber-950 text-sm">
                {reviewNeededCount} Reservation{reviewNeededCount > 1 ? "s" : ""} Require Finance Attention
              </div>
              <div className="text-xs text-amber-800">
                Bookings flagged with late payments, hold expiration, or refund requests.
              </div>
            </div>
          </div>
          <button
            onClick={() => setStatusFilter("review queue")}
            className="px-3.5 py-1.5 rounded-xl bg-amber-800 hover:bg-amber-900 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Open Review Queue
          </button>
        </div>
      )}

      {/* FILTER CONTROLS */}
      <div className="bg-white p-4 rounded-2xl border border-line shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <SearchIcon className="w-4 h-4 text-brand/40 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by Booking ID, Guest, or Stay..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-sand border border-line text-sm text-brand focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {["all", "review queue", "cancellation review", "in escrow", "confirmed", "disputed", "completed"].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold capitalize transition-colors flex items-center gap-1.5 ${
                statusFilter === st
                  ? "bg-brand text-white"
                  : "bg-sand text-brand/70 hover:bg-line"
              }`}
            >
              <span>{st}</span>
              {st === "review queue" && reviewNeededCount > 0 && (
                <span className="w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {reviewNeededCount}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* TABLE */}
      <div className="bg-white rounded-2xl border border-line shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-canvas text-brand/70 text-xs font-bold uppercase tracking-wider border-b border-line">
                <th className="py-3.5 px-4">Booking Ref</th>
                <th className="py-3.5 px-4">Guest Details</th>
                <th className="py-3.5 px-4">Stay & Destination</th>
                <th className="py-3.5 px-4">Check-In / Out</th>
                <th className="py-3.5 px-4">Total Amount</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center">
                    <div className="max-w-md mx-auto space-y-2">
                      <CalendarIcon className="w-10 h-10 text-emerald-800/40 mx-auto" />
                      <div className="font-serif font-bold text-base text-brand">No Reservations Found</div>
                      <p className="text-xs text-gray-500">
                        {loading
                          ? "Loading reservations from PostgreSQL..."
                          : "No bookings match your current filter. Verified reservations created by travelers will display in this operational ledger in real-time."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((b) => (
                <tr
                  key={b.id}
                  onClick={() => openBooking(b.id)}
                  className="hover:bg-sand transition-colors cursor-pointer"
                >
                  <td className="py-4 px-4 font-mono font-bold text-brand">
                    {b.id}
                  </td>
                  <td className="py-4 px-4">
                    <div className="font-bold text-brand">{b.guestName}</div>
                    <div className="text-xs text-brand/60">{b.guestPhone}</div>
                  </td>
                  <td className="py-4 px-4">
                    <div className="font-bold text-brand line-clamp-1">{b.stayTitle}</div>
                    <div className="text-xs text-brand/60">{b.destination}</div>
                  </td>
                  <td className="py-4 px-4 text-brand/80 font-medium">
                    {b.checkIn} → {b.checkOut} ({b.nights}n)
                  </td>
                  <td className="py-4 px-4 font-bold text-brand">
                    ₹{b.totalAmount.toLocaleString("en-IN")}
                  </td>
                  <td className="py-4 px-4">
                    {b.status === "In Escrow" && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        <ClockIcon className="w-3.5 h-3.5" />
                        In Escrow
                      </span>
                    )}
                    {b.status === "Disputed" && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 animate-pulse">
                        <AlertTriangleIcon className="w-3.5 h-3.5" />
                        Disputed
                      </span>
                    )}
                    {b.status === "Completed" && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2Icon className="w-3.5 h-3.5" />
                        Completed
                      </span>
                    )}
                    {!["In Escrow", "Disputed", "Completed"].includes(b.status) && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-gray-50 text-gray-700 border border-gray-200">
                        {b.status}
                      </span>
                    )}
                  </td>
                  <td className="py-4 px-4 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openBooking(b.id);
                      }}
                      className="px-3.5 py-1.5 bg-white hover:bg-sand text-brand border border-line rounded-lg text-xs font-bold"
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))) }
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
}

