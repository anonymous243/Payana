"use client";

import { useState } from "react";
import { parseSearchDates, parseSearchGuests } from "@/lib/searchParams";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { Hero } from "@/components/Hero";
import { PopularDestinations } from "@/components/PopularDestinations";
import { FeaturedStays } from "@/components/FeaturedStays";
import { HostSection } from "@/components/HostSection";
import { Footer } from "@/components/Footer";
import {
  SignInModal,
  ListPropertyModal,
} from "@/components/Modals";
import { Destination } from "@/types";

export default function Home() {
  const router = useRouter();
  const [signInOpen, setSignInOpen] = useState(false);
  const [listPropertyOpen, setListPropertyOpen] = useState(false);
  // Start with every stay type, so the featured row is never empty just because of a preset filter.
  const [selectedCategory, setSelectedCategory] = useState("all");

  const handleSearch = (params: {
    destination: string;
    checkIn: string;
    checkOut: string;
    guests: number;
    category: string;
  }) => {
    const query = new URLSearchParams();
    if (params.destination) {
      query.set("destination", params.destination);
    }
    if (params.category && params.category !== "all") {
      query.set("category", params.category);
    }
    const dates = parseSearchDates(params.checkIn, params.checkOut);
    if (dates) {
      query.set("checkIn", dates.checkIn);
      query.set("checkOut", dates.checkOut);
    }
    const guests = parseSearchGuests(String(params.guests));
    if (guests) {
      query.set("guests", String(guests));
    }
    const queryString = query.toString();
    router.push(`/stays${queryString ? `?${queryString}` : ""}`);
  };

  const handleSelectDestination = (dest: Destination) => {
    router.push(`/stays?destination=${encodeURIComponent(dest.name)}`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-canvas selection:bg-brand selection:text-accent-soft">

      {/* Main Navbar */}
      <Navbar
        onOpenSignIn={() => setSignInOpen(true)}
        onOpenListProperty={() => setListPropertyOpen(true)}
        activeNav="Stays"
      />

      {/* Hero Section with Search and Categories (Matches ui.jpeg) */}
      <Hero
        onSearch={handleSearch}
        selectedCategory={selectedCategory}
        onSelectCategory={(catId) => setSelectedCategory(catId)}
      />

      {/* Popular Destinations Row (Matches ui.jpeg) */}
      <PopularDestinations onSelectDestination={handleSelectDestination} />


      {/* Featured Verified Stays */}
      <div id="featured-section">
        <FeaturedStays selectedCategory={selectedCategory} />
      </div>

      {/* Host Partnership Callout */}
      <HostSection />

      {/* Global Footer */}
      <Footer />

      {/* Modals */}
      <SignInModal
        isOpen={signInOpen}
        onClose={() => setSignInOpen(false)}
      />

      <ListPropertyModal
        isOpen={listPropertyOpen}
        onClose={() => setListPropertyOpen(false)}
      />
    </div>
  );
}
