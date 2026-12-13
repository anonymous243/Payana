"use client";

import React, { useRef, useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { Destination } from "@/types";
import { POPULAR_DESTINATIONS } from "@/data/catalogCopy";
import { useI18n } from "@/lib/i18n";

interface PopularDestinationsProps {
  onSelectDestination: (dest: Destination) => void;
}

export function PopularDestinations({
  onSelectDestination,
}: PopularDestinationsProps) {
  const { t } = useI18n();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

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
  }, []);

  const scroll = (direction: "left" | "right") => {
    if (scrollContainerRef.current) {
      const scrollAmount = 550;
      scrollContainerRef.current.scrollBy({
        left: direction === "left" ? -scrollAmount : scrollAmount,
        behavior: "smooth",
      });
    }
  };

  return (
    <section className="py-10 sm:py-14 bg-canvas overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header with Controls */}
        <div className="flex items-end justify-between gap-4 mb-6 sm:mb-8">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.2em] text-accent-ink mb-1">
              Top Regions
            </div>
            <h2 className="text-2xl sm:text-3xl font-serif font-bold text-brand tracking-tight">
              {t("destinations.title")}
            </h2>
            <p className="text-xs sm:text-sm text-muted mt-1 font-normal">
              {t("destinations.subtitle")}
            </p>
          </div>

          {/* Navigation Controls */}
          <div className="flex items-center gap-2">
            <Link
              href="/stays"
              className="btn btn-secondary btn-sm hidden sm:inline-flex items-center gap-1.5 mr-1"
            >
              <span>{t("destinations.exploreAll")}</span>
              <span>→</span>
            </Link>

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
        </div>

        {/* Horizontal Scrolling Destination Rail */}
        <div className="relative -mx-4 px-4 sm:mx-0 sm:px-0">
          <div
            ref={scrollContainerRef}
            className="flex gap-3.5 sm:gap-4 overflow-x-auto scroll-smooth no-scrollbar snap-x snap-mandatory pb-3 pt-1"
          >
            {POPULAR_DESTINATIONS.map((dest) => (
              <button
                type="button"
                key={dest.id}
                onClick={() => onSelectDestination(dest)}
                aria-label={`Stays in ${dest.name}`}
                className="text-left w-[200px] sm:w-[230px] shrink-0 snap-start group relative h-44 sm:h-48 rounded-2xl overflow-hidden cursor-pointer shadow-xs hover:shadow-xl transition-all duration-300 transform hover:-translate-y-1 border border-line"
              >
                {/* Background Image */}
                <Image
                  src={dest.image}
                  alt={dest.name}
                  fill
                  sizes="(max-width: 640px) 200px, 230px"
                  unoptimized={dest.image.startsWith("data:")}
                  className="object-cover object-center transition-transform duration-700 ease-out group-hover:scale-108"
                />

                {/* Gradient Overlay for 100% crisp text readability */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent transition-opacity group-hover:opacity-95" />

                {/* Bottom Destination Details */}
                <div className="absolute inset-0 p-3.5 flex flex-col justify-end text-white">
                  <div className="flex items-end justify-between gap-1">
                    <div className="space-y-0.5">
                      <span className="text-2xs font-bold uppercase tracking-wider text-accent-soft">
                        {dest.state}
                      </span>
                      <h3 className="text-lg font-serif font-bold text-white leading-tight drop-shadow-xs">
                        {dest.name}
                      </h3>
                      <p className="text-2xs text-white/80 line-clamp-1 font-normal">
                        {dest.tagline}
                      </p>
                    </div>

                    <div className="w-6 h-6 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center group-hover:bg-accent-soft group-hover:text-brand transition-all shrink-0">
                      <span className="text-xs font-bold leading-none">→</span>
                    </div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
