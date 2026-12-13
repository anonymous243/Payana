"use client";

import { useState, useMemo, useEffect, Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { parseSearchDates, parseSearchGuests } from "@/lib/searchParams";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { GoogleStayMap } from "@/components/GoogleStayMap";
import { GoogleReviewsSection } from "@/components/GoogleReviewsSection";
import {
  SignInModal,
  ListPropertyModal,
} from "@/components/Modals";
import {
  StarIcon,
  HeartIcon,
  ShareIcon,
  MapPinIcon,
  UsersIcon,
  BedIcon,
  BathIcon,
  PhotoGridIcon,
  ArrowLeftIcon,
  ShieldCheckIcon,
  CheckIcon,
  CheckCircle2Icon,
  CloseIcon,
  MessageCircleIcon,
  SparklesIcon,
  ClockIcon,
  WifiIcon,
  KitchenIcon,
  MountainIcon,
  FlameIcon,
  PetIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  KeyIcon,
} from "@/components/icons";
import { mapDbPropertyToStay } from "@/lib/catalogMapper";
import { Stay } from "@/types";
import { useWishlist } from "@/lib/wishlist";
import { StayAvailabilityCalendar } from "@/components/StayAvailabilityCalendar";
import { useI18n, getLocalizedPropertyContent } from "@/lib/i18n";

function StayDetailContent({ initialStay }: { initialStay?: Stay | null }) {
  const { locale, t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const stayId = (params?.id as string) || initialStay?.id || "stay-1";

  // Real database property fetching (Zero mock fallback)
  const [stay, setStay] = useState<Stay | null>(initialStay || null);
  const [loading, setLoading] = useState(!initialStay);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (initialStay && String(initialStay.id) === String(stayId)) {
      setStay(initialStay);
      setLoading(false);
      return;
    }

    let isMounted = true;
    setLoading(true);
    fetch(`/api/properties?id=${encodeURIComponent(stayId)}`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("Not found");
        }
        const data = await res.json();
        if (data.property) {
          if (isMounted) {
            setStay(mapDbPropertyToStay(data.property, data.property.reviews || []));
            setLoading(false);
          }
        } else {
          throw new Error("Not found");
        }
      })
      .catch(() => {
        if (isMounted) {
          setStay(null);
          setNotFound(true);
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [stayId, initialStay]);

  // UI state
  const wishlist = useWishlist();
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [showAllAmenitiesModal, setShowAllAmenitiesModal] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [listPropertyOpen, setListPropertyOpen] = useState(false);

  // Booking Widget state
  const today = new Date();
  const defaultCheckIn = new Date(today);
  defaultCheckIn.setDate(today.getDate() + 3);
  const defaultCheckOut = new Date(defaultCheckIn);
  defaultCheckOut.setDate(defaultCheckIn.getDate() + 3);

  const shortDate = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

  const formatDateInput = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

  // Dates and guests chosen in the search bar carry over (validated; otherwise the defaults).
  const searchParams = useSearchParams();
  const searchDates = parseSearchDates(searchParams?.get("checkIn"), searchParams?.get("checkOut"));
  const searchGuests = Math.min(parseSearchGuests(searchParams?.get("guests")) ?? 2, initialStay?.maxGuests || 16);

  const [checkIn, setCheckIn] = useState<string>(searchDates?.checkIn ?? formatDateInput(defaultCheckIn));
  const [checkOut, setCheckOut] = useState<string>(searchDates?.checkOut ?? formatDateInput(defaultCheckOut));
  const [guestsCount, setGuestsCount] = useState<number>(searchGuests);
  const [guestsDropdownOpen, setGuestsDropdownOpen] = useState(false);
  const [adults, setAdults] = useState(searchGuests);
  const [children, setChildren] = useState(0);
  const [selectedRoomTypeId, setSelectedRoomTypeId] = useState<string>(
    initialStay?.rooms?.[0]?.id || ""
  );

  // Message Host form state

  // Calculate nights
  const nights = useMemo(() => {
    try {
      const start = new Date(checkIn);
      const end = new Date(checkOut);
      const diffTime = end.getTime() - start.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      return diffDays > 0 ? diffDays : 0;
    } catch {
      return 0;
    }
  }, [checkIn, checkOut]);

  // Price comes only from the server quote, the same one checkout charges. No browser maths.
  const [quote, setQuote] = useState<any>(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoteLoading, setQuoteLoading] = useState(false);
  const stayIdForQuote = stay?.id;
  useEffect(() => {
    if (!stayIdForQuote || nights < 1) {
      setQuote(null);
      setQuoteError(nights < 1 ? "Check-out must be after check-in." : "");
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stays/${encodeURIComponent(stayIdForQuote)}/quote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            checkIn,
            checkOut,
            guests: guestsCount,
            unitsBooked: 1,
            ...(selectedRoomTypeId ? { roomTypeId: selectedRoomTypeId } : {}),
          }),
        });
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !data?.quote) {
          setQuote(null);
          setQuoteError(data?.error || "We couldn't price these dates.");
        } else if (data.available === false) {
          setQuote(null);
          setQuoteError("Not available for these dates. Try other dates.");
        } else {
          setQuote(data.quote);
          setQuoteError("");
        }
      } catch {
        if (!cancelled) {
          setQuote(null);
          setQuoteError("We couldn't price these dates. Please try again.");
        }
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [stayIdForQuote, checkIn, checkOut, guestsCount, nights, selectedRoomTypeId]);

  const activeRoom = stay?.rooms?.find((r) => r.id === selectedRoomTypeId) || stay?.rooms?.[0];
  const displayedNightlyPrice = activeRoom?.pricePerNight ?? stay?.pricePerNight ?? 0;
  const checkoutUrl = stay
    ? `/checkout?stay=${stay.id}&checkIn=${checkIn}&checkOut=${checkOut}&guests=${guestsCount}${
        selectedRoomTypeId ? `&roomTypeId=${encodeURIComponent(selectedRoomTypeId)}` : ""
      }`
    : "/stays";

  // Resolve localized content (preserving English if translation absent)
  const localizedContent = useMemo(() => {
    if (!stay) return { title: "", description: "", isLocalized: false };
    return getLocalizedPropertyContent(
      {
        id: stay.id,
        title: stay.title,
        description: stay.description,
        translations: (stay as any).translations,
      },
      locale
    );
  }, [stay, locale]);

  // Handle Share button
  const handleShare = () => {
    if (typeof window !== "undefined") {
      navigator.clipboard?.writeText(window.location.href);
      showToast("Link copied to clipboard! Share this stay with friends.");
    }
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Lightbox keyboard navigation
  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxOpen(false);
      if (e.key === "ArrowRight") {
        setActivePhotoIdx((prev) => (prev + 1) % (stay?.gallery?.length || 1));
      }
      if (e.key === "ArrowLeft") {
        setActivePhotoIdx((prev) => (prev - 1 + (stay?.gallery?.length || 1)) % (stay?.gallery?.length || 1));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightboxOpen, stay]);

  if (notFound || (!loading && !stay)) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-canvas px-4 text-center">
        <h2 className="text-2xl font-serif font-bold text-brand">Stay Not Found (404)</h2>
        <p className="text-sm text-subtle mt-2 max-w-md">
          The property you are looking for does not exist, is unpublished, or has been removed from Payana.
        </p>
        <Link href="/stays" className="btn btn-primary btn-md mt-6">
          Browse All Available Stays
        </Link>
      </div>
    );
  }

  if (loading || !stay) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-canvas">
        <div className="w-8 h-8 border-2 border-brand border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-xs text-brand font-mono">Loading property details...</p>
      </div>
    );
  }

  // Only the listing's own photos. Fewer than 5 → one large photo instead of a mosaic.
  const gallery = (stay.gallery && stay.gallery.length > 0 ? stay.gallery : [stay.image]).filter(Boolean);
  const mosaic = gallery.length >= 5;
  const hasReviews = stay.reviewCount > 0;
  const initial = (name: string) => String(name || "H").trim().charAt(0).toUpperCase();

  const b = stay.reviewBreakdown;
  const ratingCategories =
    hasReviews && b
      ? [
          { label: "Cleanliness", score: b.cleanliness },
          { label: "Accuracy", score: b.accuracy },
          { label: "Check-in", score: b.checkIn },
          { label: "Communication", score: b.communication },
          { label: "Location", score: b.location },
          { label: "Value", score: b.value },
        ].filter((c) => typeof c.score === "number" && c.score > 0)
      : [];

  return (
    <div className="min-h-screen flex flex-col bg-canvas selection:bg-brand selection:text-accent-soft text-[#1c3630]">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 bg-brand text-white text-xs sm:text-sm font-medium rounded-full shadow-xl border border-white/20 animate-in fade-in slide-in-from-top-4 duration-200">
          {toastMessage}
        </div>
      )}

      {/* Main Navbar */}
      <Navbar
        onOpenSignIn={() => setSignInOpen(true)}
        onOpenListProperty={() => setListPropertyOpen(true)}
        activeNav="Stays"
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 w-full flex-1">
        {/* Breadcrumb & Navigation */}
        <div className="flex items-center justify-between gap-4 mb-4 text-xs font-medium text-[#657772]">
          <div className="flex items-center gap-2 overflow-hidden text-ellipsis whitespace-nowrap">
            <Link href="/" className="hover:text-brand transition-colors">
              Home
            </Link>
            <span>/</span>
            <Link href="/stays" className="hover:text-brand transition-colors">
              Stays
            </Link>
            <span>/</span>
            <Link
              href={`/stays?destination=${encodeURIComponent(stay.destination)}`}
              className="hover:text-brand transition-colors"
            >
              {stay.destination}
            </Link>
            <span>/</span>
            <span className="text-brand font-semibold truncate max-w-[200px] sm:max-w-xs">
              {stay.title}
            </span>
          </div>

          <Link
            href="/stays"
            className="flex items-center gap-1.5 text-xs font-semibold text-brand hover:underline shrink-0"
          >
            <ArrowLeftIcon className="w-3.5 h-3.5" />
            <span>All Stays</span>
          </Link>
        </div>

        {/* Title & Quick Actions Row */}
        <div className="mb-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs uppercase font-bold tracking-widest text-accent bg-[#fdf5ea] px-3 py-1 rounded-full border border-[#f3e5cd]">
                  {stay.category}
                </span>
                {stay.badge && (
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#e8f4f0] text-brand border border-[#cbe4db] flex items-center gap-1">
                    <SparklesIcon className="w-3 h-3 text-accent" />
                    {stay.badge}
                  </span>
                )}
              </div>
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-serif font-bold text-brand tracking-tight">
                {localizedContent.title || stay.title}
              </h1>
              <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs sm:text-sm text-[#475b55] mt-2">
                <span className="flex items-center gap-1 font-semibold text-brand">
                  <StarIcon className="w-4 h-4 text-accent" />
                  <span>{hasReviews ? stay.rating.toFixed(1) : "New"}</span>
                </span>
                <span>·</span>
                <a href="#reviews" className="underline font-medium hover:text-brand">
                  {hasReviews ? `${stay.reviewCount} review${stay.reviewCount === 1 ? "" : "s"}` : "No reviews yet"}
                </a>
                <span>·</span>
                {stay.host.isSuperhost && (
                  <>
                    <span className="flex items-center gap-1 text-accent font-semibold">
                      <ShieldCheckIcon className="w-4 h-4" />
                      Superhost
                    </span>
                    <span>·</span>
                  </>
                )}
                <span className="flex items-center gap-1 text-[#5c6e69]">
                  <MapPinIcon className="w-3.5 h-3.5" />
                  {stay.destination}
                </span>
              </div>
            </div>

            {/* Share & Wishlist buttons */}
            <div className="flex items-center gap-2 self-start md:self-auto shrink-0">
              <button
                type="button"
                onClick={handleShare}
                className="btn btn-secondary btn-sm flex items-center gap-1.5"
              >
                <ShareIcon className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const nowSaved = wishlist.toggle(stay.id);
                  showToast(nowSaved ? "Saved to your wishlist" : "Removed from wishlist");
                }}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl border transition-all shadow-xs active:scale-95 cursor-pointer text-xs font-semibold ${
                  wishlist.isSaved(stay.id)
                    ? "border-rose-200 bg-rose-50 text-rose-600"
                    : "border-line bg-white hover:bg-sand text-brand"
                }`}
              >
                <HeartIcon className="w-3.5 h-3.5" filled={wishlist.isSaved(stay.id)} />
                <span>{wishlist.isSaved(stay.id) ? "Saved" : "Save"}</span>
              </button>
            </div>
          </div>
        </div>

        {/* 1. 5-Image Mosaic Gallery */}
        <section className="relative mb-10 group" aria-label="Photo Gallery">
          <div className={`grid grid-cols-1 ${mosaic ? "md:grid-cols-4" : ""} gap-2 sm:gap-2.5 h-[340px] sm:h-[420px] md:h-[480px] rounded-3xl overflow-hidden shadow-md border border-line bg-sand-deep`}>
            {/* Primary Hero Mosaic Left (Spans 2 columns, full height) */}
            <div
              onClick={() => {
                setActivePhotoIdx(0);
                setLightboxOpen(true);
              }}
              className={`relative ${mosaic ? "md:col-span-2" : ""} h-full bg-[#1b3b33] overflow-hidden cursor-pointer group/hero`}
            >
              <img
                src={gallery[0]}
                alt={`${stay.title} main view`}
                className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover/hero:scale-105"
              />
              <div className="absolute inset-0 bg-black/10 group-hover/hero:bg-transparent transition-colors duration-300" />
            </div>

            {/* 2x2 Grid on Right for Desktop */}
            <div className={`${mosaic ? "hidden md:grid" : "hidden"} md:col-span-2 grid-cols-2 gap-2 sm:gap-2.5 h-full`}>
              {gallery.slice(1, 5).map((imgUrl, index) => (
                <div
                  key={index}
                  onClick={() => {
                    setActivePhotoIdx(index + 1);
                    setLightboxOpen(true);
                  }}
                  className="relative h-full bg-[#1b3b33] overflow-hidden cursor-pointer group/sub"
                >
                  <img loading="lazy" decoding="async"
                    src={imgUrl}
                    alt={`${stay.title} photo ${index + 2}`}
                    className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover/sub:scale-105"
                  />
                  <div className="absolute inset-0 bg-black/10 group-hover/sub:bg-transparent transition-colors duration-300" />
                </div>
              ))}
            </div>
          </div>

          {/* Floating Show All Photos Button (not for the no-photo placeholder) */}
          {!gallery[0]?.includes("placeholder-stay") && <button
            type="button"
            onClick={() => {
              setActivePhotoIdx(0);
              setLightboxOpen(true);
            }}
            className="absolute bottom-4 right-4 sm:bottom-6 sm:right-6 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/95 backdrop-blur-md hover:bg-white text-xs sm:text-sm font-semibold text-brand shadow-xl border border-[#d6cfbe] transition-all hover:scale-[1.02] active:scale-98 cursor-pointer"
          >
            <PhotoGridIcon className="w-4 h-4 text-brand" />
            <span>{gallery.length === 1 ? "View photo" : `Show all ${gallery.length} photos`}</span>
          </button>}
        </section>

        {/* 2-Column Content Layout (Details on Left, Sticky Booking on Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-10 lg:gap-12 items-start">
          {/* LEFT 2/3 COLUMN */}
          <div className="lg:col-span-2 space-y-10">
            {/* Host Summary & Capacity Highlights */}
            <div className="pb-8 border-b border-[#e9e3d5] flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <h2 className="text-xl sm:text-2xl font-serif font-bold text-brand">
                  {stay.rentalType === "rooms" ? "Rooms in a" : "Entire"} {stay.category.toLowerCase().replace(/stays|stay/g, "").trim() || "home"}
                  {stay.host.name && stay.host.name !== "Your host" ? ` hosted by ${stay.host.name}` : ""}
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm text-[#546761] mt-1.5 font-medium">
                  <span>Up to {stay.maxGuests} guest{stay.maxGuests === 1 ? "" : "s"}</span>
                  <span>·</span>
                  <span>{stay.bedrooms} bedroom{stay.bedrooms === 1 ? "" : "s"}</span>
                  <span>·</span>
                  <span>{stay.bathrooms} bathroom{stay.bathrooms === 1 ? "" : "s"}</span>
                </div>
              </div>

              {/* Host Avatar with Superhost Badge */}
              <div className="relative shrink-0 flex items-center gap-3">
                <div className="relative w-14 h-14 rounded-full overflow-hidden border-2 border-white shadow-md bg-[#e3ded3]">
                  {stay.host.avatar ? (
                     
                    <img loading="lazy" decoding="async" src={stay.host.avatar} alt={stay.host.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="w-full h-full  flex items-center justify-center bg-sand-deep text-brand font-serif font-bold text-xl">{initial(stay.host.name)}</span>
                  )}
                </div>
                {stay.host.isSuperhost && (
                  <div className="absolute -bottom-1 left-9 bg-accent text-white p-1 rounded-full shadow-md" title="Superhost">
                    <SparklesIcon className="w-3 h-3" />
                  </div>
                )}
              </div>
            </div>

            {/* Core Trust & Experience Highlights */}
            <div className="space-y-5 pb-8 border-b border-[#e9e3d5]">
              {stay.summaryHighlights?.map((hl, i) => (
                <div key={i} className="flex items-start gap-4">
                  <div className="p-2.5 rounded-xl bg-[#f5efe4] text-accent shrink-0 mt-0.5">
                    {hl.icon === "superhost" ? (
                      <ShieldCheckIcon className="w-5 h-5" />
                    ) : hl.icon === "location" ? (
                      <MapPinIcon className="w-5 h-5" />
                    ) : hl.icon === "checkin" ? (
                      <KeyIcon className="w-5 h-5" />
                    ) : (
                      <CheckCircle2Icon className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-brand">
                      {hl.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-[#5c6f69] mt-0.5">
                      {hl.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* About This Stay */}
            <div className="pb-8 border-b border-[#e9e3d5]">
              <h3 className="text-lg sm:text-xl font-serif font-bold text-brand mb-3">
                {t("stayDetail.aboutStay")}
              </h3>
              <div className="text-xs sm:text-sm text-[#475b55] leading-relaxed space-y-3">
                <p>{localizedContent.description || stay.description}</p>
                <p>
                  Every corner is bathed in natural daylight and accented with handpicked local stoneware, brass fixtures, and handcrafted teak furnishings.
                  Wake up to melodic mountain birdsong, sip single-origin estate coffee on your private verandah, and enjoy farm-to-table breakfast prepared fresh by {stay.host.name}.
                </p>
              </div>

              {/* Special Features Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
                <div className="p-3 bg-sand rounded-xl border border-[#ede5d6] text-center">
                  <div className="text-xs text-[#71847e] font-medium">{t("hero.checkIn")}</div>
                  <div className="text-sm font-bold text-brand mt-0.5">2:00 PM</div>
                </div>
                <div className="p-3 bg-sand rounded-xl border border-[#ede5d6] text-center">
                  <div className="text-xs text-[#71847e] font-medium">{t("hero.checkOut")}</div>
                  <div className="text-sm font-bold text-brand mt-0.5">11:00 AM</div>
                </div>
                <div className="p-3 bg-sand rounded-xl border border-[#ede5d6] text-center">
                  <div className="text-xs text-[#71847e] font-medium">{t("stayDetail.wifiStatus")}</div>
                  <div className="text-sm font-bold text-brand mt-0.5">
                    {stay.wifiSpeed?.isVerified ? (
                      <span className="text-success">{stay.wifiSpeed.downloadMbps} Mbps</span>
                    ) : stay.amenities.some((a) => a.toLowerCase().includes("wi-fi") || a.toLowerCase().includes("wifi")) ? (
                      <span>{t("stayDetail.available")}</span>
                    ) : (
                      <span className="text-subtle text-xs font-normal">{t("stayDetail.noWifi")}</span>
                    )}
                  </div>
                </div>
                <div className="p-3 bg-sand rounded-xl border border-[#ede5d6] text-center">
                  <div className="text-xs text-[#71847e] font-medium">{t("stayDetail.cancellationLabel")}</div>
                  <div className="text-sm font-bold text-brand mt-0.5">{stay.cancellationPolicy?.name || "Ask before booking"}</div>
                </div>
              </div>
            </div>

            {/* 3. Room Breakdown & Sleeping Arrangements */}
            <div className="pb-8 border-b border-[#e9e3d5]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-lg sm:text-xl font-serif font-bold text-brand">
                    {t("stayDetail.whereYouSleep")}
                  </h3>
                  <p className="text-xs text-[#687b75]">
                    {t("stayDetail.whereYouSleepDesc")}
                  </p>
                </div>
                <span className="text-xs font-semibold px-2.5 py-1 bg-[#ede6d8] rounded-full text-[#384c46]">
                  {stay.rooms?.length || 2} {t("stayDetail.suitesCount")}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {stay.rooms?.map((room) => (
                  <div
                    key={room.id}
                    className="card p-5 hover:shadow-md transition-shadow"
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2.5 rounded-xl bg-[#f6f2e9] text-brand">
                        <BedIcon className="w-5 h-5" />
                      </div>
                      {room.ensuiteBath && (
                        <span className="flex items-center gap-1 text-2xs font-medium text-brand-hover bg-[#eef7f4] px-2 py-0.5 rounded-full">
                          <BathIcon className="w-3 h-3" />
                          {t("stayDetail.ensuiteBath")}
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm sm:text-base font-semibold text-brand">
                      {room.name}
                    </h4>
                    <p className="text-xs font-medium text-accent mt-0.5">
                      {room.bedType}
                    </p>
                    {room.view && (
                      <p className="text-xs text-[#6c7e78] mt-1 flex items-center gap-1">
                        <MountainIcon className="w-3 h-3 text-[#94a5a0]" />
                        {room.view}
                      </p>
                    )}
                    {room.description && (
                      <p className="text-xs text-[#52645f] mt-2 leading-relaxed border-t border-[#f2ece1] pt-2">
                        {room.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* 4. Amenities Grid */}
            <div className="pb-8 border-b border-[#e9e3d5]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-lg sm:text-xl font-serif font-bold text-brand">
                    {t("stayDetail.amenities")}
                  </h3>
                  <p className="text-xs text-[#687b75]">
                    Amenities listed by the host
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-3.5 gap-x-6">
                {stay.amenities.map((amenity, i) => (
                  <div key={i} className="flex items-center gap-3 text-xs sm:text-sm text-[#273f38]">
                    <div className="w-8 h-8 rounded-xl bg-[#f6f3eb] flex items-center justify-center text-brand shrink-0">
                      {amenity.toLowerCase().includes("wi-fi") || amenity.toLowerCase().includes("wifi") ? (
                        <WifiIcon className="w-4 h-4" />
                      ) : amenity.toLowerCase().includes("view") ? (
                        <MountainIcon className="w-4 h-4" />
                      ) : amenity.toLowerCase().includes("dining") || amenity.toLowerCase().includes("cuisine") || amenity.toLowerCase().includes("breakfast") ? (
                        <KitchenIcon className="w-4 h-4" />
                      ) : amenity.toLowerCase().includes("fireplace") || amenity.toLowerCase().includes("bonfire") ? (
                        <FlameIcon className="w-4 h-4" />
                      ) : amenity.toLowerCase().includes("pet") ? (
                        <PetIcon className="w-4 h-4" />
                      ) : (
                        <CheckCircle2Icon className="w-4 h-4 text-brand-hover" />
                      )}
                    </div>
                    <div className="flex-1 flex items-center justify-between">
                      <span className="font-medium">{amenity}</span>
                      {stay.wifiSpeed?.isVerified &&
                        (amenity.toLowerCase().includes("wi-fi") || amenity.toLowerCase().includes("wifi")) && (
                          <span className="text-2xs font-bold bg-success-wash text-success border border-[#a7f3d0] px-2 py-0.5 rounded-full">
                            {stay.wifiSpeed.downloadMbps} Mbps Verified
                          </span>
                        )}
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowAllAmenitiesModal(true)}
                className="btn btn-secondary btn-md mt-6"
              >
                Show all {stay.amenities.length + 8} amenities
              </button>
            </div>

            {/* 5. Detailed Host Profile with Superhost Verification */}
            <div className="pb-8 border-b border-[#e9e3d5]">
              <div className="p-6 sm:p-8 bg-white rounded-3xl border border-line shadow-xs">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-6 border-b border-[#f0ebdF]">
                  <div className="flex items-center gap-4">
                    <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden border-2 border-accent bg-sand-deep shrink-0">
                      {stay.host.avatar ? (
                     
                    <img loading="lazy" decoding="async" src={stay.host.avatar} alt={stay.host.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="w-full h-full  flex items-center justify-center bg-sand-deep text-brand font-serif font-bold text-xl">{initial(stay.host.name)}</span>
                  )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-lg sm:text-xl font-serif font-bold text-brand">
                          {stay.host.name}
                        </h4>
                        {stay.host.isSuperhost && (
                          <span className="text-2xs font-bold uppercase tracking-wider text-accent bg-[#fbf2e3] px-2.5 py-0.5 rounded-full border border-[#f3e1c2]">
                            Superhost
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6a7d77] mt-0.5">
                        {stay.host.joinedYear ? `Hosting on Payana since ${stay.host.joinedYear}` : "Hosting on Payana"}
                      </p>
                    </div>
                  </div>

                  <a
                    href={`mailto:support@payana.in?subject=${encodeURIComponent(`Question about ${stay.title} (${stay.id})`)}`}
                    className="btn btn-primary btn-md flex items-center gap-2 self-start sm:self-auto"
                  >
                    <MessageCircleIcon className="w-4 h-4" />
                    <span>Ask a question</span>
                  </a>
                </div>

                {/* Host Bio */}
                <div className="pt-5 text-xs sm:text-sm text-[#465a54] leading-relaxed">
                  {stay.host.bio && <p>{stay.host.bio}</p>}
                </div>

                <div className="mt-4 p-3.5 bg-[#fbf8f2] rounded-xl flex items-center gap-3 text-xs text-[#63756f]">
                  <ShieldCheckIcon className="w-5 h-5 text-brand-hover shrink-0" />
                  <span>
                    To protect your payment, never transfer funds or communicate outside the Payana platform.
                  </span>
                </div>
              </div>
            </div>

            {/* 6. Guest Reviews & Categorized Rating Bars */}
            <div id="reviews" className="pb-8 border-b border-[#e9e3d5]">
              {/* Overall Score Banner */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 p-6 bg-brand text-white rounded-3xl shadow-md">
                <div className="flex items-center gap-4">
                  <div className="text-4xl sm:text-5xl font-serif font-bold text-accent-soft flex items-center gap-1">
                    <StarIcon className="w-8 h-8 text-accent-soft" />
                    <span>{hasReviews ? stay.rating.toFixed(1) : "New"}</span>
                  </div>
                  <div>
                    <h3 className="text-lg sm:text-xl font-serif font-bold text-white">
                      {hasReviews ? "Guest reviews" : "No reviews yet"}
                    </h3>
                    <p className="text-xs sm:text-sm text-white/80">
                      {hasReviews
                        ? `From ${stay.reviewCount} guest${stay.reviewCount === 1 ? "" : "s"} who stayed and paid through Payana`
                        : "Reviews appear here after guests complete a stay."}
                    </p>
                  </div>
                </div>
              </div>

              {/* Categorized Rating Progress Bars */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 mb-8">
                {ratingCategories.map((cat, i) => (
                  <div key={i} className="flex items-center justify-between gap-4">
                    <span className="text-xs sm:text-sm font-medium text-[#2d453e] w-32 shrink-0">
                      {cat.label}
                    </span>
                    <div className="flex items-center gap-3 w-full">
                      <div className="h-2 w-full bg-[#e8e2d4] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-brand rounded-full transition-all duration-700"
                          style={{ width: `${(cat.score / 5.0) * 100}%` }}
                        />
                      </div>
                      <span className="text-xs font-bold text-brand w-7 text-right">
                        {cat.score.toFixed(1)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Individual Guest Reviews Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {stay.reviews?.map((rev) => (
                  <div
                    key={rev.id}
                    className="card p-5 space-y-3"
                  >
                    <div className="flex items-center gap-3">
                      <img loading="lazy" decoding="async"
                        src={rev.authorAvatar}
                        alt={rev.authorName}
                        className="w-11 h-11 rounded-full object-cover border border-line"
                      />
                      <div>
                        <h4 className="text-sm font-bold text-brand">
                          {rev.authorName}
                        </h4>
                        <p className="text-2xs text-[#6d7f7a]">
                          {rev.authorLocation} · {rev.date}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-accent">
                      {Array.from({ length: 5 }).map((_, idx) => (
                        <StarIcon key={idx} className="w-3.5 h-3.5" />
                      ))}
                      {rev.stayDuration && (
                        <span className="text-xs text-[#7a8c87] ml-2 font-normal">
                          · {rev.stayDuration}
                        </span>
                      )}
                    </div>

                    <p className="text-xs sm:text-sm text-[#435751] leading-relaxed">
                      &quot;{rev.comment}&quot;
                    </p>

                    {rev.hostReply && (
                      <div className="p-3 bg-sand rounded-xl text-xs text-[#4b5e58] border-l-2 border-accent">
                        <span className="font-bold text-brand block mb-0.5">
                          Response from {stay.host.name}:
                        </span>
                        {rev.hostReply}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Google Reviews (shown when Google Places API key is configured) */}
              <GoogleReviewsSection stayId={String(stay.id)} />
            </div>

            {/* Availability calendar */}
            <div>
              <h3 className="text-lg sm:text-xl font-serif font-bold text-brand mb-4">Availability</h3>
              <StayAvailabilityCalendar
                stayId={String(stay.id)}
                checkIn={checkIn}
                checkOut={checkOut}
                onChange={(ci, co) => {
                  setCheckIn(ci);
                  setCheckOut(co);
                }}
              />
            </div>
            {/* Google Maps Location */}
            <GoogleStayMap
              title={localizedContent.title || stay.title}
              destination={stay.destination}
              state={stay.state}
              lat={stay.coordinates?.lat}
              lng={stay.coordinates?.lng}
            />

            {/* 7. House Rules & Policies */}
            <div>
              <h3 className="text-lg sm:text-xl font-serif font-bold text-brand mb-4">
                {t("stayDetail.thingsToKnow")}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs sm:text-sm text-muted">
                <div className="space-y-2">
                  <h4 className="font-bold text-brand flex items-center gap-1.5">
                    <ClockIcon className="w-4 h-4 text-accent" />
                    {t("stayDetail.houseRules")}
                  </h4>
                  <ul className="space-y-1.5 text-xs text-[#5a6e67]">
                    <li>Check-in: {stay.houseRules?.checkInTime || "2:00 PM"}</li>
                    <li>Checkout: {stay.houseRules?.checkOutTime || "11:00 AM"}</li>
                    {stay.zeroChoreGuarantee && <li>No cleaning chores at checkout</li>}
                    {stay.houseRules?.quietHours && <li>Quiet hours: {stay.houseRules.quietHours}</li>}
                    <li>{stay.houseRules?.smokingAllowed ? "Smoking allowed" : "No smoking inside"}</li>
                  </ul>
                </div>

                <div className="space-y-2">
                  <h4 className="font-bold text-brand flex items-center gap-1.5">
                    <CheckCircle2Icon className="w-4 h-4 text-accent" />
                    {t("stayDetail.cancellationPolicy")}
                  </h4>
                  {stay.cancellationPolicy ? (
                    <div className="text-xs text-muted leading-relaxed space-y-1">
                      <p className="font-semibold text-brand">{stay.cancellationPolicy.name}</p>
                      {stay.cancellationPolicy.rules.length > 0 ? (
                        <ul className="space-y-1">
                          {stay.cancellationPolicy.rules.map((r) => <li key={r}>{r}</li>)}
                        </ul>
                      ) : (
                        <p>{stay.cancellationPolicy.description}</p>
                      )}
                      <p className="text-subtle">The exact refund is shown before you cancel.</p>
                    </div>
                  ) : (
                    <p className="text-xs text-muted leading-relaxed">
                      This host has not set a cancellation policy yet. Email support@payana.in before booking.
                    </p>
                  )}
                </div>
              </div>

              {stay.zeroChoreGuarantee && (
                <div className="mt-6 p-4 rounded-2xl bg-sand border border-line flex items-start gap-3">
                  <CheckCircle2Icon className="w-5 h-5 text-success shrink-0 mt-0.5" />
                  <p className="text-xs text-muted leading-relaxed">
                    <span className="font-semibold text-brand">No checkout chores.</span> The cleaning fee covers linen,
                    dishes and cleaning; you only need to lock up.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT 1/3 COLUMN: Sticky Booking Widget */}
          <div className="lg:col-span-1">
            <div className="sticky top-28 bg-white rounded-3xl p-6 sm:p-7 border border-line shadow-xl space-y-6">
              {/* Header Price */}
              <div className="flex items-baseline justify-between">
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl sm:text-3xl font-bold font-serif text-brand">
                      ₹{displayedNightlyPrice.toLocaleString("en-IN")}
                    </span>
                    <span className="text-xs sm:text-sm text-[#6c7f79]">/ night</span>
                  </div>
                  {stay.originalPrice && (
                    <span className="text-xs text-[#8a9b95] line-through">
                      ₹{stay.originalPrice.toLocaleString("en-IN")}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 text-xs font-semibold text-brand bg-[#fbf6ec] px-2.5 py-1 rounded-full border border-[#f3e5ce]">
                  <StarIcon className="w-3.5 h-3.5 text-accent" />
                  <span>{hasReviews ? stay.rating.toFixed(1) : "New"}</span>
                  {hasReviews && <span className="text-subtle">({stay.reviewCount})</span>}
                </div>
              </div>

              {/* Room Type Selector (for room-based properties) */}
              {stay.rooms && stay.rooms.length > 0 && (
                <div>
                  <label htmlFor="stay-room-type" className="block text-2xs font-bold uppercase tracking-wider text-[#73857f] mb-1.5">
                    Select Room
                  </label>
                  <select
                    id="stay-room-type"
                    value={selectedRoomTypeId}
                    onChange={(e) => setSelectedRoomTypeId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-line bg-white text-xs font-semibold text-brand focus:outline-none focus:border-brand"
                  >
                    {stay.rooms.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.name} · ₹{(rt.pricePerNight ?? stay.pricePerNight).toLocaleString("en-IN")}/night (up to {rt.maxGuests || 2} guests)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Date & Guest Selection Card */}
              <div className="rounded-2xl border border-line overflow-hidden divide-y divide-line">
                {/* Dates Row */}
                <div className="grid grid-cols-2 divide-x divide-line">
                  <div className="p-3 bg-white hover:bg-sand transition-colors">
                    <label className="block text-2xs font-bold uppercase tracking-wider text-[#73857f]">
                      Check-In
                    </label>
                    <input
                      type="date"
                      value={checkIn}
                      onChange={(e) => setCheckIn(e.target.value)}
                      className="w-full text-xs font-semibold text-brand bg-transparent focus:outline-none cursor-pointer mt-0.5"
                    />
                  </div>
                  <div className="p-3 bg-white hover:bg-sand transition-colors">
                    <label className="block text-2xs font-bold uppercase tracking-wider text-[#73857f]">
                      Check-Out
                    </label>
                    <input
                      type="date"
                      value={checkOut}
                      onChange={(e) => setCheckOut(e.target.value)}
                      className="w-full text-xs font-semibold text-brand bg-transparent focus:outline-none cursor-pointer mt-0.5"
                    />
                  </div>
                </div>

                {/* Guests Selector */}
                <div className="relative p-3 bg-white hover:bg-sand transition-colors">
                  <div
                    onClick={() => setGuestsDropdownOpen(!guestsDropdownOpen)}
                    className="cursor-pointer"
                  >
                    <label className="block text-2xs font-bold uppercase tracking-wider text-[#73857f]">
                      Guests
                    </label>
                    <div className="flex items-center justify-between text-xs font-semibold text-brand mt-0.5">
                      <span>{guestsCount} guest{guestsCount > 1 ? "s" : ""}</span>
                      <UsersIcon className="w-4 h-4 text-[#73857f]" />
                    </div>
                  </div>

                  {/* Dropdown counter menu */}
                  {guestsDropdownOpen && (
                    <div className="card absolute top-full left-0 right-0 z-30 mt-1 p-4 shadow-xl space-y-4 animate-in fade-in duration-150">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-bold text-brand">Adults</div>
                          <div className="text-2xs text-[#71847e]">Age 13+</div>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            disabled={adults <= 1}
                            onClick={() => {
                              setAdults((a) => a - 1);
                              setGuestsCount((g) => g - 1);
                            }}
                            className="w-7 h-7 rounded-full border border-line flex items-center justify-center text-sm disabled:opacity-30 disabled:cursor-not-allowed hover:border-brand"
                          >
                            -
                          </button>
                          <span className="text-xs font-bold w-4 text-center">{adults}</span>
                          <button
                            type="button"
                            disabled={guestsCount >= (stay.maxGuests || 4)}
                            onClick={() => {
                              setAdults((a) => a + 1);
                              setGuestsCount((g) => g + 1);
                            }}
                            className="w-7 h-7 rounded-full border border-line flex items-center justify-center text-sm disabled:opacity-30 disabled:cursor-not-allowed hover:border-brand"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-bold text-brand">Children</div>
                          <div className="text-2xs text-[#71847e]">Ages 2–12</div>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            disabled={children <= 0}
                            onClick={() => {
                              setChildren((c) => c - 1);
                              setGuestsCount((g) => g - 1);
                            }}
                            className="w-7 h-7 rounded-full border border-line flex items-center justify-center text-sm disabled:opacity-30 disabled:cursor-not-allowed hover:border-brand"
                          >
                            -
                          </button>
                          <span className="text-xs font-bold w-4 text-center">{children}</span>
                          <button
                            type="button"
                            disabled={guestsCount >= (stay.maxGuests || 4)}
                            onClick={() => {
                              setChildren((c) => c + 1);
                              setGuestsCount((g) => g + 1);
                            }}
                            className="w-7 h-7 rounded-full border border-line flex items-center justify-center text-sm disabled:opacity-30 disabled:cursor-not-allowed hover:border-brand"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-[#f0ebe0]">
                        <span className="text-2xs text-[#768882]">Max {stay.maxGuests || 4} guests</span>
                        <button
                          type="button"
                          onClick={() => setGuestsDropdownOpen(false)}
                          className="text-xs font-bold text-brand underline cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Reserve Button → Full Checkout Page */}
              <button
                type="button"
                onClick={() => router.push(checkoutUrl)}
                disabled={!quote}
                className="btn btn-primary btn-lg w-full flex items-center justify-center gap-2"
              >
                <span>Reserve this Stay</span>
                <SparklesIcon className="w-4 h-4 text-accent-soft" />
              </button>

              <div className="text-center text-xs text-[#71847e]">
                You won&apos;t be charged yet
              </div>

              {/* Price breakdown from the server quote (what checkout will charge) */}
              <div className="space-y-3 pt-4 border-t border-[#ede7db] text-xs text-[#4e625c]">
                {quoteLoading && !quote && <p className="text-center text-muted">Checking price…</p>}
                {!quoteLoading && quoteError && (
                  <p className="text-center font-semibold text-danger">{quoteError}</p>
                )}
                {quote && (
                  <>
                    <div className="flex items-center justify-between">
                      <span>
                        {quote.nights} night{quote.nights > 1 ? "s" : ""}
                      </span>
                      <span className="font-semibold text-brand">₹{Number(quote.base_price || 0).toLocaleString("en-IN")}</span>
                    </div>
                    {Number(quote.discount) > 0 && (
                      <div className="flex items-center justify-between text-brand-hover">
                        <span>Discount</span>
                        <span className="font-semibold">-₹{Number(quote.discount).toLocaleString("en-IN")}</span>
                      </div>
                    )}
                    {Number(quote.cleaning_fee) > 0 && (
                      <div className="flex items-center justify-between">
                        <span>Cleaning fee</span>
                        <span className="font-semibold text-brand">₹{Number(quote.cleaning_fee).toLocaleString("en-IN")}</span>
                      </div>
                    )}
                    {Number(quote.room_gst) > 0 && (
                      <div className="flex items-center justify-between">
                        <span>GST on room</span>
                        <span className="font-semibold text-brand">₹{Number(quote.room_gst).toLocaleString("en-IN")}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span>Payana service fee</span>
                      <span className="font-semibold text-brand">₹{Number(quote.guest_fee || 0).toLocaleString("en-IN")}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>GST on service fee</span>
                      <span className="font-semibold text-brand">₹{Number(quote.guest_fee_gst || 0).toLocaleString("en-IN")}</span>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-line text-sm font-bold text-brand">
                      <span>Total</span>
                      <span className="text-base text-brand">₹{Number(quote.total_paid || 0).toLocaleString("en-IN")}</span>
                    </div>
                  </>
                )}
              </div>

            </div>
          </div>
        </div>
      </main>

      {/* Floating Mobile Bottom Reservation Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-line px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] flex items-center justify-between gap-3 shadow-xl">
        <div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-lg font-bold text-brand">
              ₹{displayedNightlyPrice.toLocaleString("en-IN")}
            </span>
            <span className="text-xs text-[#6e807b]">/ night</span>
          </div>
          <div className="text-xs text-[#485d56] underline">
            {shortDate(checkIn)} – {shortDate(checkOut)} · {nights} {nights === 1 ? "night" : "nights"}
          </div>
        </div>

        <button
          type="button"
          onClick={() => router.push(checkoutUrl)}
                disabled={!quote}
          className="btn btn-primary btn-md"
        >
          Reserve
        </button>
      </div>

      {/* Global Footer */}
      <Footer />

      {/* FULLSCREEN PHOTO LIGHTBOX MODAL */}
      {lightboxOpen && (
        <div className="fixed inset-0 z-50 bg-black/95 flex flex-col justify-between p-4 sm:p-6 backdrop-blur-sm animate-in fade-in duration-200 select-none">
          {/* Top Bar */}
          <div className="flex items-center justify-between text-white max-w-7xl mx-auto w-full">
            <span className="text-xs sm:text-sm font-semibold tracking-wider text-white/80">
              {activePhotoIdx + 1} / {gallery.length} · {stay.title}
            </span>
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              <CloseIcon className="w-5 h-5" />
            </button>
          </div>

          {/* Central Image with Prev/Next Controls */}
          <div className="relative flex-1 flex items-center justify-center max-w-6xl mx-auto w-full my-4">
            <button
              type="button"
              onClick={() =>
                setActivePhotoIdx((prev) => (prev - 1 + gallery.length) % gallery.length)
              }
              className="absolute left-2 sm:left-4 z-20 p-3 rounded-full bg-black/50 hover:bg-black/80 text-white transition-all cursor-pointer backdrop-blur-sm"
            >
              <ChevronLeftIcon className="w-6 h-6" />
            </button>

            <img loading="lazy" decoding="async"
              src={gallery[activePhotoIdx]}
              alt={`Photo ${activePhotoIdx + 1}`}
              className="max-h-[75vh] max-w-full object-contain rounded-2xl shadow-xl transition-all duration-300"
            />

            <button
              type="button"
              onClick={() =>
                setActivePhotoIdx((prev) => (prev + 1) % gallery.length)
              }
              className="absolute right-2 sm:right-4 z-20 p-3 rounded-full bg-black/50 hover:bg-black/80 text-white transition-all cursor-pointer backdrop-blur-sm"
            >
              <ChevronRightIcon className="w-6 h-6" />
            </button>
          </div>

          {/* Bottom Thumbnail Strip */}
          <div className="flex items-center justify-center gap-2 overflow-x-auto py-2 max-w-4xl mx-auto">
            {gallery.map((imgUrl, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setActivePhotoIdx(i)}
                className={`relative w-16 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition-all cursor-pointer ${
                  activePhotoIdx === i ? "border-white scale-105 shadow-md" : "border-transparent opacity-50 hover:opacity-80"
                }`}
              >
                <img loading="lazy" decoding="async" src={imgUrl} alt={`Thumb ${i + 1}`} className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ALL AMENITIES MODAL */}
      {showAllAmenitiesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-xl bg-white rounded-3xl p-6 sm:p-8 shadow-xl border border-line max-h-[85vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowAllAmenitiesModal(false)}
              className="absolute top-5 right-5 p-2 rounded-full text-subtle hover:bg-[#f6f3ea] transition-colors cursor-pointer"
            >
              <CloseIcon className="w-5 h-5" />
            </button>

            <h3 className="text-xl sm:text-2xl font-serif font-bold text-brand mb-2">
              All Amenities at {stay.title}
            </h3>
            <p className="text-xs text-subtle mb-6">As listed by the host.</p>

            {stay.amenities.length === 0 ? (
              <p className="text-sm text-muted">The host has not listed amenities yet.</p>
            ) : (
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm text-ink">
                {stay.amenities.map((a) => (
                  <li key={a} className="flex items-start gap-2">
                    <CheckIcon className="w-4 h-4 mt-0.5 text-success shrink-0" />
                    <span>{a}</span>
                  </li>
                ))}
              </ul>
            )}

            <button
              type="button"
              onClick={() => setShowAllAmenitiesModal(false)}
              className="btn btn-primary btn-md w-full mt-6"
            >
              Done
            </button>
          </div>
        </div>
      )}


      {/* Global Modals for Sign In & Host Partnership */}
      <SignInModal isOpen={signInOpen} onClose={() => setSignInOpen(false)} />
      <ListPropertyModal isOpen={listPropertyOpen} onClose={() => setListPropertyOpen(false)} />
    </div>
  );
}

export default function StayDetailPage({ initialStay }: { initialStay?: Stay | null }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-canvas">
          <div className="flex flex-col items-center gap-3">
            <div className="w-10 h-10 border-3 border-brand border-t-transparent rounded-full animate-spin" />
            <span className="text-sm font-semibold text-brand">Loading stay details...</span>
          </div>
        </div>
      }
    >
      <StayDetailContent initialStay={initialStay} />
    </Suspense>
  );
}
