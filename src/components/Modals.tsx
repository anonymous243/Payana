"use client";

import React, { useState } from "react";
import Link from "next/link";
import { CloseIcon, CheckIcon, StarIcon, MapPinIcon } from "./icons";
import { Stay } from "@/types";
import { useI18n } from "@/lib/i18n";
import { GuestSignInForm } from "./GuestSignInForm";
import { postSignInPath } from "@/lib/searchParams";

interface SignInModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SignInModal({ isOpen, onClose }: SignInModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="Sign in"
    >
      <div className="relative w-full max-w-md bg-white rounded-3xl p-6 sm:p-8 shadow-xl border border-line max-h-[90vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-5 right-5 p-2 rounded-full text-subtle hover:bg-[#f6f3ea] transition-colors"
        >
          <CloseIcon className="w-5 h-5" />
        </button>
        <GuestSignInForm
          onSignedIn={({ role }) => {
            onClose();
            // A host signing in from the home page goes to their dashboard, not the guest view.
            const target = postSignInPath(role, window.location.pathname);
            if (target !== window.location.pathname) window.location.assign(target);
          }}
        />
      </div>
    </div>
  );
}

interface ListPropertyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ListPropertyModal({ isOpen, onClose }: ListPropertyModalProps) {
  const { t } = useI18n();
  const [submitted, setSubmitted] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    propertyType: "Homestay",
    city: "",
    state: "Karnataka",
    nightlyPrice: "",
    phone: "",
  });

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setTimeout(() => {
      onClose();
      setSubmitted(false);
    }, 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-white rounded-3xl p-6 sm:p-8 shadow-xl border border-line max-h-[90vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-full text-subtle hover:bg-[#f6f3ea] transition-colors"
        >
          <CloseIcon className="w-5 h-5" />
        </button>

        {!submitted ? (
          <div className="space-y-5">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-accent">
                {t("hostSection.eyebrow")}
              </span>
              <h3 className="text-2xl font-serif font-bold text-brand mt-1">
                {t("modals.listTitle")}
              </h3>
              <p className="text-xs sm:text-sm text-[#61746f] mt-1">
                {t("modals.listSubtitle")}
              </p>
            </div>

            <Link
              href="/host/login"
              prefetch={true}
              onClick={onClose}
              className="p-3.5 rounded-2xl bg-brand text-white flex items-center justify-between hover:bg-brand-hover transition-colors group"
            >
              <div>
                <div className="text-xs font-bold text-accent-soft">
                  {t("modals.wizardCta")} →
                </div>
                <div className="text-2xs text-[#bed7d0]">
                  {t("modals.wizardDesc")}
                </div>
              </div>
              <span className="text-lg group-hover:translate-x-1 transition-transform">→</span>
            </Link>

            <div className="relative flex py-1 items-center">
              <div className="flex-grow border-t border-[#e2ddd0]"></div>
              <span className="flex-shrink mx-3 text-xs text-[#80948e] font-medium">{t("modals.orQuickInquiry")}</span>
              <div className="flex-grow border-t border-[#e2ddd0]"></div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-brand-hover mb-1">
                  {t("modals.propNameLabel")}
                </label>
                <input
                  type="text"
                  required
                  placeholder={t("modals.propNamePlaceholder")}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong focus:outline-none focus:border-brand"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-brand-hover mb-1">
                    {t("modals.propCategoryLabel")}
                  </label>
                  <select
                    value={formData.propertyType}
                    onChange={(e) => setFormData({ ...formData, propertyType: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong focus:outline-none focus:border-brand bg-white"
                  >
                    <option>Homestay</option>
                    <option>Lodge</option>
                    <option>Cottage</option>
                    <option>Plantation Stay</option>
                    <option>Haveli & Heritage</option>
                    <option>Beach Villa</option>
                    <option>Farmstay</option>
                    <option>Resort</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-brand-hover mb-1">
                    {t("modals.destCityLabel")}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={t("modals.destCityPlaceholder")}
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong focus:outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-brand-hover mb-1">
                    {t("modals.nightlyRateLabel")}
                  </label>
                  <input
                    type="number"
                    required
                    placeholder="e.g. 4500"
                    value={formData.nightlyPrice}
                    onChange={(e) => setFormData({ ...formData, nightlyPrice: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong focus:outline-none focus:border-brand"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-brand-hover mb-1">
                    {t("modals.hostPhoneLabel")}
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="10-digit number"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-line-strong focus:outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div className="p-3 bg-sand rounded-xl text-xs text-[#526460]">
                {t("modals.noUpfrontNotice")}
              </div>

              <button
                type="submit"
                className="btn btn-primary btn-md w-full"
              >
                {t("modals.submitListingBtn")}
              </button>
            </form>
          </div>
        ) : (
          <div className="py-12 text-center space-y-3">
            <div className="w-16 h-16 mx-auto rounded-full bg-[#e8f4f0] text-brand flex items-center justify-center">
              <CheckIcon className="w-8 h-8" />
            </div>
            <h3 className="text-2xl font-serif font-bold text-brand">
              {t("modals.requestReceivedTitle")}
            </h3>
            <p className="text-xs sm:text-sm text-[#5f706b] max-w-sm mx-auto">
              {t("modals.requestReceivedDesc")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

interface StayModalProps {
  stay: Stay | null;
  onClose: () => void;
  /** Search values to carry to the stay page, e.g. "checkIn=...&checkOut=...&guests=2". */
  linkQuery?: string;
}

export function StayDetailsModal({ stay, onClose, linkQuery }: StayModalProps) {

  if (!stay) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-white rounded-3xl overflow-hidden shadow-xl border border-line max-h-[92vh] flex flex-col">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 z-10 p-2 rounded-full bg-white/80 backdrop-blur-md text-brand hover:bg-white shadow-md transition-colors"
        >
          <CloseIcon className="w-5 h-5" />
        </button>

        <div className="relative aspect-video w-full bg-[#1b3b33] overflow-hidden shrink-0">
          <img loading="lazy" decoding="async"
            src={stay.image}
            alt={stay.title}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
          <div className="absolute bottom-4 left-5 right-5 text-white">
            <span className="text-xs uppercase font-semibold tracking-wider text-accent-soft bg-black/40 px-2.5 py-1 rounded-full">
              {stay.category}
            </span>
            <h3 className="text-2xl sm:text-3xl font-serif font-bold mt-1.5 text-white">
              {stay.title}
            </h3>
            <div className="flex items-center gap-3 text-xs text-white/90 mt-1">
              <span className="flex items-center gap-1">
                <MapPinIcon className="w-3.5 h-3.5" />
                {stay.destination}
              </span>
              <span>·</span>
              <span className="flex items-center gap-1 text-accent-soft font-semibold">
                <StarIcon className="w-3.5 h-3.5" />
                {stay.reviewCount > 0 ? `${stay.rating} (${stay.reviewCount} reviews)` : "New · no reviews yet"}
              </span>
            </div>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-[#eee7da]">
            <div>
              <div className="text-xs text-[#73847f]">Hosted by</div>
              <div className="text-sm font-bold text-[#142f28]">
                {stay.host.name} {stay.host.isSuperhost && "· Superhost"}
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold text-brand">
                ₹{stay.pricePerNight.toLocaleString("en-IN")}
              </div>
              <div className="text-xs text-[#73847f]">per night (taxes included)</div>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#142e28] mb-2">
              Property Amenities & Highlights
            </h4>
            <div className="grid grid-cols-2 gap-2 text-xs text-[#354c46]">
              {stay.amenities.map((a, i) => (
                <div key={i} className="flex items-center gap-2 p-2 bg-sand rounded-xl">
                  <CheckIcon className="w-3.5 h-3.5 text-brand" />
                  <span>{a}</span>
                </div>
              ))}
            </div>
          </div>

          <a
            href={`/stays/${stay.id}${linkQuery ? `?${linkQuery}` : ""}`}
            className="btn btn-primary btn-lg block text-center w-full"
          >
            Choose dates and book
          </a>
        </div>
      </div>
    </div>
  );
}
