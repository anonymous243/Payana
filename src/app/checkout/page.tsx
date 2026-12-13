"use client";

import { useState, useMemo, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SignInModal, ListPropertyModal } from "@/components/Modals";
import {
  StarIcon,
  ShieldCheckIcon,
  CheckCircle2Icon,
  CalendarIcon,
  UsersIcon,
  MapPinIcon,
  SparklesIcon,
  ClockIcon,
  ChevronDownIcon,
} from "@/components/icons";
import { Stay } from "@/types";
import { useI18n } from "@/lib/i18n";

// ─── Inline icons (checkout-specific) ────────────────────────────────────────
function PrinterIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}
function WhatsAppIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}
function InfoIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  );
}

// ─── Data ─────────────────────────────────────────────────────────────────────

type CheckoutStep = "checkout" | "confirmed";

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve(false);
    if ((window as any).Razorpay) return resolve(true);

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

// ─── Main checkout component ──────────────────────────────────────────────────
function CheckoutContent() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const stayId = searchParams?.get("stay") || "";
  const checkInParam = searchParams?.get("checkIn") || "";
  const checkOutParam = searchParams?.get("checkOut") || "";
  const guestsParam = parseInt(searchParams?.get("guests") || "2", 10);

  // Dates come from the stay page; checkout never picks dates for the guest.
  const checkIn = checkInParam;
  const checkOut = checkOutParam;
  const guests = isNaN(guestsParam) ? 2 : guestsParam;
  const roomTypeId = searchParams.get("roomTypeId") || undefined;
  const unitsParam = parseInt(searchParams.get("units") || "1", 10);
  const units = isNaN(unitsParam) || unitsParam < 1 ? 1 : unitsParam;

  const [stay, setStay] = useState<Stay | null>(null);
  const [stayLoading, setStayLoading] = useState(true);
  const [stayError, setStayError] = useState("");
  const [serverQuote, setServerQuote] = useState<any>(null);
  const [paymentError, setPaymentError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function loadPropertyAndQuote() {
      if (!stayId) {
        setStayError("No property selected for checkout.");
        setStayLoading(false);
        return;
      }
      if (!checkIn || !checkOut) {
        setStayError("Choose your dates on the stay page first.");
        setStayLoading(false);
        return;
      }
      setStayLoading(true);
      setStayError("");
      try {
        const propRes = await fetch(`/api/properties/${encodeURIComponent(stayId)}`);
        const propData = await propRes.json();
        if (!propRes.ok || !propData?.property) {
          throw new Error(propData?.error || "Property not found.");
        }
        const p = propData.property;
        const mappedStay: Stay = {
          id: String(p.id),
          title: p.title || "",
          destination: p.city || "India",
          state: p.state || "India",
          category: p.category || "Heritage",
          pricePerNight: Number(p.nightly_price) || 0,
          rating: Number(p.rating) || 0,
          reviewCount: Number(p.review_count) || 0,
          maxGuests: Number(p.max_guests) || 2,
          bedrooms: Number(p.bedrooms) || 1,
          bathrooms: Number(p.bathrooms) || 1,
          image: p.cover_photo || (Array.isArray(p.photos) && p.photos[0]) || "",
          gallery: Array.isArray(p.photos) && p.photos.length > 0 ? p.photos : [p.cover_photo].filter(Boolean),
          amenities: Array.isArray(p.amenities) ? p.amenities : [],
          host: {
            name: p.host_name || "Your host",
            avatar: p.host_avatar || undefined,
            isSuperhost: Boolean(p.is_superhost),
            bio: "",
          },
          description: p.description || "",
          houseRules: {
            checkInTime: p.check_in_time || "2:00 PM",
            checkOutTime: p.check_out_time || "11:00 AM",
            quietHours: p.quiet_hours || "",
            petFriendly: Boolean(p.pet_friendly),
            smokingAllowed: Boolean(p.smoking_allowed),
          },
          badge: p.badge || undefined,
          coordinates: { lat: Number(p.latitude) || 0, lng: Number(p.longitude) || 0 },
          zeroChoreGuarantee: Boolean(p.zero_chore_guarantee),
        };
        if (!cancelled) setStay(mappedStay);

        const quoteRes = await fetch(`/api/stays/${encodeURIComponent(stayId)}/quote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            checkIn,
            checkOut,
            guests,
            unitsBooked: units,
            roomTypeId,
          }),
        });
        const quoteData = await quoteRes.json();
        if (quoteRes.ok && quoteData?.quote && !cancelled) {
          setServerQuote(quoteData.quote);
        } else if (!quoteRes.ok && !cancelled) {
          setPaymentError(quoteData?.error || "Unable to fetch server price quote.");
        }
      } catch (err: any) {
        if (!cancelled) {
          setStay(null);
          setStayError(err?.message || "Failed to load property for checkout.");
        }
      } finally {
        if (!cancelled) setStayLoading(false);
      }
    }
    loadPropertyAndQuote();
    return () => {
      cancelled = true;
    };
  }, [stayId, checkIn, checkOut, guests, units, roomTypeId]);

  const nights = useMemo(() => {
    try {
      const diff = Math.ceil((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000);
      return diff > 0 ? diff : 0;
    } catch { return 0; }
  }, [checkIn, checkOut]);

  const pricing = useMemo(() => {
    if (serverQuote) {
      return {
        pricePerNight: stay?.pricePerNight || 0,
        nights: serverQuote.nights || nights,
        stayBasePrice: serverQuote.base_price ?? 0,
        discount: serverQuote.discount ?? 0,
        cleaningFee: serverQuote.cleaning_fee ?? 0,
        guestFee: serverQuote.guest_fee ?? 0,
        guestFeeGst: serverQuote.guest_fee_gst ?? 0,
        roomGst: serverQuote.room_gst ?? 0,
        guestFeeRatePct: Math.round((serverQuote.guest_fee_rate ?? 0) * 1000) / 10,
        guestFeeGstRatePct: Math.round((serverQuote.guest_fee_gst_rate ?? 0) * 1000) / 10,
        totalGuestAmount: serverQuote.total_paid ?? 0,
        netHostPayout: serverQuote.net_host_payout ?? 0,
        competitorComparison: {
          airbnbGuestFee: serverQuote.competitor_comparison?.airbnb_guest_fee ?? 0,
          guestSavings: serverQuote.competitor_comparison?.guest_savings ?? 0,
        },
      };
    }
    // No quote: nothing is shown or charged (the page shows the error instead of a price).
    return {
      pricePerNight: 0,
      nights,
      stayBasePrice: 0,
      discount: 0,
      cleaningFee: 0,
      guestFee: 0,
      guestFeeGst: 0,
      roomGst: 0,
      guestFeeRatePct: 0,
      guestFeeGstRatePct: 0,
      totalGuestAmount: 0,
      netHostPayout: 0,
      competitorComparison: { airbnbGuestFee: 0, guestSavings: 0 },
    };
  }, [serverQuote, stay, nights]);

  const [step, setStep] = useState<CheckoutStep>("checkout");
  const [signInOpen, setSignInOpen] = useState(false);
  const [listPropertyOpen, setListPropertyOpen] = useState(false);

  // Guest details
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [specialRequests, setSpecialRequests] = useState("");
  const [checkInTime, setCheckInTime] = useState("14:00");
  const [dietaryNeeds, setDietaryNeeds] = useState("");
  const [stationPickup, setStationPickup] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [showPreferences, setShowPreferences] = useState(false);

  // Payment
  const [processingPayment, setProcessingPayment] = useState(false);

  // Set only from the server after the payment is verified: the real reference and amount charged.
  const [confirmed, setConfirmed] = useState<{ ref: string; amountPaid: number } | null>(null);
  const bookingRef = confirmed?.ref || "";

  // Promo code / Coupon state
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountAmount: number;
    description?: string;
  } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [isValidatingCoupon, setIsValidatingCoupon] = useState(false);

  const handleApplyCoupon = async () => {
    if (!couponInput.trim()) return;
    setCouponError("");
    setIsValidatingCoupon(true);
    try {
      const res = await fetch("/api/coupons/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: couponInput.trim(),
          bookingAmount: pricing.totalGuestAmount,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        throw new Error(data.error || "Invalid coupon code");
      }
      setAppliedCoupon({
        code: data.code,
        discountAmount: data.discountAmount,
        description: data.description,
      });
    } catch (err: any) {
      setCouponError(err.message || "Invalid coupon code");
      setAppliedCoupon(null);
    } finally {
      setIsValidatingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput("");
    setCouponError("");
  };

  const finalPayableAmount = Math.max(
    0,
    pricing.totalGuestAmount - (appliedCoupon?.discountAmount || 0)
  );

  const formatDate = (dateStr: string) => {
    try { return new Date(dateStr).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }); }
    catch { return dateStr; }
  };

  const validateGuestDetails = () => {
    const errors: Record<string, string> = {};
    if (!firstName.trim()) errors.firstName = "First name is required";
    if (!lastName.trim()) errors.lastName = "Last name is required";
    if (!email.trim() || !/\S+@\S+\.\S+/.test(email)) errors.email = "Valid email is required";
    if (!phone.trim() || phone.replace(/\D/g, "").length < 10) errors.phone = "Valid 10-digit mobile required";


    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleExecutePayment = async () => {
    if (!validateGuestDetails()) {
      setPaymentError("Please fill all required guest & verification fields above.");
      const firstErrorField = document.querySelector(".border-red-400");
      firstErrorField?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    setPaymentError("");
    setProcessingPayment(true);

    const fullGuestName = `${firstName.trim()} ${lastName.trim()}` || "Guest Traveler";

    try {
      // 1. Create Razorpay Order & Holding Reservation via Server API
      const orderRes = await fetch("/api/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stayId: stay ? stay.id : "1",
          propertyId: stay ? stay.id : null,
          checkIn,
          rawCheckIn: checkIn,
          checkOut,
          rawCheckOut: checkOut,
          nights,
          guests,
          guestName: fullGuestName,
          guestEmail: email,
          guestPhone: phone ? `+91${phone.replace(/\D/g, "")}` : undefined,
          couponCode: appliedCoupon?.code,
          // Only what the guest actually wrote or ticked; nothing is added on their behalf.
          specialRequests:
            [specialRequests.trim(), stationPickup ? "Station/airport pickup requested." : ""].filter(Boolean).join(" ") || undefined,
          mealPlan: dietaryNeeds.trim() ? `Dietary: ${dietaryNeeds.trim()}` : undefined,
          idType: "Government ID",
          idNumber: "Physical verification on arrival",
        }),
      });

      const orderData = await orderRes.json();
      if (!orderRes.ok) {
        setProcessingPayment(false);
        if (orderRes.status === 401) {
          setPaymentError("Please sign in or verify OTP to complete your reservation.");
          setSignInOpen(true);
          return;
        }
        if (orderRes.status === 503 && orderData.code === "BOOKINGS_PAUSED") {
          setPaymentError(orderData.error || "New bookings are paused for a short while. Please try again soon.");
          return;
        }
        if (orderRes.status === 409) {
          setPaymentError(orderData.error || "The selected dates are no longer available. Please select different dates.");
          return;
        }
        throw new Error(orderData.error || "Failed to initialize payment gateway order.");
      }

      // 2. Launch Razorpay Checkout Modal
      const scriptLoaded = await loadRazorpayScript();
      const hasLiveRazorpay = scriptLoaded && typeof (window as any).Razorpay === "function" && !orderData.orderId.startsWith("order_demo_");

      if (hasLiveRazorpay) {
        const options = {
          key: orderData.keyId,
          amount: orderData.amount,
          currency: orderData.currency || "INR",
          name: "Payana Stays",
          description: `Reservation at ${stay?.title || "Payana Stay"} (${nights} nights)`,
          image: "/favicon.ico",
          order_id: orderData.orderId,
          prefill: {
            name: fullGuestName,
            email: email,
            contact: phone.replace(/\D/g, ""),
          },
          notes: {
            bookingRef: orderData.bookingRef,
            stayId: stay?.id || "1",
            platform: "payana.in",
          },
          theme: {
            color: "#0F4D3A",
          },
          modal: {
            ondismiss: function () {
              setProcessingPayment(false);
            },
          },
          handler: async function (response: any) {
            await finalizePaymentVerification({
              orderId: response.razorpay_order_id || orderData.orderId,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
              bookingRef: orderData.bookingRef,
              orderData,
              fullGuestName,
            });
          },
        };

        const rzp = new (window as any).Razorpay(options);
        rzp.on("payment.failed", function (response: any) {
          setProcessingPayment(false);
          setPaymentError(response.error?.description || "Payment failed at bank gateway. Please try another method.");
        });
        rzp.open();
      } else {
        setProcessingPayment(false);
        setPaymentError("Payment gateway is currently unavailable. Please try again shortly.");
      }
    } catch (err: any) {
      setProcessingPayment(false);
      console.error("Booking payment error:", err);
      setPaymentError(err.message || "An unexpected error occurred during reservation.");
    }
  };

  const finalizePaymentVerification = async ({
    orderId,
    paymentId,
    signature,
    bookingRef: effectiveRef,
    orderData,
  }: any) => {
    try {
      const verifyRes = await fetch("/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
          bookingRef: effectiveRef,
          couponCode: appliedCoupon?.code,
          discountAmount: appliedCoupon?.discountAmount || 0,
          paymentMethod: "ONLINE", // the guest picks the method inside Razorpay
        }),
      });

      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        throw new Error(verifyData.error || "Payment verification failed.");
      }

      setConfirmed({
        ref: String(verifyData.bookingRef || effectiveRef || ""),
        amountPaid: Number(orderData?.amount) > 0 ? Number(orderData.amount) / 100 : finalPayableAmount,
      });
      setProcessingPayment(false);
      setStep("confirmed");
    } catch (err: any) {
      setProcessingPayment(false);
      console.error("Payment verification failure:", err);
      setPaymentError(err.message || "Failed to verify transaction. Please contact support.");
    }
  };


  if (stayLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-canvas">
        <p className="text-sm font-medium text-muted">Loading property and server quote...</p>
      </div>
    );
  }

  if (stayError || !stay) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-canvas px-4 text-center">
        <h2 className="text-2xl font-serif font-bold text-brand">{stayError || "Stay not found"}</h2>
        <Link href="/stays" className="btn btn-primary btn-md mt-4">Browse Stays</Link>
      </div>
    );
  }

  // No server quote (dates unavailable, too many guests, ...): never show or charge a browser price.
  if (!serverQuote && step !== "confirmed") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-canvas px-4 text-center gap-2">
        <h2 className="text-2xl font-serif font-bold text-brand">We couldn&apos;t price these dates</h2>
        <p className="text-sm text-muted max-w-md">{paymentError || "Please go back and choose your dates again."}</p>
        <Link href={`/stays/${stay.id}`} className="btn btn-primary btn-md mt-2">
          Back to {stay.title}
        </Link>
      </div>
    );
  }

  // ── CONFIRMED SCREEN ────────────────────────────────────────────────────────
  if (step === "confirmed") {
    return (
      <div className="min-h-screen flex flex-col bg-canvas text-[#1c3630]">
        <Navbar onOpenSignIn={() => setSignInOpen(true)} onOpenListProperty={() => setListPropertyOpen(true)} activeNav="Stays" />
        <main className="flex-1 flex items-center justify-center py-12 px-4">
          <div className="w-full max-w-2xl">
            <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-[#d4f0e4]">
              {/* Green hero */}
              <div className="bg-brand px-8 py-12 text-white text-center relative overflow-hidden">
                <div className="relative">
                  <div className="w-20 h-20 rounded-full bg-white/20 border-2 border-white/30 flex items-center justify-center mx-auto mb-5">
                    <svg className="w-10 h-10 text-[#4ade80]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
                    </svg>
                  </div>
                  <h1 className="text-3xl font-serif font-bold mb-1">{t("checkout.confirmedTitle")}</h1>
                  <p className="text-white/75 text-sm mb-5">Your payment is verified and your booking is confirmed.</p>
                  <div className="inline-flex items-center gap-3 bg-white/15 rounded-full px-6 py-2.5 backdrop-blur-sm border border-white/20">
                    <span className="text-xs text-white/70 font-medium">Booking Reference</span>
                    <span className="text-xl font-bold tracking-widest text-accent-soft">{bookingRef}</span>
                  </div>
                </div>
              </div>

              <div className="p-6 sm:p-8 space-y-6">
                {/* Stay card */}
                <div className="flex gap-4 items-center">
                  <img loading="lazy" decoding="async" src={stay.image} alt={stay.title} className="w-24 h-24 rounded-2xl object-cover shrink-0 shadow-md" />
                  <div className="flex-1 min-w-0">
                    {stay.host.isSuperhost && <span className="text-xs font-semibold text-accent-ink bg-accent-wash px-2 py-0.5 rounded-full">Superhost</span>}
                    <h3 className="font-serif font-bold text-brand text-lg leading-tight mt-1 truncate">{stay.title}</h3>
                    <p className="text-sm text-muted flex items-center gap-1 mt-0.5"><MapPinIcon className="w-3.5 h-3.5" />{stay.destination}</p>
                    <div className="flex items-center gap-1 mt-1 text-xs text-muted">
                      <StarIcon className="w-3 h-3 fill-accent-soft text-accent-soft" />{stay.reviewCount > 0 ? `${stay.rating} · ${stay.reviewCount} reviews` : "New"}
                    </div>
                  </div>
                </div>

                {/* Trip grid */}
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { label: "Check-in", value: formatDate(checkIn), icon: <CalendarIcon className="w-4 h-4" /> },
                    { label: "Check-out", value: formatDate(checkOut), icon: <CalendarIcon className="w-4 h-4" /> },
                    { label: "Guests", value: `${guests} Guest${guests > 1 ? "s" : ""}`, icon: <UsersIcon className="w-4 h-4" /> },
                    { label: "Duration", value: `${nights} Night${nights > 1 ? "s" : ""}`, icon: <ClockIcon className="w-4 h-4" /> },
                  ].map((item) => (
                    <div key={item.label} className="bg-success-wash rounded-xl px-4 py-3 flex items-center gap-3">
                      <span className="text-brand-hover">{item.icon}</span>
                      <div>
                        <p className="text-xs text-muted font-medium">{item.label}</p>
                        <p className="text-sm font-semibold text-brand">{item.value}</p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Payout after check-in */}
                <div className="rounded-2xl p-4 bg-success-wash border border-[#a7f3d0] flex items-start gap-3">
                  <div className="w-9 h-9 rounded-full bg-success text-white flex items-center justify-center shrink-0">
                    <ShieldCheckIcon className="w-5 h-5" />
                  </div>
                  <div className="text-xs">
                    <div className="font-bold text-brand">The host is paid after you check in</div>
                    <p className="text-muted mt-1 leading-relaxed">
                      If something is wrong when you arrive, report it from My Trips and we hold the host&apos;s payout while we review it.
                    </p>
                  </div>
                </div>

                {/* Check-in Physical ID Reminder */}
                <div className="bg-success-wash rounded-2xl p-3.5 border border-[#d1ded9] flex items-center gap-3 text-xs text-[#2c483f]">
                  <ShieldCheckIcon className="w-5 h-5 shrink-0 text-success" />
                  <span><strong>Check-in Tip:</strong> Please carry any valid government ID (Aadhaar, Passport, or DL) for a quick in-person verification with your host upon arrival.</span>
                </div>

                {/* Host contact */}
                <div className="bg-[#fef9f0] rounded-2xl p-4 border border-[#f5dfa0]">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-accent-ink mb-3">{t("checkout.hostContactTitle")}</h4>
                  <div className="flex items-center gap-3">
                    {stay.host.avatar ? (
                      <img
                        src={stay.host.avatar}
                        alt={stay.host.name}
                        className="w-12 h-12 rounded-full object-cover border border-line shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-brand flex items-center justify-center text-white font-bold text-lg shrink-0">
                        {stay.host.name.charAt(0)}
                      </div>
                    )}
                    <div>
                      <p className="font-semibold text-brand">{stay.host.name}</p>
                      <p className="text-xs text-muted">Verified Host</p>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="bg-white rounded-xl px-3 py-2">
                      <p className="text-muted">Questions?</p>
                      <p className="font-semibold text-brand">support@payana.in</p>
                    </div>
                    <div className="bg-white rounded-xl px-3 py-2">
                      <p className="text-muted">Check-in Time</p>
                      <p className="font-semibold text-brand">{stay.houseRules?.checkInTime || "2:00 PM"}</p>
                    </div>
                  </div>
                </div>

                {/* Amount paid */}
                <div className="bg-brand rounded-2xl p-5 text-white flex items-center justify-between">
                  <div>
                    <p className="text-white/70 text-xs font-medium">Total Amount Paid (All-In)</p>
                    <p className="text-3xl font-bold">₹{(confirmed?.amountPaid ?? 0).toLocaleString("en-IN")}</p>
                    <p className="text-xs text-[#a3c4b8] mt-1">Includes Payana&apos;s service fee and taxes, as shown before payment</p>
                  </div>
                  <div className="w-14 h-14 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
                    <ShieldCheckIcon className="w-7 h-7 text-[#4ade80]" />
                  </div>
                </div>

                {/* Action buttons */}
                <div className="grid grid-cols-2 gap-3">
                  <button type="button"
                    onClick={() => {
                      const msg = `*Payana booking confirmed*\n\nRef: *${bookingRef}*\nStay: ${stay.title}\nLocation: ${stay.destination}, ${stay.state}\nCheck-in: ${formatDate(checkIn)}\nCheck-out: ${formatDate(checkOut)}\nGuests: ${guests}\nTotal paid: ₹${(confirmed?.amountPaid ?? 0).toLocaleString("en-IN")}\n\nTeam Payana`;
                      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank");
                    }}
                    className="flex items-center justify-center gap-2 py-3.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-bold text-sm transition-all active:scale-95 cursor-pointer shadow-md">
                    <WhatsAppIcon className="w-4 h-4" /> Share on WhatsApp
                  </button>
                  <button type="button" onClick={() => window.print()}
                    className="btn btn-secondary btn-lg flex items-center justify-center gap-2">
                    <PrinterIcon className="w-4 h-4" /> Print Voucher
                  </button>
                </div>

                <Link href="/trips" className="btn btn-primary btn-lg w-full flex items-center justify-center gap-2">
                  View booking in My Trips →
                </Link>

                <p className="text-center text-xs text-muted flex items-center justify-center gap-1.5">
                  <InfoIcon className="w-3.5 h-3.5" />
                  Confirmation sent to your email.
                </p>

                <Link href="/" className="w-full flex items-center justify-center py-3 rounded-xl bg-success-wash hover:bg-[#e8f4f0] text-brand font-semibold text-xs transition-all border border-[#d4f0e4]">
                  ← Back to Home
                </Link>
              </div>
            </div>
          </div>
        </main>
        <Footer />
        <SignInModal isOpen={signInOpen} onClose={() => setSignInOpen(false)} />
        <ListPropertyModal isOpen={listPropertyOpen} onClose={() => setListPropertyOpen(false)} />
      </div>
    );
  }

  // ── 1-SCREEN EXPRESS CHECKOUT ────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col bg-canvas text-[#1c3630]">
      <Navbar onOpenSignIn={() => setSignInOpen(true)} onOpenListProperty={() => setListPropertyOpen(true)} activeNav="Stays" />

      <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8">
        
        {/* Transparent 1-Screen Express Header */}
        <div className="mb-8 bg-brand rounded-3xl p-6 sm:p-8 text-white shadow-md flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent-wash text-accent-ink text-xs font-bold tracking-wide">
              <span>Checkout</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-serif font-bold text-white">
              Confirm and pay
            </h1>
            <p className="text-xs sm:text-sm text-[#bedad1]">
              No 4-page wizards. Fill your details, choose your payment, and confirm in under 60 seconds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs text-white/90">
            <span className="px-3 py-1.5 rounded-xl bg-white/10 backdrop-blur-sm border border-white/15 flex items-center gap-1.5">
              <ShieldCheckIcon className="w-4 h-4 text-[#4ade80]" /> Host paid only after check-in
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-white/10 backdrop-blur-sm border border-white/15 flex items-center gap-1.5">
              <CheckCircle2Icon className="w-4 h-4 text-[#4ade80]" /> Refund rules shown before you pay
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-white/10 backdrop-blur-sm border border-white/15 flex items-center gap-1.5">
              <SparklesIcon className="w-4 h-4 text-accent-soft" /> 5% Fair Guest Fee
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_420px] gap-8 items-start">
          
          {/* Left panel: Unified Single Screen Sections */}
          <div className="space-y-6">

            {/* SECTION 1: Stay & Cancellation Summary */}
            <div className="bg-white rounded-3xl shadow-xs border border-[#e9f0ed] overflow-hidden">
              <div className="px-6 py-5 border-b border-[#f0f4f2] flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-serif font-bold text-brand">{t("checkout.selectedStayStep")}</h2>
                  <p className="text-xs text-muted mt-0.5">{t("checkout.selectedStayDesc")}</p>
                </div>
                <span className="text-xs font-semibold px-2.5 py-1 bg-success-wash text-brand-hover rounded-full">
                  {t("checkout.confirmedDates")}
                </span>
              </div>

              <div className="p-6 space-y-5">
                <div className="flex gap-4">
                  <img loading="lazy" decoding="async" src={stay.image} alt={stay.title} className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl object-cover shrink-0 shadow" />
                  <div className="flex-1 min-w-0">
                    {stay.badge && <span className="inline-block text-2xs font-semibold text-accent-ink bg-accent-wash px-2 py-0.5 rounded-full mb-1">{stay.badge}</span>}
                    <h3 className="font-serif font-bold text-brand text-base sm:text-lg leading-snug">{stay.title}</h3>
                    <p className="text-xs text-muted flex items-center gap-1 mt-0.5"><MapPinIcon className="w-3.5 h-3.5 shrink-0 text-accent-ink" />{stay.destination}</p>
                    <div className="flex items-center gap-2 mt-2 text-xs text-muted">
                      <span className="flex items-center gap-1 font-semibold text-brand"><StarIcon className="w-3 h-3 fill-accent-soft text-accent-soft" />{stay.reviewCount > 0 ? `${stay.rating} · ${stay.reviewCount} reviews` : "New"}</span>
                      {stay.host.isSuperhost && <span className="text-accent-ink font-semibold">· Superhost</span>}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: t("hero.checkIn"), value: formatDate(checkIn), icon: <CalendarIcon className="w-3.5 h-3.5" /> },
                    { label: t("hero.checkOut"), value: formatDate(checkOut), icon: <CalendarIcon className="w-3.5 h-3.5" /> },
                    { label: t("hero.guestsLabel"), value: `${guests} ${guests > 1 ? t("common.guests") : t("common.guest")}`, icon: <UsersIcon className="w-3.5 h-3.5" /> },
                  ].map((item) => (
                    <div key={item.label} className="bg-success-wash rounded-2xl p-3 sm:p-3.5 border border-[#e2efe9]">
                      <p className="text-2xs text-muted font-medium mb-1 flex items-center gap-1">{item.icon} {item.label}</p>
                      <p className="font-bold text-brand text-xs sm:text-sm">{item.value}</p>
                    </div>
                  ))}
                </div>

                {/* No-chores card (only if the host offers it) */}
                {stay.zeroChoreGuarantee && <div className="rounded-2xl border border-[#a7f3d0] bg-success-wash p-4 flex items-center gap-3.5">
                  <div className="w-9 h-9 rounded-full bg-success text-white flex items-center justify-center shrink-0 shadow-xs">
                    <CheckCircle2Icon className="w-5 h-5" />
                  </div>
                  <div className="text-xs">
                    <div className="font-bold text-brand flex items-center gap-1.5">
                      <span>{t("checkout.zeroChoreIncluded")}</span>
                    </div>
                    <p className="text-[#2c483f] mt-0.5 leading-relaxed">
                      The cleaning fee covers linen, dishes and cleaning; you only need to lock up.
                    </p>
                  </div>
                </div>}

                {/* Cancellation policy summary */}
                <div className="rounded-2xl border border-[#e9f0ed] bg-[#fafaf7] px-4 py-3 flex items-center justify-between text-xs text-muted">
                  <div className="flex items-center gap-2">
                    <CheckCircle2Icon className="w-4 h-4 text-[#22c55e] shrink-0" />
                    <span><strong className="text-brand">Cancellation:</strong> this stay&apos;s policy is saved with your booking, and you see the exact refund before you cancel.</span>
                  </div>
                </div>
              </div>
            </div>

            {/* SECTION 2: Guest Details & Verification */}
            <div className="bg-white rounded-3xl shadow-xs border border-[#e9f0ed] overflow-hidden">
              <div className="px-6 py-5 border-b border-[#f0f4f2]">
                <h2 className="text-lg font-serif font-bold text-brand">{t("checkout.primaryGuestStep")}</h2>
                <p className="text-xs text-muted mt-0.5">{t("checkout.primaryGuestDesc")}</p>
              </div>

              <div className="p-6 space-y-5">
                {/* Name */}
                <div>
                  <label className="text-xs font-bold text-brand mb-2 block">Full Legal Name</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <input id="checkout-first-name" type="text" placeholder="First Name (e.g. Vikram)" value={firstName}
                        onChange={(e) => { setFirstName(e.target.value); if (formErrors.firstName) setFormErrors({...formErrors, firstName: ""}); }}
                        className={`w-full px-4 py-3 text-sm rounded-xl border ${formErrors.firstName ? "border-red-400 bg-red-50" : "border-line-strong"} focus:outline-none focus:border-brand transition-colors`} />
                      {formErrors.firstName && <p className="text-xs text-red-500 mt-1">{formErrors.firstName}</p>}
                    </div>
                    <div>
                      <input id="checkout-last-name" type="text" placeholder="Last Name (e.g. Sharma)" value={lastName}
                        onChange={(e) => { setLastName(e.target.value); if (formErrors.lastName) setFormErrors({...formErrors, lastName: ""}); }}
                        className={`w-full px-4 py-3 text-sm rounded-xl border ${formErrors.lastName ? "border-red-400 bg-red-50" : "border-line-strong"} focus:outline-none focus:border-brand transition-colors`} />
                      {formErrors.lastName && <p className="text-xs text-red-500 mt-1">{formErrors.lastName}</p>}
                    </div>
                  </div>
                </div>

                {/* Contact */}
                <div>
                  <label className="text-xs font-bold text-brand mb-2 block">Contact Information</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <input id="checkout-email" type="email" placeholder="name@example.com" value={email}
                        onChange={(e) => { setEmail(e.target.value); if (formErrors.email) setFormErrors({...formErrors, email: ""}); }}
                        className={`w-full px-4 py-3 text-sm rounded-xl border ${formErrors.email ? "border-red-400 bg-red-50" : "border-line-strong"} focus:outline-none focus:border-brand transition-colors`} />
                      {formErrors.email && <p className="text-xs text-red-500 mt-1">{formErrors.email}</p>}
                    </div>

                    <div>
                      <div className={`flex rounded-xl border ${formErrors.phone ? "border-red-400 bg-red-50" : "border-line-strong"} overflow-hidden focus-within:border-brand transition-colors`}>
                        <span className="px-3.5 py-3 bg-success-wash text-sm font-semibold text-muted border-r border-line-strong flex items-center gap-1">
                          🇮🇳 +91
                        </span>
                        <input id="checkout-phone" type="tel" placeholder="10-digit mobile number" value={phone}
                          onChange={(e) => { setPhone(e.target.value.replace(/\D/g, "").slice(0, 10)); if (formErrors.phone) setFormErrors({...formErrors, phone: ""}); }}
                          className="flex-1 px-3.5 py-3 text-sm focus:outline-none bg-transparent" />
                      </div>
                      {formErrors.phone && <p className="text-xs text-red-500 mt-1">{formErrors.phone}</p>}
                    </div>
                  </div>
                </div>

                {/* Physical ID Check Note */}
                <div className="rounded-2xl border border-[#d1ded9] bg-success-wash p-3.5 flex items-start gap-3">
                  <ShieldCheckIcon className="w-4 h-4 text-brand-hover shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-bold text-brand">Physical ID Check</p>
                    <p className="text-muted mt-0.5 leading-relaxed">
                      Please present any valid government ID (Aadhaar, Passport, or DL) in person upon arrival at the homestay for check-in.
                    </p>
                  </div>
                </div>

                {/* Collapsible Preferences */}
                <div className="pt-2 border-t border-[#f0f4f2]">
                  <button type="button" onClick={() => setShowPreferences(!showPreferences)}
                    className="flex items-center justify-between w-full text-xs font-bold text-brand hover:text-brand-hover transition-colors">
                    <span>Special Requests &amp; Arrival Preferences {showPreferences ? "(Collapse)" : "(Optional)"}</span>
                    <span className="text-sm">{showPreferences ? "▲" : "▼"}</span>
                  </button>

                  {showPreferences && (
                    <div className="mt-3 space-y-3 animate-in fade-in duration-150">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-2xs font-medium text-muted mb-1 block">Expected Check-in Time</label>
                          <div className="relative">
                            <select id="checkout-checkin-time" value={checkInTime} onChange={(e) => setCheckInTime(e.target.value)}
                              className="w-full px-4 py-2.5 text-xs rounded-xl border border-line-strong focus:outline-none focus:border-brand bg-white appearance-none cursor-pointer">
                              {["11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00"].map((t) => (
                                <option key={t}>{t} {parseInt(t) < 12 ? "AM" : "PM"}</option>
                              ))}
                            </select>
                            <ChevronDownIcon className="w-3.5 h-3.5 absolute right-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
                          </div>
                        </div>
                        <div>
                          <label className="text-2xs font-medium text-muted mb-1 block">Dietary Preferences</label>
                          <input id="checkout-dietary" type="text" placeholder="Veg, Jain, Vegan, No Onion/Garlic..." value={dietaryNeeds}
                            onChange={(e) => setDietaryNeeds(e.target.value)}
                            className="w-full px-4 py-2.5 text-xs rounded-xl border border-line-strong focus:outline-none focus:border-brand transition-colors" />
                        </div>
                      </div>

                      <label className="flex items-center gap-3 cursor-pointer select-none">
                        <div onClick={() => setStationPickup(!stationPickup)}
                          className={`w-10 h-5 rounded-full transition-all cursor-pointer relative ${stationPickup ? "bg-brand" : "bg-[#d1d9d6]"}`}>
                          <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-md transition-transform ${stationPickup ? "translate-x-5" : ""}`} />
                        </div>
                        <span className="text-xs text-brand font-medium">Request estate caretaker pickup from nearest bus stop / railway station</span>
                      </label>

                      <textarea id="checkout-special-requests" placeholder="Any special notes or welcome requirements for your host?" value={specialRequests}
                        onChange={(e) => setSpecialRequests(e.target.value)} rows={2}
                        className="w-full px-4 py-2.5 text-xs rounded-xl border border-line-strong focus:outline-none focus:border-brand resize-none transition-colors" />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* SECTION 3: Instant Payment Options */}
            <div className="bg-white rounded-3xl shadow-xs border border-[#e9f0ed] overflow-hidden">
              <div className="px-6 py-5 border-b border-[#f0f4f2] flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-serif font-bold text-brand">3. Instant Payment</h2>
                  <p className="text-xs text-muted mt-0.5">UPI, RuPay, Visa, Mastercard, or Net Banking</p>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-success bg-success-wash px-2.5 py-1 rounded-full">
                  <ShieldCheckIcon className="w-3.5 h-3.5" /> Secured by Razorpay
                </div>
              </div>

              <div className="p-6 space-y-6">
                <div className="rounded-2xl border border-line bg-sand p-4 text-sm text-muted space-y-1">
                  <p className="font-semibold text-brand">Pay with UPI, card or net banking</p>
                  <p className="text-xs">
                    When you press Pay, Razorpay&apos;s secure window opens and you choose how to pay there. Payana never
                    sees your card number, CVV or UPI PIN.
                  </p>
                </div>

                {paymentError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-600 font-medium">
                    {paymentError}
                  </div>
                )}
              </div>
            </div>

          </div>

          {/* Right panel: Sticky All-In Price Ledger & 1-Tap CTA */}
          <div className="space-y-4">
            <div className="bg-white rounded-3xl shadow-xs border border-[#e9f0ed] overflow-hidden sticky top-24">
              
              <div className="p-5 border-b border-[#f0f4f2]">
                <div className="flex gap-3 items-start">
                  <img loading="lazy" decoding="async" src={stay.image} alt={stay.title} className="w-20 h-20 rounded-2xl object-cover shrink-0 shadow" />
                  <div className="min-w-0">
                    <p className="font-serif font-bold text-brand text-sm leading-snug line-clamp-2">{stay.title}</p>
                    <p className="text-xs text-muted flex items-center gap-1 mt-1"><MapPinIcon className="w-3 h-3 text-accent-ink" />{stay.destination}</p>
                    <div className="flex items-center gap-1 mt-1 text-xs">
                      <StarIcon className="w-3 h-3 fill-accent-soft text-accent-soft" />
                      <span className="font-semibold text-brand">{stay.reviewCount > 0 ? stay.rating : "New"}</span>
                      {stay.reviewCount > 0 && <span className="text-muted">({stay.reviewCount} reviews)</span>}
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-brand flex items-center gap-2">
                  Price details
                </h3>

                <div className="space-y-2.5 text-xs sm:text-sm">
                  <div className="flex justify-between text-muted">
                    <span>₹{pricing.pricePerNight.toLocaleString("en-IN")} × {pricing.nights} nights</span>
                    <span className="font-medium text-brand">₹{pricing.stayBasePrice.toLocaleString("en-IN")}</span>
                  </div>

                  {pricing.discount > 0 && (
                    <div className="flex justify-between text-green-600">
                      <span>Discount</span>
                      <span className="font-medium">−₹{pricing.discount.toLocaleString("en-IN")}</span>
                    </div>
                  )}

                  {pricing.cleaningFee > 0 && (
                    <div className="flex justify-between text-muted">
                      <span>Cleaning fee</span>
                      <span className="font-medium text-brand">₹{pricing.cleaningFee.toLocaleString("en-IN")}</span>
                    </div>
                  )}

                  {pricing.roomGst > 0 && (
                    <div className="flex justify-between text-muted">
                      <span>GST on room</span>
                      <span className="font-medium text-brand">₹{pricing.roomGst.toLocaleString("en-IN")}</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-1.5">
                      <span className="text-muted">Payana service fee</span>
                      {pricing.guestFeeRatePct > 0 && <span className="text-2xs bg-[#e8f4f0] text-brand-hover font-bold px-1.5 py-0.5 rounded-full">{pricing.guestFeeRatePct}%</span>}
                    </div>
                    <span className="font-medium text-brand">₹{pricing.guestFee.toLocaleString("en-IN")}</span>
                  </div>

                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-1.5">
                      <span className="text-muted">GST on service fee</span>
                      {pricing.guestFeeGstRatePct > 0 && <span className="text-2xs bg-[#fef9f0] text-accent-ink font-bold px-1.5 py-0.5 rounded-full">{pricing.guestFeeGstRatePct}%</span>}
                    </div>
                    <span className="font-medium text-brand">₹{pricing.guestFeeGst.toLocaleString("en-IN")}</span>
                  </div>

                  {/* PROMO / COUPON CODE BOX */}
                  <div className="pt-3 border-t border-[#f0f4f2] space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-brand">
                      <span>Have a Promo Code?</span>
                      {appliedCoupon && (
                        <span className="text-2xs text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          Code Applied
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="e.g. PAYANA10 or HAMPI500"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        disabled={appliedCoupon !== null}
                        className="flex-1 px-3 py-2 rounded-xl bg-[#f8faf9] border border-[#d1ded9] text-xs font-mono font-bold text-brand uppercase placeholder:normal-case placeholder:font-normal placeholder:text-muted/60 focus:outline-none focus:border-brand disabled:opacity-60"
                      />
                      {appliedCoupon ? (
                        <button
                          type="button"
                          onClick={handleRemoveCoupon}
                          className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition-colors"
                        >
                          Remove
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleApplyCoupon}
                          disabled={!couponInput.trim() || isValidatingCoupon}
                          className="btn btn-primary btn-sm"
                        >
                          {isValidatingCoupon ? "Validating..." : "Apply"}
                        </button>
                      )}
                    </div>

                    {couponError && (
                      <div className="text-2xs text-rose-600 font-medium">
                        {couponError}
                      </div>
                    )}

                    {appliedCoupon && (
                      <div className="flex justify-between items-center text-xs text-emerald-900 font-bold bg-emerald-50 border border-emerald-200 p-2.5 rounded-xl">
                        <div>
                          <span>Promo &lsquo;{appliedCoupon.code}&rsquo; Applied</span>
                          {appliedCoupon.description && (
                            <span className="block text-2xs text-emerald-700 font-normal mt-0.5">
                              {appliedCoupon.description}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-emerald-700">−₹{appliedCoupon.discountAmount.toLocaleString("en-IN")}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex justify-between pt-3 border-t border-[#f0f4f2] font-bold text-brand">
                    <div>
                      <span className="text-sm">Total All-In (INR)</span>
                      <span className="block text-2xs text-success font-normal">No hidden fees at arrival</span>
                    </div>
                    <div className="text-right">
                      {appliedCoupon && (
                        <span className="block text-xs line-through text-muted font-normal">
                          ₹{pricing.totalGuestAmount.toLocaleString("en-IN")}
                        </span>
                      )}
                      <span className="text-xl font-serif text-brand">
                        ₹{finalPayableAmount.toLocaleString("en-IN")}
                      </span>
                    </div>
                  </div>
                </div>

                {appliedCoupon && appliedCoupon.discountAmount > 0 && (
                  <div className="bg-success-wash rounded-2xl p-3.5 border border-success/30 text-xs font-semibold text-success">
                    Coupon {appliedCoupon.code} saves you ₹{appliedCoupon.discountAmount.toLocaleString("en-IN")}
                  </div>
                )}

                {/* Payout after check-in */}
                <div className="bg-canvas rounded-2xl p-3.5 border border-line text-xs space-y-1">
                  <div className="font-bold text-brand flex items-center gap-1.5">
                    <ShieldCheckIcon className="w-4 h-4 text-brand-hover" />
                    <span>The host is paid after you check in</span>
                  </div>
                  <p className="text-muted text-2xs leading-relaxed">
                    If something is wrong when you arrive, report it from My Trips and we hold the host&apos;s payout while we review it.
                  </p>
                </div>

                {/* Single Primary Action Button */}
                <button
                  id="checkout-confirm-pay"
                  type="button"
                  onClick={handleExecutePayment}
                  disabled={processingPayment}
                  className="btn btn-primary btn-lg w-full flex items-center justify-center gap-2.5">
                  {processingPayment ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Confirming payment...</span>
                    </>
                  ) : (
                    <>
                      <span>Pay ₹{finalPayableAmount.toLocaleString("en-IN")}</span>
                    </>
                  )}
                </button>

                <p className="text-2xs text-subtle text-center pt-1 leading-relaxed">
                  By clicking confirm, you agree to Payana&apos;s{" "}
                  <Link href="/terms" target="_blank" className="font-semibold text-brand underline hover:text-accent-ink">
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link href="/privacy" target="_blank" className="font-semibold text-brand underline hover:text-accent-ink">
                    Privacy Policy
                  </Link>.
                </p>

              </div>
            </div>
          </div>

        </div>
      </main>

      <Footer />
      <SignInModal isOpen={signInOpen} onClose={() => setSignInOpen(false)} />
      <ListPropertyModal isOpen={listPropertyOpen} onClose={() => setListPropertyOpen(false)} />
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-canvas">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-[3px] border-brand border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-semibold text-brand">Loading express checkout...</span>
        </div>
      </div>
    }>
      <CheckoutContent />
    </Suspense>
  );
}
