"use client";

import React, { useState, useMemo, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import {
  SignInModal,
  ListPropertyModal,
  StayDetailsModal,
} from "@/components/Modals";
import {
  SearchIcon,
  MapPinIcon,
  StarIcon,
  HeartIcon,
  CloseIcon,
} from "@/components/icons";
import { CATEGORIES } from "@/data/catalogCopy";
import { StayTypeIcon, STAY_ICON_PATHS, type StayType } from "@/components/stayIcons";
import { mapDbPropertyToStay } from "@/lib/catalogMapper";
import { calculateAllInNightlyPrice } from "@/lib/pricing";
import { Stay } from "@/types";
import { useWishlist } from "@/lib/wishlist";
import { useI18n } from "@/lib/i18n";
import { parseSearchDates, parseSearchGuests, shortDayLabel } from "@/lib/searchParams";

function StaysContent() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const initialDestination = searchParams.get("destination") || "";
  const initialCategory = searchParams.get("category") || "";
  // Dates and guests from the search bar: guests filter by capacity; both carry over to the stay page.
  const searchGuests = parseSearchGuests(searchParams.get("guests"));
  const searchDates = parseSearchDates(searchParams.get("checkIn"), searchParams.get("checkOut"));
  const stayLinkQuery = (() => {
    const q = new URLSearchParams();
    if (searchDates) {
      q.set("checkIn", searchDates.checkIn);
      q.set("checkOut", searchDates.checkOut);
    }
    if (searchGuests) q.set("guests", String(searchGuests));
    return q.toString();
  })();

  // Search & Filter state
  const [destination, setDestination] = useState(initialDestination);
  const [selectedCategory, setSelectedCategory] = useState(initialCategory || "all");
  const [maxPrice, setMaxPrice] = useState(20000);
  const [minRating, setMinRating] = useState(0);
  const [showAllInPrice, setShowAllInPrice] = useState(true);
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<"recommended" | "price-asc" | "price-desc" | "rating">(
    "recommended"
  );
  const [viewMode, setViewMode] = useState<"grid" | "split">("split");
  const [hoveredStayId, setHoveredStayId] = useState<string | null>(null);
  const [stays, setStays] = useState<Stay[]>([]);
  const [loading, setLoading] = useState(true);

  React.useEffect(() => {
    let isMounted = true;
    setLoading(true);
    fetch("/api/properties")
      .then((res) => (res.ok ? res.json() : { properties: [] }))
      .then((data) => {
        if (isMounted) {
          if (Array.isArray(data.properties)) {
            setStays(data.properties.map((p: any) => mapDbPropertyToStay(p, p.reviews || [])));
          }
          setLoading(false);
        }
      })
      .catch(() => {
        if (isMounted) {
          setStays([]);
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // With dates in the search, only stays that can actually be booked for them are shown.
  // Same check as checkout. If the check fails, nothing is hidden and nothing is claimed.
  const searchCheckIn = searchDates?.checkIn;
  const searchCheckOut = searchDates?.checkOut;
  const [availableIds, setAvailableIds] = useState<Set<string> | null>(null);
  const [availability, setAvailability] = useState<"none" | "loading" | "ok" | "failed">("none");
  React.useEffect(() => {
    if (!searchCheckIn || !searchCheckOut) {
      setAvailableIds(null);
      setAvailability("none");
      return;
    }
    let active = true;
    setAvailability("loading");
    fetch(`/api/stays/available?checkIn=${searchCheckIn}&checkOut=${searchCheckOut}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("availability"))))
      .then((data) => {
        if (!active) return;
        setAvailableIds(new Set(Array.isArray(data.ids) ? data.ids : []));
        setAvailability("ok");
      })
      .catch(() => {
        if (!active) return;
        setAvailableIds(null);
        setAvailability("failed");
      });
    return () => {
      active = false;
    };
  }, [searchCheckIn, searchCheckOut]);

  // Modals state
  const [signInOpen, setSignInOpen] = useState(false);
  const [listPropertyOpen, setListPropertyOpen] = useState(false);
  const [selectedStay, setSelectedStay] = useState<Stay | null>(null);
  const wishlist = useWishlist();

  const allAmenities = [
    "Wi-Fi",
    "Private Pool",
    "Mountain View",
    "Boulder View",
    "Coffee Plantation Walk",
    "Backwater Cruise",
    "Pet-Friendly",
    "Chef on Request",
    "Breakfast Included",
    "Air Conditioning",
  ];

  const toggleAmenity = (amenity: string) => {
    setSelectedAmenities((prev) =>
      prev.includes(amenity)
        ? prev.filter((a) => a !== amenity)
        : [...prev, amenity]
    );
  };

  const toggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    wishlist.toggle(id);
  };

  // Filtered & Sorted Stays
  const filteredStays = useMemo(() => {
    return stays.filter((stay) => {
      // Destination search
      if (
        destination &&
        !stay.destination.toLowerCase().includes(destination.toLowerCase()) &&
        !stay.state?.toLowerCase().includes(destination.toLowerCase()) &&
        !stay.title.toLowerCase().includes(destination.toLowerCase())
      ) {
        return false;
      }

      // Category filter
      if (selectedCategory && selectedCategory !== "all") {
        const catObj = CATEGORIES.find((c) => c.id === selectedCategory);
        const targetName = catObj ? catObj.name.toLowerCase() : selectedCategory.toLowerCase();
        const stayCat = stay.category.toLowerCase();
        
        const matches =
          stayCat.includes(targetName) ||
          targetName.includes(stayCat) ||
          (selectedCategory === "homestays" && stayCat.includes("homestay")) ||
          (selectedCategory === "lodges" && (stayCat.includes("lodge") || stayCat.includes("yatri") || stayCat.includes("inn") || stayCat.includes("hotel"))) ||
          (selectedCategory === "cottages" && (stayCat.includes("cottage") || stayCat.includes("chalet") || stayCat.includes("hill") || stayCat.includes("mountain") || stayCat.includes("stone"))) ||
          (selectedCategory === "plantations" && (stayCat.includes("plantation") || stayCat.includes("coffee") || stayCat.includes("estate") || stayCat.includes("tea"))) ||
          (selectedCategory === "havelis-heritage" && (stayCat.includes("haveli") || stayCat.includes("wada") || stayCat.includes("heritage") || stayCat.includes("ancestral"))) ||
          (selectedCategory === "beach-villas" && (stayCat.includes("beach") || stayCat.includes("coast") || stayCat.includes("villa") || stayCat.includes("sea"))) ||
          (selectedCategory === "farmstays" && (stayCat.includes("farm") || stayCat.includes("orchard") || stayCat.includes("rural"))) ||
          (selectedCategory === "resorts" && (stayCat.includes("resort") || stayCat.includes("retreat") || stayCat.includes("jungle") || stayCat.includes("safari")));

        if (!matches) {
          return false;
        }
      }

      // Booked or blocked for the searched dates
      if (availableIds && !availableIds.has(String(stay.id))) {
        return false;
      }

      // Guest capacity (stays without a stated capacity are kept)
      if (searchGuests && stay.maxGuests && stay.maxGuests < searchGuests) {
        return false;
      }

      // Price filter
      if (stay.pricePerNight > maxPrice) {
        return false;
      }

      // Rating filter
      if (minRating > 0 && stay.rating < minRating) {
        return false;
      }

      // Amenities filter
      if (
        selectedAmenities.length > 0 &&
        !selectedAmenities.every((amenity) =>
          stay.amenities.some((a) => a.toLowerCase().includes(amenity.toLowerCase()))
        )
      ) {
        return false;
      }

      return true;
    }).sort((a, b) => {
      if (sortBy === "price-asc") return a.pricePerNight - b.pricePerNight;
      if (sortBy === "price-desc") return b.pricePerNight - a.pricePerNight;
      if (sortBy === "rating") return b.rating - a.rating;
      return 0; // recommended
    });
  }, [
    stays,
    destination,
    selectedCategory,
    maxPrice,
    minRating,
    selectedAmenities,
    sortBy,
    searchGuests,
    availableIds,
  ]);

  const clearAllFilters = () => {
    setDestination("");
    setSelectedCategory("all");
    setMaxPrice(20000);
    setMinRating(0);
    setSelectedAmenities([]);
    setSortBy("recommended");
  };

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-brand">
      {/* Sticky Navigation */}
      <Navbar
        onOpenSignIn={() => setSignInOpen(true)}
        onOpenListProperty={() => setListPropertyOpen(true)}
        activeNav="Stays"
      />

      {/* Top Filter & Search Header */}
      <section className="bg-white border-b border-[#e9e3d5] sticky top-20 z-20 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 space-y-3.5">
          {/* Main Search Row */}
          <div className="flex flex-col md:flex-row items-center gap-3">
            {/* Search Input */}
            <div className="flex-1 w-full flex items-center gap-2.5 px-4 py-2.5 bg-[#f6f3eb] rounded-full border border-line focus-within:border-brand focus-within:bg-white transition-all">
              <MapPinIcon className="w-4 h-4 text-[#143d33] shrink-0" />
              <input
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder={t("staysPage.searchPlaceholder")}
                className="w-full text-sm font-medium text-[#122e27] placeholder-[#7d8f89] bg-transparent focus:outline-none"
              />
              {destination && (
                <button
                  type="button"
                  onClick={() => setDestination("")}
                  className="p-1 text-[#7d8f89] hover:text-[#122e27]"
                >
                  <CloseIcon className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Price Slider */}
            <div className="w-full md:w-64 flex items-center gap-3 px-4 py-2 bg-[#f6f3eb] rounded-full border border-line">
              <span className="text-xs font-semibold text-[#163830] shrink-0">
                {t("staysPage.maxLabel")} ₹{maxPrice.toLocaleString("en-IN")}
              </span>
              <input
                type="range"
                min={3000}
                max={20000}
                step={500}
                value={maxPrice}
                onChange={(e) => setMaxPrice(Number(e.target.value))}
                className="w-full accent-brand cursor-pointer"
              />
            </div>

            {/* Sorting Dropdown */}
            <div className="w-full md:w-auto flex items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="w-full md:w-auto px-4 py-2.5 bg-white text-xs font-semibold text-[#142e27] border border-[#d8d0c0] rounded-full focus:outline-none focus:border-brand cursor-pointer"
              >
                <option value="recommended">{t("staysPage.sortBy")}: {t("staysPage.sortRecommended")}</option>
                <option value="price-asc">{t("staysPage.sortPriceLow")}</option>
                <option value="price-desc">{t("staysPage.sortPriceHigh")}</option>
                <option value="rating">{t("staysPage.sortRating")}</option>
              </select>

              {/* All-In Pricing Toggle (Radical Pricing Transparency) */}
              <button
                type="button"
                onClick={() => setShowAllInPrice(!showAllInPrice)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-semibold transition-all cursor-pointer ${
                  showAllInPrice
                    ? "bg-brand text-white border-brand shadow-xs"
                    : "bg-white text-[#475b55] border-[#d8d0c0] hover:bg-sand"
                }`}
                title="Toggle all-in pricing including cleaning and taxes"
              >
                <span>{showAllInPrice ? t("staysPage.allInPricing") : t("staysPage.baseNightly")}</span>
                <div
                  className={`w-6 h-3.5 rounded-full p-0.5 transition-colors flex items-center ${
                    showAllInPrice ? "bg-[#25D366]" : "bg-line-strong"
                  }`}
                >
                  <div
                    className={`w-2.5 h-2.5 rounded-full bg-white transition-transform ${
                      showAllInPrice ? "translate-x-2.5" : "translate-x-0"
                    }`}
                  />
                </div>
              </button>

              {/* View Toggle */}
              <div className="hidden lg:flex items-center bg-[#f0eae0] p-1 rounded-full border border-line">
                <button
                  type="button"
                  onClick={() => setViewMode("split")}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                    viewMode === "split"
                      ? "bg-brand text-white shadow-xs"
                      : "text-[#475b55] hover:text-brand"
                  }`}
                >
                  {t("staysPage.mapAndList")}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("grid")}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                    viewMode === "grid"
                      ? "bg-brand text-white shadow-xs"
                      : "text-[#475b55] hover:text-brand"
                  }`}
                >
                  {t("staysPage.gridOnly")}
                </button>
              </div>
            </div>
          </div>

          {/* Categories Pill Bar */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                selectedCategory === "all"
                  ? "bg-brand text-white shadow-xs"
                  : "bg-white text-[#455852] border border-line hover:bg-[#f6f3eb]"
              }`}
            >
              {t("staysPage.allCategories")}
            </button>
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`inline-flex items-center gap-1.5 min-h-10 px-4 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  selectedCategory === cat.id
                    ? "bg-brand text-white shadow-xs"
                    : "bg-white text-[#455852] border border-line hover:bg-[#f6f3eb]"
                }`}
              >
                {cat.id in STAY_ICON_PATHS && <StayTypeIcon type={cat.id as StayType} className="w-4 h-4" />}
                {cat.name}
              </button>
            ))}
          </div>

          {/* Quick Amenities Filter Chips */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5">
            <span className="text-2xs font-semibold text-[#80918b] uppercase tracking-wider shrink-0">
              {t("staysPage.filters")}:
            </span>
            <button
              type="button"
              onClick={() => setMinRating(minRating === 4.9 ? 0 : 4.9)}
              className={`inline-flex items-center min-h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                minRating === 4.9
                  ? "bg-brand text-white"
                  : "bg-[#f4efe4] text-[#556963] hover:bg-[#eae3d5]"
              }`}
            >
              {t("staysPage.rated49")}
            </button>
            {allAmenities.slice(0, 5).map((amenity) => {
              const active = selectedAmenities.includes(amenity);
              return (
                <button
                  key={amenity}
                  type="button"
                  onClick={() => toggleAmenity(amenity)}
                  className={`inline-flex items-center min-h-9 px-3.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? "bg-brand text-white"
                      : "bg-[#f4efe4] text-[#556963] hover:bg-[#eae3d5]"
                  }`}
                >
                  {amenity}
                </button>
              );
            })}
            {(destination || selectedCategory !== "all" || maxPrice < 20000 || selectedAmenities.length > 0) && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-2xs font-semibold text-[#b85d38] underline px-2 cursor-pointer"
              >
                {t("staysPage.resetAll")}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-serif font-bold text-[#102a24]">
              {destination ? `${t("staysPage.staysIn")} ${destination}` : t("staysPage.exploreHeading")}
            </h1>
            <p className="text-xs sm:text-sm text-[#5d6e68] mt-1">
              {filteredStays.length} {t("staysPage.resultsFound")}
              {searchDates && availability === "ok" && (
                <> · available {shortDayLabel(searchDates.checkIn)} – {shortDayLabel(searchDates.checkOut)}</>
              )}
            </p>
            {searchDates && availability === "failed" && (
              <p className="text-xs text-accent-ink mt-1">
                We could not check dates right now. Availability is confirmed on each stay before you pay.
              </p>
            )}          </div>
        </div>

        {destination.toLowerCase().includes("hampi") && (
          <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#102a24]/15 bg-[#102a24] px-5 py-4 text-white shadow-xs">
            <div>
              <p className="text-sm sm:text-base font-semibold">
                Book Hampi stays through hampistays.com
              </p>
              <p className="text-xs text-white/80 mt-0.5">
                Explore curated Hampi heritage stays directly on our dedicated Hampi portal.
              </p>
            </div>
            <a
              href="https://hampistays.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 shrink-0 rounded-full bg-[#F59E0B] px-5 py-2.5 text-xs sm:text-sm font-bold text-[#102a24] hover:bg-[#d97706] hover:text-white transition-colors"
            >
              Visit hampistays.com <span aria-hidden="true">↗</span>
            </a>
          </div>
        )}

        {/* Layout: Split vs Grid */}
        <div className={`grid gap-8 ${viewMode === "split" ? "lg:grid-cols-12" : "grid-cols-1"}`}>
          {/* Properties List Column */}
          <div className={viewMode === "split" ? "lg:col-span-7" : "w-full"}>
            {loading || availability === "loading" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6" aria-busy="true" aria-label="Loading stays">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="card overflow-hidden">
                    <div className="aspect-[4/3] bg-sand-deep" />
                    <div className="p-4 space-y-2">
                      <div className="h-4 w-2/3 bg-sand-deep rounded" />
                      <div className="h-3 w-1/3 bg-sand-deep rounded" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredStays.length === 0 ? (
              <div className="py-20 text-center space-y-4 bg-white rounded-3xl border border-[#ede6d8] p-8">
                <div className="w-16 h-16 mx-auto rounded-full bg-[#f4efe4] flex items-center justify-center text-[#143d33]">
                  <SearchIcon className="w-8 h-8" />
                </div>
                <h3 className="text-xl font-serif font-bold text-[#122e27]">
                  {t("staysPage.noResultsTitle")}
                </h3>
                <p className="text-sm text-[#667772] max-w-sm mx-auto">
                  {t("staysPage.noResultsDesc")}
                </p>
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="btn btn-primary btn-md"
                >
                  {t("staysPage.clearFilters")}
                </button>
              </div>
            ) : (
              <div
                className={`grid gap-6 ${
                  viewMode === "split"
                    ? "grid-cols-1 sm:grid-cols-2"
                    : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                }`}
              >
                {filteredStays.map((stay) => {
                  const isFav = wishlist.isSaved(stay.id);
                  const isHovered = hoveredStayId === stay.id;
                  return (
                    <div
                      key={stay.id}
                      onMouseEnter={() => setHoveredStayId(stay.id)}
                      onMouseLeave={() => setHoveredStayId(null)}
                      onClick={() => setSelectedStay(stay)}
                      className={`group bg-white rounded-2xl overflow-hidden border transition-all duration-300 flex flex-col cursor-pointer ${
                        isHovered
                          ? "border-brand shadow-xl -translate-y-1"
                          : "border-line shadow-xs hover:shadow-md"
                      }`}
                    >
                      {/* Image Container */}
                      <div className="relative aspect-[4/3] overflow-hidden bg-[#e0ded8]">
                        <img loading="lazy" decoding="async"
                          src={stay.image}
                          alt={stay.title}
                          className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-106"
                        />
                        {/* Badges */}
                        {stay.badge && (
                          <span className="absolute top-3 left-3 bg-white/95 backdrop-blur-md text-brand text-2xs font-bold tracking-wide px-2.5 py-1 rounded-full shadow-xs">
                            {stay.badge}
                          </span>
                        )}
                        {/* Wishlist button */}
                        <button
                          type="button"
                          onClick={(e) => toggleFavorite(stay.id, e)}
                          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/80 backdrop-blur-md flex items-center justify-center text-brand hover:text-danger hover:bg-white transition-all shadow-xs"
                          aria-label="Add to wishlist"
                        >
                          <HeartIcon
                            className={`w-4 h-4 ${isFav ? "text-danger fill-current" : ""}`}
                            filled={isFav}
                          />
                        </button>
                      </div>

                      {/* Content */}
                      <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                        <div>
                          <div className="flex items-center justify-between text-xs text-muted mb-1">
                            <span className="font-semibold text-brand">
                              {stay.destination}
                            </span>
                            <div className="flex items-center gap-1 text-[#102a24] font-bold">
                              <StarIcon className="w-3.5 h-3.5 text-accent-soft" />
                              <span>{stay.reviewCount > 0 ? stay.rating : "New"}</span>
                              <span className="text-[#8e9f99] font-normal">
                                ({stay.reviewCount})
                              </span>
                            </div>
                          </div>

                          <h3 className="text-sm font-bold text-[#142e28] group-hover:text-brand transition-colors line-clamp-1">
                            {stay.title}
                          </h3>

                          <div className="flex items-center gap-1.5 text-2xs text-subtle mt-1">
                            {stay.host.avatar ? (
                              <img
                                src={stay.host.avatar}
                                alt={stay.host.name}
                                className="w-5 h-5 rounded-full object-cover shrink-0 border border-line"
                              />
                            ) : (
                              <span className="w-5 h-5 rounded-full bg-sand-deep text-brand text-2xs font-bold flex items-center justify-center shrink-0">
                                {stay.host.name.charAt(0).toUpperCase()}
                              </span>
                            )}
                            <span className="truncate">
                              Hosted by {stay.host.name} {stay.host.isSuperhost && "· Superhost"}
                            </span>
                          </div>

                          {/* Amenity Badges */}
                          <div className="flex flex-wrap items-center gap-1 mt-2.5">
                            {stay.wifiSpeed?.isVerified && (
                              <span className="text-2xs bg-success-wash text-success border border-[#a7f3d0] font-bold px-2 py-0.5 rounded-md flex items-center gap-1">
                                <span></span> {stay.wifiSpeed.downloadMbps} Mbps Wi-Fi
                              </span>
                            )}
                            {stay.amenities.slice(0, stay.wifiSpeed?.isVerified ? 2 : 3).map((a, idx) => (
                              <span
                                key={idx}
                                className="text-2xs bg-sand text-[#556963] px-2 py-0.5 rounded-md"
                              >
                                {a}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Price & Action */}
                        <div className="pt-2.5 border-t border-[#f0ebe0] flex items-center justify-between">
                          <div>
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-base font-bold text-brand">
                                ₹{showAllInPrice
                                  ? calculateAllInNightlyPrice(stay.pricePerNight, 1).toLocaleString("en-IN")
                                  : stay.pricePerNight.toLocaleString("en-IN")}
                              </span>
                              <span className="text-xs text-[#6c7d78]">
                                {showAllInPrice ? "all-in / nt" : "/ night"}
                              </span>
                              {stay.originalPrice && !showAllInPrice && (
                                <span className="text-xs text-[#9ea7a4] line-through">
                                  ₹{stay.originalPrice.toLocaleString("en-IN")}
                                </span>
                              )}
                            </div>
                            {showAllInPrice && (
                              <span className="block text-2xs text-success font-semibold">
                                ✓ Cleaning, taxes &amp; GST inc.
                              </span>
                            )}
                          </div>
                          <a
                            href={`/stays/${stay.id}${stayLinkQuery ? `?${stayLinkQuery}` : ""}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center min-h-9 text-xs font-semibold text-brand hover:underline px-3 rounded-full bg-sand hover:bg-sand-deep transition-colors"
                          >
                            View stay →
                          </a>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Interactive Map Column (Split Mode) */}
          {viewMode === "split" && (
            <div className="hidden lg:block lg:col-span-5 sticky top-52 h-[calc(100vh-240px)] rounded-3xl overflow-hidden border border-line shadow-md bg-[#efeae0] relative">
              {/* Custom Vector Travel Map Canvas of India */}
              <div className="absolute inset-0 bg-sand-deep flex flex-col justify-between p-6 overflow-hidden">
                {/* Map decorative topography lines */}
                <svg
                  className="absolute inset-0 w-full h-full opacity-15 pointer-events-none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <defs>
                    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#0c2b24" strokeWidth="0.5" />
                    </pattern>
                  </defs>
                  <rect width="100%" height="100%" fill="url(#grid)" />
                  <circle cx="50%" cy="40%" r="180" fill="none" stroke="#c5832b" strokeWidth="1" strokeDasharray="4 4" />
                  <circle cx="50%" cy="40%" r="280" fill="none" stroke="#0c2b24" strokeWidth="1" strokeDasharray="8 8" />
                </svg>

                {/* Map Header Overlay */}
                <div className="relative z-10 flex items-center justify-between bg-white/90 backdrop-blur-md px-4 py-2.5 rounded-2xl shadow-xs border border-white/60">
                  <div className="flex items-center gap-2 text-xs font-bold text-brand">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#1b5e4e]" />
                    <span>Interactive Map of India</span>
                  </div>
                  <span className="text-2xs text-[#63756f]">
                    {filteredStays.length} active pins
                  </span>
                </div>

                {/* Map Pins Container */}
                <div className="relative w-full h-full my-4">
                  {/* Region Outlines Label */}
                  <div className="absolute top-8 left-1/2 -translate-x-1/2 text-2xs uppercase font-bold tracking-[0.3em] text-[#8c9c96] pointer-events-none">
                    Himalayas & North
                  </div>
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 text-2xs uppercase font-bold tracking-[0.3em] text-[#8c9c96] pointer-events-none">
                    Central & Western India
                  </div>
                  <div className="absolute bottom-12 left-1/2 -translate-x-1/2 text-2xs uppercase font-bold tracking-[0.3em] text-[#8c9c96] pointer-events-none">
                    Western Ghats & South
                  </div>

                  {/* Render Pins for Stays */}
                  {filteredStays.map((stay, idx) => {
                    const isHovered = hoveredStayId === stay.id;
                    // Position simulation based on India map geometry
                    // Rishikesh / Manali = North (top 15-25%)
                    // Udaipur = North-West (35%, 35%)
                    // Goa / Hampi = Central South (60-70%, 40-50%)
                    // Coorg / Kerala = Deep South (75-88%, 45-55%)
                    let top = "50%";
                    let left = "50%";

                    if (stay.destination === "Manali") {
                      top = "18%";
                      left = "48%";
                    } else if (stay.destination === "Rishikesh") {
                      top = "26%";
                      left = "52%";
                    } else if (stay.destination === "Udaipur") {
                      top = "42%";
                      left = "38%";
                    } else if (stay.destination === "Goa") {
                      top = "66%";
                      left = "36%";
                    } else if (stay.destination === "Hampi") {
                      top = "68%";
                      left = "48%";
                    } else if (stay.destination === "Coorg") {
                      top = "78%";
                      left = "46%";
                    } else if (stay.destination === "Kerala") {
                      top = "86%";
                      left = "48%";
                    } else if (stay.destination === "Pondicherry") {
                      top = "80%";
                      left = "60%";
                    } else {
                      top = `${40 + (idx * 5) % 40}%`;
                      left = `${35 + (idx * 7) % 35}%`;
                    }

                    return (
                      <div
                        key={stay.id}
                        style={{ top, left }}
                        onMouseEnter={() => setHoveredStayId(stay.id)}
                        onMouseLeave={() => setHoveredStayId(null)}
                        onClick={() => setSelectedStay(stay)}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-300 cursor-pointer z-20 ${
                          isHovered ? "scale-115 z-30" : "scale-100"
                        }`}
                      >
                        <div
                          className={`px-2.5 py-1 rounded-full text-xs font-bold shadow-md flex items-center gap-1 transition-colors ${
                            isHovered
                              ? "bg-brand text-white ring-4 ring-brand/20"
                              : "bg-white text-brand border border-[#d8d0c0] hover:bg-brand hover:text-white"
                          }`}
                        >
                          <span className="text-2xs text-accent-soft"></span>
                          <span>
                            ₹{(
                              (showAllInPrice ? calculateAllInNightlyPrice(stay.pricePerNight, 1) : stay.pricePerNight) /
                              1000
                            ).toFixed(1)}k
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Map Legend Footer */}
                <div className="relative z-10 bg-white/90 backdrop-blur-md p-3 rounded-2xl border border-white/60 text-xs text-[#52645f] flex items-center justify-between">
                  <span>Click any pin to inspect verified property details</span>
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    className="text-brand font-semibold underline text-xs"
                  >
                    Switch to Full Grid
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Global Footer */}
      <Footer />

      {/* Interactive Modals */}
      <SignInModal isOpen={signInOpen} onClose={() => setSignInOpen(false)} />
      <ListPropertyModal
        isOpen={listPropertyOpen}
        onClose={() => setListPropertyOpen(false)}
      />
      <StayDetailsModal
        stay={selectedStay}
        onClose={() => setSelectedStay(null)}
        linkQuery={stayLinkQuery}
      />
    </div>
  );
}

export default function StaysPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas p-8">Loading stays...</div>}>
      <StaysContent />
    </Suspense>
  );
}
