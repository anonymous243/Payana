"use client";

import React, { useState } from "react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SignInModal, ListPropertyModal } from "@/components/Modals";

/** Shared page frame for plain information pages (About, Contact, Help). */
export function InfoPageShell({
  badge,
  title,
  subtitle,
  children,
}: {
  badge: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const [signInOpen, setSignInOpen] = useState(false);
  const [listPropertyOpen, setListPropertyOpen] = useState(false);

  return (
    <div className="min-h-screen bg-canvas text-brand flex flex-col justify-between">
      <Navbar onOpenSignIn={() => setSignInOpen(true)} onOpenListProperty={() => setListPropertyOpen(true)} />
      <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
        <div className="border-b border-line pb-8 mb-10">
          <div className="inline-flex items-center px-3.5 py-1 rounded-full bg-brand text-accent text-xs font-bold uppercase tracking-wider mb-3">
            {badge}
          </div>
          <h1 className="text-3xl sm:text-5xl font-serif font-bold text-brand tracking-tight">{title}</h1>
          <p className="mt-3 text-sm sm:text-base text-muted max-w-3xl leading-relaxed">{subtitle}</p>
        </div>
        <div className="space-y-10 text-sm sm:text-base text-ink leading-relaxed">{children}</div>
      </main>
      <Footer />
      <SignInModal isOpen={signInOpen} onClose={() => setSignInOpen(false)} />
      <ListPropertyModal isOpen={listPropertyOpen} onClose={() => setListPropertyOpen(false)} />
    </div>
  );
}

export function InfoSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl sm:text-2xl font-serif font-bold text-brand">{title}</h2>
      {children}
    </section>
  );
}

export const COMPANY = {
  legalName: "ZORVAK Studios LLP",
  address: "2-7-169/19, Prashanthi Nagar, Gangawati, Koppal, Karnataka – 583227, India",
  supportEmail: "support@payana.in",
  privacyEmail: "dpo@payana.in",
};
