"use client";

import React, { useState, useRef, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { Stay } from "@/types";
import { mapDbPropertyToStay } from "@/lib/catalogMapper";
import { calculateAllInNightlyPrice } from "@/lib/pricing";
import { StarIcon, HeartIcon } from "./icons";
import { useWishlist } from "@/lib/wishlist";
import { useI18n } from "@/lib/i18n";

interface FeaturedStaysProps {
  selectedCategory: string;
}

export function FeaturedStays({ selectedCategory }: FeaturedStaysProps) {
  const { t } = useI18n();
  const [stays, setStays] = useState<Stay[]>([]);
  const [loading, setLoading] = useState(true);
  const wishlist = useWishlist();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  useEffect(() => {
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

  const toggleFavorite = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    wishlist.toggle(id);
  };

  const filteredStays =
    selectedCategory && selectedCategory !== "all"
      ? stays.filter((s) => {
          const stayCat = s.category.toLowerCase();
          const target = selectedCategory.toLowerCase();
          return (
            stayCat.includes(target) ||
            target.includes(stayCat) ||
            (target.includes("homestay") && stayCat.includes("homestay")) ||
            (target.includes("lodge") && (stayCat.includes("lodge") || stayCat.includes("yatri") || stayCat.includes("inn") || stayCat.includes("hotel"))) ||
            (target.includes("cottage") && (stayCat.includes("cottage") || stayCat.includes("chalet") || stayCat.includes("hill") || stayCat.includes("stone"))) ||
            (target.includes("plantation") && (stayCat.includes("plantation") || stayCat.includes("coffee") || stayCat.includes("estate") || stayCat.includes("tea"))) ||
            (target.includes("haveli") && (stayCat.includes("haveli") || stayCat.includes("wada") || stayCat.includes("heritage"))) ||
            (target.includes("beach") && (stayCat.includes("beach") || stayCat.includes("coast") || stayCat.includes("villa") || stayCat.includes("goa"))) ||
            (target.includes("farm") && (stayCat.includes("farm") || stayCat.includes("orchard"))) ||
            (target.includes("resort") && (stayCat.includes("resort") || stayCat.includes("retreat") || stayCat.includes("jungle") || stayCat.includes("safari")))
          );
        })
      : stays;

  const checkScrollability = () => {
    if (scrollContainerRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollContainerRef.current;
      setCanScrollLeft(scrollLeft > 10);
      setCanScrollRight(scrollLeft < scrollWidth - clientWidth - 10);
    }
  };

  useEffect(() => {
    checkScrollability();
    const el = scrollContainerRef.current;
    if (el) {
      el.addEventListener("scroll", checkScrollability);
      window.addEventListener("resize", checkScrollability);
      return () => {
        el.removeEventListener("scroll", checkScrollability);
        window.removeEventListener("resize", checkScrollability);
      };
    }
  }, [filteredStays]);

  const scroll = (direction: "left" | "right") => {
    if (scrollContainerRef.current) {
      const scrollAmount = 600;
      scrollContainerRef.current.scrollBy({
        left: direction === "left" ? -scrollAmount : scrollAmount,
        behavior: "smooth",
      });
    }
  };

  return (
    <section className="py-12 sm:py-16 bg-canvas overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header with Title and Scroll Controls */}
        <div className="flex items-end justify-between gap-4 mb-6 sm:mb-8">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.2em] text-accent-ink mb-1">
              {t("featured.eyebrow")}
            </div>
            <h2 className="text-2xl sm:text-3xl font-serif font-bold text-brand tracking-tight">
              {t("featured.title")}
            </h2>
            <p className="text-xs sm:text-sm text-muted mt-1 font-normal">
              {t("featured.subtitle")}
            </p>
          </div>

          {/* Arrow Navigation Controls */}
          {filteredStays.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline text-xs text-subtle font-medium mr-2">
                {filteredStays.length} {t("destinations.staysCount")}
              </span>
              <button
                type="button"
                onClick={() => scroll("left")}
                disabled={!canScrollLeft}
                aria-label="Scroll left"
                className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all ${
                  canScrollLeft
                    ? "border-line-strong bg-white text-brand hover:bg-sand hover:border-brand shadow-xs active:scale-95 cursor-pointer"
                    : "border-line bg-white/50 text-line-strong cursor-not-allowed"
                }`}
              >
                <span className="text-sm font-bold">‹</span>
              </button>
              <button
                type="button"
                onClick={() => scroll("right")}
                disabled={!canScrollRight}
                aria-label="Scroll right"
                className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all ${
                  canScrollRight
                    ? "border-line-strong bg-white text-brand hover:bg-sand hover:border-brand shadow-xs active:scale-95 cursor-pointer"
                    : "border-line bg-white/50 text-line-strong cursor-not-allowed"
                }`}
              >
                <span className="text-sm font-bold">›</span>
              </button>
            </div>
          )}
        </div>

        {/* Empty state when no stays match or exist */}
        {!loading && filteredStays.length === 0 && (
          <div className="py-12 text-center bg-white rounded-3xl border border-line p-8 max-w-xl mx-auto shadow-xs">
            <h3 className="font-serif font-bold text-lg text-brand">
              {stays.length > 0 ? "No stays of this type yet" : "New stays are on their way"}
            </h3>
            <p className="text-xs text-subtle mt-1.5 max-w-md mx-auto">
              {stays.length > 0
                ? "Try another stay type, or browse everything that is available now."
                : "We add a stay only after our team has checked it. Please check back soon."}
            </p>
            <Link href="/stays" className="btn btn-secondary btn-sm inline-flex mt-4">
              Browse all stays
            </Link>
          </div>
        )}

        {/* Horizontal Scrolling Row */}
        {filteredStays.length > 0 && (
          <div className="relative -mx-4 px-4 sm:mx-0 sm:px-0">
            <div
              ref={scrollContainerRef}
              className="flex gap-4 sm:gap-5 overflow-x-auto scroll-smooth no-scrollbar snap-x snap-mandatory pb-4 pt-1"
            >
              {filteredStays.map((stay) => {
                const isFav = wishlist.isSaved(stay.id);
                return (
                  <Link
                    key={stay.id}
                    href={`/stays/${stay.id}`}
                    className="card w-[230px] sm:w-[260px] shrink-0 snap-start group overflow-hidden hover:shadow-md transition-all duration-300 flex flex-col justify-between cursor-pointer"
                  >
                    <div>
                      {/* Compact Image Container with 4:3 Aspect Ratio */}
                      <div className="relative aspect-[4/3] overflow-hidden bg-sand">
                        <Image
                          src={stay.image}
                          alt={stay.title}
                          fill
                          sizes="(max-width: 640px) 230px, 260px"
                          unoptimized={stay.image.startsWith("data:")}
                          className="object-cover transition-transform duration-500 group-hover:scale-105"
                        />

                        {/* Badge */}
                        {stay.badge && (
                          <span className="absolute top-2.5 left-2.5 bg-white/95 backdrop-blur-md text-brand text-2xs font-bold tracking-tight px-2 py-0.5 rounded-full shadow-xs">
                            {stay.badge}
                          </span>
                        )}

                        {/* Favorite Heart Button */}
                        <button
                          type="button"
                          onClick={(e) => toggleFavorite(stay.id, e)}
                          className="absolute top-2.5 right-2.5 w-9 h-9 rounded-full bg-white/90 backdrop-blur-md flex items-center justify-center text-muted hover:text-danger hover:bg-white transition-all shadow-xs"
                          aria-label="Save to wishlist"
                        >
                          <HeartIcon
                            className={`w-3.5 h-3.5 ${isFav ? "text-danger fill-current" : ""}`}
                            filled={isFav}
                          />
                        </button>
                      </div>

                      {/* Compact Card Content */}
                      <div className="p-3.5 space-y-1.5">
                        {/* Destination & Star Rating */}
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-muted truncate">
                            {stay.destination}
                          </span>
                          <div className="flex items-center gap-1 font-bold text-brand shrink-0">
                            <StarIcon className="w-3.5 h-3.5 text-accent-soft" />
                            <span>{stay.reviewCount > 0 ? stay.rating : "New"}</span>
                            {stay.reviewCount > 0 && (
                              <span className="text-2xs font-normal text-subtle">({stay.reviewCount})</span>
                            )}
                          </div>
                        </div>

                        {/* Title - Compact 1-line */}
                        <h3 className="text-sm font-bold text-brand group-hover:text-accent-ink transition-colors line-clamp-1 leading-snug">
                          {stay.title}
                        </h3>

                        {/* Host Avatar + Name */}
                        <div className="flex items-center gap-1.5 text-2xs text-subtle">
                          {stay.host.avatar ? (
                            <img
                              src={stay.host.avatar}
                              alt={stay.host.name}
                              className="w-4 h-4 rounded-full object-cover shrink-0 border border-line"
                            />
                          ) : (
                            <span className="w-4 h-4 rounded-full bg-sand-deep text-brand text-2xs font-bold flex items-center justify-center shrink-0">
                              {stay.host.name.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span className="truncate">Hosted by {stay.host.name}</span>
                        </div>

                        {/* Amenity Pills */}
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {stay.amenities.slice(0, 2).map((amenity, i) => (
                            <span
                              key={i}
                              className="text-2xs bg-sand text-muted border border-line px-1.5 py-0.5 rounded-md truncate max-w-[110px]"
                            >
                              {amenity}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Compact Bottom Price & Action */}
                    <div className="px-3.5 pb-3 pt-2 border-t border-sand flex items-center justify-between">
                      <div>
                        <div className="flex items-baseline gap-1">
                          <span className="text-sm font-bold text-brand">
                            ₹{calculateAllInNightlyPrice(stay.pricePerNight, 1).toLocaleString("en-IN")}
                          </span>
                          <span className="text-2xs text-subtle"> {t("featured.allInNight")}</span>
                        </div>
                        <span className="block text-2xs text-success font-medium">
                          {t("featured.taxesCleaningInc")}
                        </span>
                      </div>

                      <span className="px-3 py-1 bg-brand group-hover:bg-brand-hover text-white text-2xs font-bold rounded-xl transition-colors">
                        {t("featured.viewBtn")} →
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
