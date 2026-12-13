"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SignInModal, ListPropertyModal } from "@/components/Modals";
import { HeartIcon, StarIcon } from "@/components/icons";
import { useWishlist } from "@/lib/wishlist";
import { mapDbPropertyToStay } from "@/lib/catalogMapper";
import { Stay } from "@/types";

/** Stays saved with the heart button (kept in this browser). Each one is loaded live, so removed listings disappear. */
export default function WishlistPage() {
  const wishlist = useWishlist();
  const [signInOpen, setSignInOpen] = useState(false);
  const [listPropertyOpen, setListPropertyOpen] = useState(false);
  const [stays, setStays] = useState<Stay[] | null>(null);
  const key = wishlist.ids.join(",");

  useEffect(() => {
    let cancelled = false;
    const ids = key ? key.split(",") : [];
    if (ids.length === 0) {
      setStays([]);
      return;
    }
    Promise.all(
      ids.map((id) =>
        fetch(`/api/properties/${encodeURIComponent(id)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => (d?.property ? mapDbPropertyToStay(d.property, d.property.reviews || []) : null))
          .catch(() => null)
      )
    ).then((list) => !cancelled && setStays(list.filter((s): s is Stay => s !== null)));
    return () => {
      cancelled = true;
    };
  }, [key]);

  return (
    <div className="min-h-screen flex flex-col bg-canvas">
      <Navbar onOpenSignIn={() => setSignInOpen(true)} onOpenListProperty={() => setListPropertyOpen(true)} />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10">
        <h1 className="text-3xl font-serif font-bold text-brand">Wishlist</h1>
        <p className="text-sm text-muted mt-1">Stays you saved on this device.</p>

        {stays === null ? (
          <p className="mt-10 text-sm text-muted">Loading…</p>
        ) : stays.length === 0 ? (
          <div className="mt-10 p-10 rounded-3xl border border-line bg-white text-center">
            <HeartIcon className="w-8 h-8 mx-auto text-accent" />
            <p className="mt-3 text-sm text-brand font-semibold">Nothing saved yet</p>
            <p className="text-xs text-muted mt-1">Tap the heart on any stay to keep it here.</p>
            <Link href="/stays" className="btn btn-primary btn-md mt-5">
              Browse stays
            </Link>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {stays.map((stay) => (
              <div key={stay.id} className="card overflow-hidden">
                <Link href={`/stays/${stay.id}`} className="block relative aspect-[4/3] bg-sand-deep">
                  {stay.image && (
                     
                    <img loading="lazy" decoding="async" src={stay.image} alt={stay.title} className="w-full h-full object-cover" />
                  )}
                </Link>
                <div className="p-4 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/stays/${stay.id}`} className="font-semibold text-brand hover:underline line-clamp-1">
                      {stay.title}
                    </Link>
                    <button
                      type="button"
                      onClick={() => wishlist.toggle(stay.id)}
                      aria-label="Remove from wishlist"
                      className="shrink-0 text-danger"
                    >
                      <HeartIcon className="w-4 h-4 fill-current" filled />
                    </button>
                  </div>
                  <div className="text-xs text-muted">{stay.destination}</div>
                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="font-bold text-brand">
                      ₹{stay.pricePerNight.toLocaleString("en-IN")} <span className="font-normal text-muted">/ night</span>
                    </span>
                    <span className="flex items-center gap-1 text-brand">
                      <StarIcon className="w-3 h-3 text-accent" />
                      {stay.reviewCount > 0 ? stay.rating : "New"}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
      <Footer />
      <SignInModal isOpen={signInOpen} onClose={() => setSignInOpen(false)} />
      <ListPropertyModal isOpen={listPropertyOpen} onClose={() => setListPropertyOpen(false)} />
    </div>
  );
}
