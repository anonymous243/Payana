"use client";

import React, { useState, useEffect } from "react";
import Image from "next/image";
import { useI18n } from "@/lib/i18n";
import {
  MapPinIcon,
  CalendarIcon,
  UserIcon,
  SearchIcon,
  ChevronDownIcon,
  CloseIcon,
  SparklesIcon,
} from "./icons";
import { STAY_ICONS } from "@/components/stayIcons";
import { addDays, MAX_SEARCH_GUESTS, MAX_SEARCH_NIGHTS, nextWeekend, shortDayLabel, todayIso } from "@/lib/searchParams";

interface HeroProps {
  onSearch: (params: {
    destination: string;
    checkIn: string;
    checkOut: string;
    guests: number;
    category: string;
  }) => void;
  selectedCategory: string;
  onSelectCategory: (categoryId: string) => void;
}

export function Hero({
  onSearch,
  selectedCategory,
  onSelectCategory,
}: HeroProps) {
  const { t } = useI18n();
  // Search bar interactive states
  const [destination, setDestination] = useState("");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [guests, setGuests] = useState(2);
  const today = todayIso();

  // Popover toggle states
  const [activeDropdown, setActiveDropdown] = useState<
    "destination" | "dates" | "guests" | null
  >(null);

  // Global listener to close dropdown on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveDropdown(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Suggestions only. No stay counts here: they would be invented, not real.
  const popularDestinationsList = [
    { name: "Hampi", state: "Karnataka" },
    { name: "Badami & Pattadakal", state: "Karnataka" },
    { name: "Aihole & Banashankari", state: "Karnataka" },
    { name: "Coorg", state: "Karnataka" },
    { name: "Kerala", state: "Backwaters & Hills" },
    { name: "Goa", state: "Goa" },
    { name: "Udaipur", state: "Rajasthan" },
  ];

  const changeCheckIn = (value: string) => {
    setCheckIn(value);
    // Keep check-out after check-in and within the longest searchable stay.
    if (value && (!checkOut || checkOut <= value || checkOut > addDays(value, MAX_SEARCH_NIGHTS))) {
      setCheckOut(addDays(value, 1));
    }
  };

  const categories = [
    { id: "all", label: "All stays", icon: SparklesIcon },
    { id: "homestays", label: t("hero.homestays"), icon: STAY_ICONS["homestays"] },
    { id: "lodges", label: t("hero.lodges"), icon: STAY_ICONS["lodges"] },
    { id: "cottages", label: t("hero.cottages"), icon: STAY_ICONS["cottages"] },
    { id: "plantations", label: t("hero.plantations"), icon: STAY_ICONS["plantations"] },
    { id: "havelis-heritage", label: t("hero.havelisHeritage"), icon: STAY_ICONS["havelis-heritage"] },
    { id: "beach-villas", label: t("hero.beachVillas"), icon: STAY_ICONS["beach-villas"] },
    { id: "farmstays", label: t("hero.farmstays"), icon: STAY_ICONS["farmstays"] },
    { id: "resorts", label: t("hero.resorts"), icon: STAY_ICONS["resorts"] },
  ];

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveDropdown(null);
    onSearch({
      destination: destination.trim(),
      checkIn: checkIn && checkOut ? checkIn : "",
      checkOut: checkIn && checkOut ? checkOut : "",
      guests,
      category: selectedCategory,
    });
  };

  return (
    // No overflow-hidden on the section: the search popups hang below the hero and must not be
    // clipped. Only the background layer is clipped. z-20 keeps the popups above the next sections.
    <section className="relative z-20 w-full bg-[#e9ded2]">
      {/* Hero Background Image - Seamless and crisp */}
      <div className="absolute inset-0 z-0 overflow-hidden">
        <Image
          src="/hero-bg.jpg"
          alt="Hampi sunrise over temple and boulder landscape"
          fill
          priority
          quality={80}
          sizes="100vw"
          className="object-cover object-center"
        />
        {/* Clean, seamless gradient at bottom that blends naturally into the page */}
        <div className="absolute bottom-0 left-0 right-0 h-40 bg-gradient-to-t from-canvas via-canvas/70 to-transparent pointer-events-none" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16 pb-10 sm:pb-12 flex flex-col justify-between min-h-[500px] lg:min-h-[550px]">
        {/* Top Text Content - 100% legible, high-contrast, no green text */}
        <div className="max-w-2xl space-y-3.5 pt-3">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/80 backdrop-blur-md border border-white/70 shadow-xs">
            <span className="w-2 h-2 rounded-full bg-accent-ink" />
            <span className="text-xs font-bold tracking-[0.2em] uppercase text-brand-hover">
              {t("hero.curatedBadge")}
            </span>
          </div>

          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-serif font-bold tracking-tight text-brand leading-[1.08] drop-shadow-xs">
            {t("hero.title")}
          </h1>

          <div className="pt-1">
            <p className="text-sm sm:text-base text-brand-hover font-medium leading-relaxed max-w-lg bg-white/80 backdrop-blur-md px-4 py-2.5 rounded-2xl border border-white/70 shadow-xs">
              {t("hero.subtitle")}
            </p>
          </div>
        </div>

        {/* Bottom Search Bar and Categories Container */}
        <div className="mt-8 sm:mt-10 space-y-5 relative">
          {/* Transparent Backdrop to close any open dropdown when clicking outside */}
          {activeDropdown && (
            <div
              className="fixed inset-0 z-30 bg-black/10 backdrop-blur-[0.5px] transition-opacity cursor-default"
              onClick={() => setActiveDropdown(null)}
            />
          )}

          {/* Main Floating Search Bar Card */}
          <div className="relative z-40 bg-white rounded-3xl sm:rounded-full p-2.5 sm:p-2 shadow-[0_16px_36px_rgba(15,40,34,0.12)] border border-[#e5ded2]">
            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-col sm:flex-row sm:items-center divide-y sm:divide-y-0 sm:divide-x divide-[#eee7da]"
            >
              {/* Destination Input - Manual typing + suggestions */}
              <div className="relative flex-1 px-4 py-2 sm:py-2 group hover:bg-sand sm:rounded-l-full transition-colors">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-[#f4efe6] rounded-full text-ink shrink-0">
                    <MapPinIcon className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <label
                      htmlFor="destination-input"
                      className="block text-xs font-semibold text-brand tracking-wide cursor-text"
                    >
                      {t("hero.where")}
                    </label>
                    <input
                      id="destination-input"
                      type="text"
                      value={destination}
                      onChange={(e) => {
                        setDestination(e.target.value);
                        setActiveDropdown("destination");
                      }}
                      onFocus={() => setActiveDropdown("destination")}
                      placeholder={t("hero.wherePlaceholder")}
                      autoComplete="off"
                      className="w-full text-sm font-medium text-brand placeholder-[#7d8e88] bg-transparent border-none focus:outline-none focus:ring-0 p-0"
                    />
                  </div>
                  {destination && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDestination("");
                      }}
                      className="p-1 rounded-full text-subtle hover:text-brand hover:bg-[#e8e2d4] transition-colors"
                      title="Clear destination"
                    >
                      <CloseIcon className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Destination Dropdown Modal */}
                {activeDropdown === "destination" && (
                  <div
                    className="card absolute top-full left-0 mt-3 w-80 shadow-xl p-4 z-50 animate-in fade-in slide-in-from-top-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between mb-2 px-1">
                      <p className="text-xs font-semibold text-subtle uppercase tracking-wider">
                        {destination ? t("hero.matchingPlaces") : t("hero.popularDestinations")}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setActiveDropdown(null);
                        }}
                        className="flex items-center gap-1 px-2 py-0.5 text-xs font-semibold text-muted hover:text-brand bg-[#f2ede4] hover:bg-[#e8e0d2] rounded-full transition-colors cursor-pointer"
                      >
                        <span>{t("common.close")}</span>
                        <span className="text-2xs">✕</span>
                      </button>
                    </div>
                    <div className="space-y-1 max-h-60 overflow-y-auto">
                      {popularDestinationsList
                        .filter(
                          (dest) =>
                            !destination ||
                            dest.name.toLowerCase().includes(destination.toLowerCase()) ||
                            dest.state.toLowerCase().includes(destination.toLowerCase())
                        )
                        .map((dest) => (
                          <button
                            key={dest.name}
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDestination(dest.name);
                              setActiveDropdown(null);
                            }}
                            className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-sand transition-colors text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-3">
                              <span className="p-2 bg-[#f1ede3] rounded-xl text-ink">
                                <MapPinIcon className="w-4 h-4" />
                              </span>
                              <div>
                                <div className="text-sm font-semibold text-brand">
                                  {dest.name}
                                </div>
                                <div className="text-xs text-subtle">
                                  {dest.state}
                                </div>
                              </div>
                            </div>
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Check-in Date */}
              <div className="relative flex-1 px-4 py-3 sm:py-2.5 cursor-pointer hover:bg-sand transition-colors sm:w-44">
                <button
                  type="button"
                  onClick={() =>
                    setActiveDropdown(
                      activeDropdown === "dates" ? null : "dates"
                    )
                  }
                  className="w-full text-left flex items-start gap-3"
                >
                  <div className="p-2 bg-[#f4efe6] rounded-full text-ink mt-0.5 shrink-0">
                    <CalendarIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block text-xs font-semibold text-brand">
                      {t("hero.checkIn")}
                    </span>
                    <span className="block text-sm text-muted">
                      {checkIn ? shortDayLabel(checkIn) : t("hero.addDates")}
                    </span>
                  </div>
                </button>
              </div>

              {/* Check-out Date */}
              <div className="relative flex-1 px-4 py-3 sm:py-2.5 cursor-pointer hover:bg-sand transition-colors sm:w-44">
                <button
                  type="button"
                  onClick={() =>
                    setActiveDropdown(
                      activeDropdown === "dates" ? null : "dates"
                    )
                  }
                  className="w-full text-left flex items-start gap-3"
                >
                  <div className="p-2 bg-[#f4efe6] rounded-full text-ink mt-0.5 shrink-0">
                    <CalendarIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block text-xs font-semibold text-brand">
                      {t("hero.checkOut")}
                    </span>
                    <span className="block text-sm text-muted">
                      {checkOut ? shortDayLabel(checkOut) : t("hero.addDates")}
                    </span>
                  </div>
                </button>

                {/* Interactive Dates Popover */}
                {activeDropdown === "dates" && (
                  <div
                    className="card absolute top-full left-1/2 -translate-x-1/2 sm:left-auto sm:right-0 mt-3 w-80 shadow-xl p-5 z-50 animate-in fade-in slide-in-from-top-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-sm font-semibold text-brand">
                        {t("hero.selectStayDates")}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setActiveDropdown(null);
                        }}
                        className="text-xs font-semibold text-muted hover:text-brand bg-[#f2ede4] px-2 py-0.5 rounded-full"
                      >
                        {t("common.close")} ✕
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-3 mb-4">
                      <div>
                        <label htmlFor="hero-check-in" className="text-xs text-[#63746f] block mb-1">
                          {t("hero.checkIn")}
                        </label>
                        <input
                          id="hero-check-in"
                          type="date"
                          min={today}
                          value={checkIn}
                          onChange={(e) => changeCheckIn(e.target.value)}
                          className="w-full text-xs p-2 border border-line rounded-xl text-brand focus:outline-none focus:border-brand"
                        />
                      </div>
                      <div>
                        <label htmlFor="hero-check-out" className="text-xs text-[#63746f] block mb-1">
                          {t("hero.checkOut")}
                        </label>
                        <input
                          id="hero-check-out"
                          type="date"
                          min={checkIn ? addDays(checkIn, 1) : addDays(today, 1)}
                          max={checkIn ? addDays(checkIn, MAX_SEARCH_NIGHTS) : undefined}
                          value={checkOut}
                          onChange={(e) => setCheckOut(e.target.value)}
                          className="w-full text-xs p-2 border border-line rounded-xl text-brand focus:outline-none focus:border-brand"
                        />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const weekend = nextWeekend();
                          setCheckIn(weekend.checkIn);
                          setCheckOut(weekend.checkOut);
                          setActiveDropdown(null);
                        }}
                        className="flex-1 py-1.5 text-xs bg-[#f4efe6] hover:bg-[#ede5d8] text-brand rounded-xl font-medium cursor-pointer"
                      >
                        {t("hero.weekendGetaway")}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setActiveDropdown(null);
                        }}
                        className="btn btn-primary btn-sm"
                      >
                        {t("hero.done")}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Guests Count */}
              <div className="relative px-4 py-3 sm:py-2.5 cursor-pointer hover:bg-sand transition-colors sm:w-44">
                <button
                  type="button"
                  onClick={() =>
                    setActiveDropdown(
                      activeDropdown === "guests" ? null : "guests"
                    )
                  }
                  className="w-full text-left flex items-start gap-3"
                >
                  <div className="p-2 bg-[#f4efe6] rounded-full text-ink mt-0.5 shrink-0">
                    <UserIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block text-xs font-semibold text-brand">
                      {t("hero.guestsLabel")}
                    </span>
                    <span className="flex items-center gap-1 text-sm text-muted">
                      {guests} {guests > 1 ? t("common.guests") : t("common.guest")}{" "}
                      <ChevronDownIcon className="w-3 h-3 text-[#7d8d88]" />
                    </span>
                  </div>
                </button>

                {/* Guests Counter Popover */}
                {activeDropdown === "guests" && (
                  <div
                    className="card absolute top-full right-0 mt-3 w-72 shadow-xl p-5 z-50 animate-in fade-in slide-in-from-top-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-[#f2ede4]">
                      <span className="text-xs font-semibold text-subtle uppercase tracking-wider">
                        {t("hero.selectGuestsRooms")}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setActiveDropdown(null);
                        }}
                        className="text-xs font-semibold text-muted hover:text-brand bg-[#f2ede4] px-2 py-0.5 rounded-full"
                      >
                        {t("common.close")} ✕
                      </button>
                    </div>

                    <div className="flex items-center justify-between py-3 border-b border-[#f2ede4]">
                      <div>
                        <div className="text-sm font-semibold text-brand">
                          {t("hero.guestsLabel")}
                        </div>
                        <div className="text-xs text-subtle">
                          {t("hero.agesAbove13")}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setGuests(Math.max(1, guests - 1))}
                          disabled={guests <= 1}
                          aria-label="Fewer guests"
                          className="w-8 h-8 rounded-full border border-line flex items-center justify-center text-brand hover:bg-sand cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          -
                        </button>
                        <span className="text-sm font-semibold w-4 text-center">
                          {guests}
                        </span>
                        <button
                          type="button"
                          onClick={() => setGuests(Math.min(MAX_SEARCH_GUESTS, guests + 1))}
                          disabled={guests >= MAX_SEARCH_GUESTS}
                          aria-label="More guests"
                          className="w-8 h-8 rounded-full border border-line flex items-center justify-center text-brand hover:bg-sand cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setActiveDropdown(null);
                      }}
                      className="btn btn-primary btn-sm w-full mt-2"
                    >
                      {t("hero.apply")} ({guests} {guests > 1 ? t("common.guests") : t("common.guest")})
                    </button>
                  </div>
                )}
              </div>

              {/* Search Button */}
              <div className="p-2 sm:p-1 flex items-center justify-center">
                <button
                  type="submit"
                  className="btn btn-primary btn-lg w-full sm:w-auto flex items-center justify-center gap-2.5"
                >
                  <SearchIcon className="w-4 h-4 text-[#badfd4]" />
                  <span>{t("hero.searchStays")}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Categories Pill Bar - 100% visible and high contrast on any background */}
          <div className="bg-white/95 backdrop-blur-md rounded-2xl p-2 sm:p-2.5 shadow-[0_4px_24px_rgba(15,40,34,0.08)] border border-white/80">
            <div
              id="categories"
              className="flex items-center justify-between overflow-x-auto no-scrollbar gap-1.5 sm:gap-3 py-1 px-1"
            >
              {categories.map((cat) => {
                const Icon = cat.icon;
                const isSelected = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onSelectCategory(cat.id)}
                    className={`flex flex-col items-center justify-center gap-1.5 px-3 py-2 min-w-[85px] sm:min-w-[95px] rounded-xl transition-all cursor-pointer group ${isSelected
                      ? "bg-brand text-white shadow-xs"
                      : "text-brand hover:bg-[#f3ede1]"
                      }`}
                  >
                    <div
                      className={`p-2 rounded-full transition-all duration-200 ${isSelected
                        ? "bg-[#164439] text-white"
                        : "bg-[#eee7da] text-brand group-hover:bg-[#e4dbca]"
                        }`}
                    >
                      <Icon className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                    </div>
                    <span
                      className={`text-xs whitespace-nowrap tracking-tight transition-colors ${isSelected
                        ? "font-bold text-white"
                        : "font-semibold text-brand"
                        }`}
                    >
                      {cat.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
