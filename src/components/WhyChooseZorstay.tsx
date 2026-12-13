"use client";

import React from "react";
import { HomestayIcon, RupeeIcon, NatureIcon, ShieldCheckIcon } from "./icons";

export function WhyChoosePayana() {
  const features = [
    {
      title: "Unique Stays",
      description: "Homestays, resorts, villas and offbeat properties",
      icon: HomestayIcon,
    },
    {
      title: "Fairer Commissions",
      description: "We keep commissions lower for our host partners",
      icon: RupeeIcon,
    },
    {
      title: "Support Local",
      description: "Helping local communities and independent hosts",
      icon: NatureIcon,
    },
    {
      title: "Safe & Reliable",
      description: "Verified properties and secure bookings",
      icon: ShieldCheckIcon,
    },
  ];

  return (
    <section className="py-16 sm:py-24 bg-[#f7f5ed] border-t border-[#ede7d8]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="mb-12 sm:mb-16">
          <div className="text-xs font-semibold uppercase tracking-[0.2em] text-accent-soft mb-1">
            STAYS · TRAVEL · EXPERIENCES
          </div>
          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-serif font-bold text-brand tracking-tight">
            Why choose Payana?
          </h2>
          <p className="text-sm sm:text-base text-muted mt-2 font-normal">
            A conscious, fairer way to discover authentic stays and cultural travel across India.
          </p>
        </div>

        {/* 4 Feature Columns matching ui.jpeg */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-10">
          {features.map((feature, idx) => {
            const Icon = feature.icon;
            return (
              <div
                key={idx}
                className="flex flex-col items-start space-y-3.5 group"
              >
                {/* Icon in soft circle */}
                <div className="w-12 h-12 rounded-full bg-[#e8e2d2] flex items-center justify-center text-[#12382f] group-hover:bg-brand group-hover:text-white transition-all duration-300 shadow-sm">
                  <Icon className="w-5 h-5" />
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-base sm:text-lg font-semibold text-brand tracking-tight">
                    {feature.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-muted leading-relaxed">
                    {feature.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export const WhyChooseZorstay = WhyChoosePayana;

