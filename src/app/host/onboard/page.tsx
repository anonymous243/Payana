"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  PayanaLogo,
  CheckIcon,
} from "@/components/icons";
import { compressImage } from "@/lib/storage/compress";
import { useI18n } from "@/lib/i18n";
import { StayTypeIcon } from "@/components/stayIcons";
import { isValidPincode } from "@/lib/validation/pincode";
import { GoogleAddressAutocomplete } from "@/components/GoogleAddressAutocomplete";

// Popular destination presets for 1-click location auto-fill
const POPULAR_DESTINATIONS = [
  { city: "Coorg", state: "Karnataka" },
  { city: "Goa", state: "Goa" },
  { city: "Hampi", state: "Karnataka" },
  { city: "Udaipur", state: "Rajasthan" },
  { city: "Manali", state: "Himachal Pradesh" },
  { city: "Rishikesh", state: "Uttarakhand" },
  { city: "Badami", state: "Karnataka" },
  { city: "Kerala", state: "Kerala" },
];

const DRAFT_VERSION = 1;
const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

function draftKey(userId: string) {
  return `payana:host-onboard-draft:${userId}`;
}

function readDraft(userId: string): { formData: any; step: number; isCustomTitle?: boolean } | null {
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d?.v !== DRAFT_VERSION || typeof d.savedAt !== "number" || Date.now() - d.savedAt > DRAFT_MAX_AGE_MS) {
      window.localStorage.removeItem(draftKey(userId));
      return null;
    }
    if (!d.formData || typeof d.formData !== "object") return null;
    const step = Number(d.step);
    return { formData: d.formData, step: step >= 1 && step <= 3 ? step : 1, isCustomTitle: d.isCustomTitle };
  } catch {
    return null;
  }
}

function writeDraft(userId: string, draft: { formData: any; step: number; isCustomTitle: boolean }) {
  try {
    window.localStorage.setItem(draftKey(userId), JSON.stringify({ v: DRAFT_VERSION, savedAt: Date.now(), ...draft }));
  } catch {
    // Storage full or blocked (private mode): the form still works, it just isn't saved.
  }
}

function clearDraft(userId: string) {
  try {
    window.localStorage.removeItem(draftKey(userId));
  } catch {
    // ignore
  }
}

export default function HostOnboardingPage() {
  const { t } = useI18n();
  const router = useRouter();
  // 3-Step Express Architecture (Steps 1, 2, 3 + Step 4 Success)
  const [currentStep, setCurrentStep] = useState(1);
  const totalSteps = 3;

  const [newAmenityInput, setNewAmenityInput] = useState("");
  const [isCustomTitle, setIsCustomTitle] = useState(false);

  // Cloudflare R2 / Photo Upload States
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [publishError, setPublishError] = useState("");
  const [publishing, setPublishing] = useState(false);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploadingPhotos(true);
    setUploadError("");
    setUploadProgressText(`Compressing & preparing ${files.length} photos...`);

    // Photos that finished uploading are kept even if a later one fails.
    const newUrls: string[] = [];
    try {
      const compressedFiles: File[] = [];
      for (let i = 0; i < files.length; i++) {
        setUploadProgressText(`Preparing photo ${i + 1} of ${files.length}...`);
        const compressed = await compressImage(files[i]);
        compressedFiles.push(compressed);
      }

      // One photo per request: all photos in one request went over the server's
      // request-size limit and the whole batch failed.
      for (let i = 0; i < compressedFiles.length; i++) {
        setUploadProgressText(`Uploading photo ${i + 1} of ${compressedFiles.length}...`);
        const bodyFormData = new FormData();
        bodyFormData.append("files", compressedFiles[i]);

        const res = await fetch("/api/upload", {
          method: "POST",
          body: bodyFormData,
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !Array.isArray(data.files)) {
          throw new Error(data.error || `Failed to upload photo ${i + 1}. Please try again.`);
        }
        newUrls.push(...data.files.map((f: any) => f.url));
      }
      setUploadProgressText("");
    } catch (err: any) {
      console.error("Photo upload error:", err);
      setUploadError(err.message || "Failed to upload photos. Please try again.");
    } finally {
      if (newUrls.length > 0) {
        setFormData((prev) => ({
          ...prev,
          photos: [...newUrls, ...prev.photos],
          coverPhoto: newUrls[0] || prev.coverPhoto,
        }));
      }
      setIsUploadingPhotos(false);
      e.target.value = "";
    }
  };

  const handleRemovePhoto = (photoUrlToRemove: string) => {
    setFormData((prev) => {
      const remaining = prev.photos.filter((p) => p !== photoUrlToRemove);
      const newCover = prev.coverPhoto === photoUrlToRemove ? remaining[0] || "" : prev.coverPhoto;
      return {
        ...prev,
        photos: remaining,
        coverPhoto: newCover,
      };
    });
  };

  // Onboarding Form State - Clean, unified 3-step payload
  const [formData, setFormData] = useState({
    // Step 1: The Space & Rental Model
    rentalType: "entire" as "entire" | "rooms", // "entire" = Entire Place, "rooms" = By the Room
    category: "Homestay",
    city: "Coorg",
    state: "Karnataka",
    streetAddress: "",
    landmark: "",
    pincode: "",
    // If Entire Place
    maxGuests: 4,
    bedrooms: 2,
    beds: 2,
    bathrooms: 2,
    // If Individual Rooms
    rooms: [
      { id: "room-1", name: "", bedType: "", maxGuests: 2, pricePerNight: 0, ensuiteBath: true },
    ] as Array<{
      id: string;
      name: string;
      bedType: string;
      maxGuests: number;
      pricePerNight: number;
      ensuiteBath: boolean;
    }>,

    // Step 2: The Look & Perks
    coverPhoto: "",
    photos: [] as string[],
    amenities: [] as string[],
    wifiSpeed: null as null | {
      isVerified: boolean;
      downloadMbps: number;
      pingMs: number;
      verifiedAt: string;
    },

    // Step 3: Commercials & Fair Rules
    title: "",
    description: "",
    nightlyPrice: 0,
    checkInTime: "02:00 PM",
    checkOutTime: "11:00 AM",
    couplesFriendly: true,
    alcoholAllowed: true,
    cancellationPolicy: "Flexible (100% refund up to 48 hrs before)",
    zeroChoreAgreed: false,
    // Also on Airbnb / Booking.com etc.? null = not answered yet (required).
    listedElsewhere: null as boolean | null,
    otherListingUrls: "",
    hostName: "",
    hostAvatar: "",
  });

  // Draft autosave: phones kill background tabs, so the form is saved in this browser
  // (per host account) after every change and restored when the host comes back.
  const [draftUserId, setDraftUserId] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftReady, setDraftReady] = useState(false);

  useEffect(() => {
    if (!draftUserId) return;
    const raw = readDraft(draftUserId);
    if (raw) {
      setFormData((prev) => ({ ...prev, ...raw.formData, hostName: prev.hostName || raw.formData.hostName || "" }));
      setCurrentStep(raw.step);
      setIsCustomTitle(Boolean(raw.isCustomTitle));
      setDraftRestored(true);
    }
    setDraftReady(true);
  }, [draftUserId]);

  // Runs only after the restored draft is in state, so it never overwrites it with empty fields.
  useEffect(() => {
    if (!draftUserId || !draftReady || currentStep > totalSteps) return;
    writeDraft(draftUserId, { formData, step: currentStep, isCustomTitle });
  }, [draftUserId, draftReady, formData, currentStep, isCustomTitle]);

  const discardDraft = () => {
    if (draftUserId) clearDraft(draftUserId);
    window.location.reload();
  };

  // Verify host session on mount - redirect to /host/login if unauthenticated
  useEffect(() => {
    // The server session decides, so this works on any device and after any sign-in method.
    let active = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        if (!data?.authenticated || data.user?.role !== "host") {
          router.replace("/host/login");
          return;
        }
        const name = data.user.full_name;
        if (name) setFormData((prev) => ({ ...prev, hostName: prev.hostName || name }));
        if (data.user.id) setDraftUserId(String(data.user.id));
      })
      .catch(() => {
        if (active) router.replace("/host/login");
      });
    return () => {
      active = false;
    };
  }, [router]);

  const categories = [
    { title: "Homestay", desc: "Warm stays with local families, home-cooked food & authentic hospitality", icon: "homestays" as const },
    { title: "Lodge", desc: "Clean, budget-friendly rooms near temples, stations & town centres", icon: "lodges" as const },
    { title: "Cottage", desc: "Cozy wooden & stone cottages in hill stations and scenic spots", icon: "cottages" as const },
    { title: "Plantation Stay", desc: "Private bungalows nestled in coffee, tea & spice estates", icon: "plantations" as const },
    { title: "Haveli & Heritage", desc: "Centuries-old courtyards, heritage homes & ancestral mansions", icon: "havelis-heritage" as const },
    { title: "Beach Villa", desc: "Private pool villas and breezy cottages near the sea", icon: "beach-villas" as const },
    { title: "Farmstay", desc: "Farmhouses, fruit orchards & peaceful rural getaways", icon: "farmstays" as const },
    { title: "Resort", desc: "Nature resorts, jungle camps & leisure holiday stays", icon: "resorts" as const },
  ];

  const availableAmenities = [
    "High-Speed Wi-Fi",
    "Clean White Bed Linen & Fresh Towels (Verified)",
    "24/7 Geyser Hot Water Guaranteed",
    "Attached Western Bathroom / Washroom",
    "24/7 Power Backup (Rural-Proof Inverter)",
    "Gated Safe Car & Two-Wheeler Parking",
    "Authentic Home-Cooked Meals",
    "Pure Vegetarian / Khanavali Dining Nearby",
    "Air Conditioning (AC)",
    "Resident Host / Caretaker on Premises",
    "Electric Vehicle (EV) Charging",
    "Private Bonfire & Barbecue Lawn",
    "Pet-Friendly Lawn",
  ];

  // 1. Dynamic Smart Pricing Engine
  const recommendedNightlyPrice = useMemo(() => {
    const cityBaseRates: Record<string, number> = {
      Goa: 5500,
      Coorg: 4200,
      Udaipur: 6000,
      Manali: 3800,
      Rishikesh: 3500,
      Hampi: 2800,
      Badami: 2200,
      Kerala: 4800,
    };
    const base = cityBaseRates[formData.city] || 3500;
    const categoryMultipliers: Record<string, number> = {
      Homestay: 1.0,
      Lodge: 0.75,
      Cottage: 1.25,
      "Plantation Stay": 1.2,
      "Haveli & Heritage": 1.35,
      "Beach Villa": 1.4,
      Farmstay: 1.0,
      Resort: 1.45,
    };
    const mult = categoryMultipliers[formData.category] || 1.0;

    if (formData.rentalType === "rooms") {
      return Math.round((base * mult) / 100) * 100;
    } else {
      const roomsFactor = Math.max(1, formData.bedrooms);
      const total = base * mult + (roomsFactor - 1) * 1500;
      return Math.round(total / 100) * 100;
    }
  }, [formData.city, formData.category, formData.rentalType, formData.bedrooms]);

  // 2. Auto-Generated Title & Description (Kills Writer's Block)
  const autoGeneratedTitle = useMemo(() => {
    if (formData.rentalType === "rooms") {
      return `${formData.category} in ${formData.city} · ${formData.rooms.length} Private ${formData.rooms.length === 1 ? "Room" : "Rooms"}`;
    }
    return `Serene ${formData.bedrooms}-Bedroom ${formData.category} in ${formData.city}`;
  }, [formData.rentalType, formData.category, formData.bedrooms, formData.city, formData.rooms.length]);

  const autoGeneratedDescription = useMemo(() => {
    const spaceText =
      formData.rentalType === "rooms"
        ? `${formData.rooms.length} furnished private ${formData.rooms.length === 1 ? "room" : "rooms"}`
        : `an entire private ${formData.bedrooms}-bedroom haven accommodating up to ${formData.maxGuests} guests`;

    const wifiNotice = formData.wifiSpeed?.isVerified
      ? ` Verified ${formData.wifiSpeed.downloadMbps} Mbps on-premise Wi-Fi guarantees uninterrupted remote work.`
      : "";

    return `Experience authentic regional living at our ${formData.category} in ${formData.city}, ${formData.state}. We offer ${spaceText}, tranquil surroundings, and personalized care.${wifiNotice}`;
  }, [formData.rentalType, formData.rooms.length, formData.bedrooms, formData.maxGuests, formData.category, formData.city, formData.state, formData.wifiSpeed]);

  const activeTitle = formData.title || autoGeneratedTitle;
  const activeDescription = formData.description || autoGeneratedDescription;

  // Commercial Payout Calculations
  const singleNightPayanaEarnings = Math.round(formData.nightlyPrice * 0.96);
  const singleNightStandardOtaEarnings = Math.round(formData.nightlyPrice * 0.82);
  const singleNightExtra = singleNightPayanaEarnings - singleNightStandardOtaEarnings;

  const toggleAmenity = (item: string) => {
    if (formData.amenities.includes(item)) {
      const nextAmenities = formData.amenities.filter((a) => a !== item);
      const stillHasWifi = nextAmenities.some(
        (a) => a.toLowerCase().includes("wi-fi") || a.toLowerCase().includes("wifi")
      );
      setFormData({
        ...formData,
        amenities: nextAmenities,
        wifiSpeed: stillHasWifi ? formData.wifiSpeed : null,
      });
    } else {
      setFormData({ ...formData, amenities: [...formData.amenities, item] });
    }
  };

  const handleAddCustomAmenity = () => {
    if (newAmenityInput.trim()) {
      const trimmed = newAmenityInput.trim();
      if (!formData.amenities.includes(trimmed)) {
        setFormData({ ...formData, amenities: [...formData.amenities, trimmed] });
      }
      setNewAmenityInput("");
    }
  };

  // Room Management (for Individual Rooms model)
  const addRoom = () => {
    const newIdx = formData.rooms.length + 1;
    setFormData((prev) => ({
      ...prev,
      rooms: [
        ...prev.rooms,
        {
          id: `room-${Date.now()}`,
          name: `Room ${newIdx} - Verandah View`,
          bedType: "1 Queen Bed",
          maxGuests: 2,
          pricePerNight: recommendedNightlyPrice,
          ensuiteBath: true,
        },
      ],
    }));
  };

  const updateRoom = (id: string, updates: Partial<(typeof formData.rooms)[0]>) => {
    setFormData((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => (r.id === id ? { ...r, ...updates } : r)),
    }));
  };

  const deleteRoom = (id: string) => {
    if (formData.rooms.length <= 1) return;
    setFormData((prev) => ({
      ...prev,
      rooms: prev.rooms.filter((r) => r.id !== id),
    }));
  };

  // Stepper Handlers
  const handleNext = async () => {
    if (currentStep < totalSteps) {
      setCurrentStep(currentStep + 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      // Step 3 -> Publish! Save final listing to database & localStorage
      const isRoomBased = formData.rentalType === "rooms";
      const payload = {
        title: activeTitle,
        category: formData.category,
        spaceType: isRoomBased ? "Rooms in Property" : "Entire Place",
        inventoryModel: isRoomBased ? "ROOM_BASED" : "ENTIRE_PROPERTY",
        streetAddress: formData.streetAddress.trim(),
        landmark: formData.landmark || null,
        city: formData.city,
        state: formData.state,
        pincode: formData.pincode.trim(),
        nightlyPrice: isRoomBased ? Math.min(...formData.rooms.map((r) => r.pricePerNight)) : formData.nightlyPrice,
        maxGuests: formData.maxGuests,
        bedrooms: formData.bedrooms,
        beds: formData.beds,
        bathrooms: formData.bathrooms,
        amenities: formData.amenities,
        coverPhoto: formData.coverPhoto,
        photos: formData.photos,
        description: activeDescription,
        zeroChoreGuarantee: formData.zeroChoreAgreed,
        listedElsewhere: formData.listedElsewhere,
        otherListingUrls: formData.listedElsewhere ? formData.otherListingUrls : "",
        roomTypes: isRoomBased ? formData.rooms.map((r) => ({
          name: r.name,
          maxOccupancy: r.maxGuests,
          totalInventory: 1,
          basePrice: r.pricePerNight,
          amenities: [r.bedType, r.ensuiteBath ? "Ensuite Bath" : "Shared Bath"].filter(Boolean),
        })) : [],
      };

      const problems: string[] = [];
      if (!payload.streetAddress) problems.push("street address");
      if (!isValidPincode(payload.pincode)) problems.push("6-digit pincode");
      if (formData.listedElsewhere === null) problems.push("whether the property is on other booking sites");
      if (formData.photos.length === 0) problems.push("at least one photo");
      if (!(payload.nightlyPrice > 0)) problems.push("a nightly price");
      if (isRoomBased && formData.rooms.some((r) => !r.name.trim())) problems.push("a name for every room");
      if (problems.length > 0) {
        setPublishError(`Please add: ${problems.join(", ")}.`);
        return;
      }
      setPublishError("");
      setPublishing(true);
      try {
        const res = await fetch("/api/properties", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          setPublishError(d.error || "Could not submit your listing. Please try again.");
          return;
        }
      } catch {
        setPublishError("Network problem. Your listing was not submitted. Please try again.");
        return;
      } finally {
        setPublishing(false);
      }


      if (draftUserId) clearDraft(draftUserId);
      setDraftRestored(false);
      setCurrentStep(4); // Success screen
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-brand flex flex-col justify-between animate-in fade-in duration-300">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line px-4 sm:px-8 py-3.5 flex items-center justify-between shadow-xs">
        <Link href="/" className="hover:opacity-90">
          <PayanaLogo className="h-8 sm:h-9" />
        </Link>

        {currentStep <= totalSteps && (
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold text-muted">
              Step {currentStep} of {totalSteps}:{" "}
              {currentStep === 1
                ? "The Space"
                : currentStep === 2
                ? "Photos & Perks"
                : "Pricing & Rules"}
            </span>
            <div className="hidden sm:flex gap-1.5">
              {[1, 2, 3].map((step) => (
                <div
                  key={step}
                  className={`w-7 h-1.5 rounded-full transition-all ${
                    step <= currentStep ? "bg-brand" : "bg-line"
                  }`}
                />
              ))}
            </div>
          </div>
        )}

        <Link
          href="/host/dashboard"
          className="btn btn-secondary btn-sm"
        >
          Exit to Dashboard
        </Link>
      </header>

      {/* Main Content Area */}
      <main className="max-w-4xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-12 flex-1">
        {draftRestored && currentStep <= totalSteps && (
          <div className="mb-6 p-3.5 rounded-xl border border-line bg-sand flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-brand">We restored your unfinished listing. Continue where you left off.</span>
            <button type="button" onClick={discardDraft} className="btn btn-secondary btn-sm">
              Start over
            </button>
          </div>
        )}
        {/* =========================================================================
            STEP 1: THE SPACE (RENTAL MODEL, CATEGORY, LOCATION, CAPACITY/ROOMS)
           ========================================================================= */}
        {currentStep === 1 && (
          <div className="space-y-8 animate-in fade-in duration-200">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-accent-ink">
                {t("host.step1Badge")}
              </span>
              <h1 className="text-2xl sm:text-4xl font-serif font-bold text-brand mt-1.5 leading-tight">
                {t("host.step1Title")}
              </h1>
              <p className="text-sm text-muted mt-1">
                {t("host.step1Desc")}
              </p>
            </div>

            {/* 1A: RENTAL TYPE (Entire Place vs Individual Rooms) */}
            <div className="p-6 bg-white rounded-3xl border-2 border-brand shadow-xs space-y-4">
              <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                How do you host guests?
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, rentalType: "entire" })}
                  className={`p-5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                    formData.rentalType === "entire"
                      ? "border-brand bg-sand ring-2 ring-brand/10 shadow-xs"
                      : "border-line bg-white hover:border-line-strong"
                  }`}
                >
                  <div className="text-2xl mb-2">🏡</div>
                  <div className="font-bold text-sm text-brand">Entire Place</div>
                  <p className="text-xs text-subtle mt-1">
                    Guests book the entire villa, private cottage, or plantation bungalow as one unit.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, rentalType: "rooms" })}
                  className={`p-5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                    formData.rentalType === "rooms"
                      ? "border-brand bg-sand ring-2 ring-brand/10 shadow-xs"
                      : "border-line bg-white hover:border-line-strong"
                  }`}
                >
                  <div className="text-2xl mb-2">🚪</div>
                  <div className="font-bold text-sm text-brand">Individual Private Rooms</div>
                  <p className="text-xs text-subtle mt-1">
                    Homestay, heritage haveli, or lodge where travelers book individual rooms separately.
                  </p>
                </button>
              </div>
            </div>

            {/* 1B: CATEGORY */}
            <div className="space-y-3">
              <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                Property Category
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {categories.map((cat) => (
                  <button
                    key={cat.title}
                    type="button"
                    onClick={() => setFormData({ ...formData, category: cat.title })}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${
                      formData.category === cat.title
                        ? "border-brand bg-sand ring-1 ring-brand"
                        : "border-line bg-white hover:bg-sand"
                    }`}
                  >
                    <StayTypeIcon type={cat.icon} className="w-6 h-6 shrink-0 text-brand" />
                    <div>
                      <div className="font-bold text-xs sm:text-sm text-brand">{cat.title}</div>
                      <div className="text-2xs text-subtle mt-0.5 leading-snug line-clamp-2">
                        {cat.desc}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* 1C: LOCATION WITH 1-CLICK PRESETS */}
            <div className="bg-white p-6 sm:p-7 rounded-3xl border border-line shadow-xs space-y-4">
              <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                Location &amp; Destination
              </label>

              {/* Quick Destination Chips */}
              <div className="space-y-1.5">
                <span className="text-2xs font-semibold text-subtle">Quick select popular hubs:</span>
                <div className="flex flex-wrap gap-1.5">
                  {POPULAR_DESTINATIONS.map((dest) => (
                    <button
                      key={dest.city}
                      type="button"
                      onClick={() =>
                        setFormData({
                          ...formData,
                          city: dest.city,
                          state: dest.state,
                        })
                      }
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                        formData.city === dest.city
                          ? "bg-brand text-white"
                          : "bg-sand text-muted hover:bg-line"
                      }`}
                    >
                      {dest.city}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block text-xs font-bold text-brand mb-1">City / Region *</label>
                  <input
                    type="text"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    placeholder="e.g. Madikeri, Coorg"
                    className="w-full px-4 py-2.5 rounded-xl border border-line-strong text-sm text-brand focus:outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-brand mb-1">State *</label>
                  <input
                    type="text"
                    value={formData.state}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    placeholder="e.g. Karnataka"
                    className="w-full px-4 py-2.5 rounded-xl border border-line-strong text-sm text-brand focus:outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-brand mb-1">
                    Street Address or Estate Landmark *
                  </label>
                  <GoogleAddressAutocomplete
                    value={formData.streetAddress}
                    onChange={(val) => setFormData({ ...formData, streetAddress: val })}
                    onPlaceSelected={(place) =>
                      setFormData((prev) => ({
                        ...prev,
                        streetAddress: place.streetAddress || prev.streetAddress,
                        city: place.city || prev.city,
                        state: place.state || prev.state,
                        pincode: place.pincode || prev.pincode,
                      }))
                    }
                    placeholder="e.g. Near Abbey Falls Road, Post Box 12, Madikeri"
                    className="w-full px-4 py-2.5 rounded-xl border border-line-strong text-sm text-brand focus:outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-brand mb-1">
                    6-Digit Pincode *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={formData.pincode}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        pincode: e.target.value.replace(/\D/g, "").slice(0, 6),
                      })
                    }
                    placeholder="e.g. 571201"
                    className="w-full px-4 py-2.5 rounded-xl border border-line-strong text-sm text-brand focus:outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-brand mb-1">
                    6-Digit Pincode *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={formData.pincode}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        pincode: e.target.value.replace(/\D/g, "").slice(0, 6),
                      })
                    }
                    placeholder="e.g. 571201"
                    className="w-full px-4 py-2.5 rounded-xl border border-line-strong text-sm text-brand focus:outline-none focus:border-brand"
                  />
                </div>
              </div>
            </div>

            {/* 1D: CAPACITY / ROOM SETUP */}
            {formData.rentalType === "entire" ? (
              <div className="bg-white p-6 sm:p-7 rounded-3xl border border-line shadow-xs space-y-4">
                <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                  Entire Property Capacity
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {[
                    { label: "Max Guests", key: "maxGuests", min: 1 },
                    { label: "Bedrooms", key: "bedrooms", min: 1 },
                    { label: "Beds", key: "beds", min: 1 },
                    { label: "Bathrooms", key: "bathrooms", min: 1 },
                  ].map((item) => (
                    <div key={item.key} className="p-3 bg-sand rounded-2xl border border-line text-center">
                      <div className="text-xs text-subtle font-medium">{item.label}</div>
                      <div className="flex items-center justify-center gap-3 mt-2">
                        <button
                          type="button"
                          onClick={() =>
                            setFormData({
                              ...formData,
                              [item.key]: Math.max(item.min, (formData as any)[item.key] - 1),
                            })
                          }
                          className="w-7 h-7 rounded-full bg-white border border-line-strong text-sm font-bold flex items-center justify-center hover:bg-sand cursor-pointer"
                        >
                          −
                        </button>
                        <span className="font-bold text-base text-brand">{(formData as any)[item.key]}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setFormData({
                              ...formData,
                              [item.key]: (formData as any)[item.key] + 1,
                            })
                          }
                          className="w-7 h-7 rounded-full bg-white border border-line-strong text-sm font-bold flex items-center justify-center hover:bg-sand cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              /* INDIVIDUAL ROOM INVENTORY BUILDER */
              <div className="bg-white p-6 sm:p-7 rounded-3xl border border-line shadow-xs space-y-5">
                <div className="flex items-center justify-between pb-2 border-b border-sand">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                      Your Property&apos;s Room Inventory
                    </label>
                    <p className="text-xs text-subtle mt-0.5">
                      Add each room type you offer. Guests can book rooms individually with their own rates.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addRoom}
                    className="btn btn-primary btn-sm flex items-center gap-1.5"
                  >
                    <span>+ Add Room</span>
                  </button>
                </div>

                <div className="space-y-4">
                  {formData.rooms.map((room, idx) => (
                    <div
                      key={room.id}
                      className="p-5 rounded-2xl bg-sand border border-line-strong space-y-4 relative group"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-accent-ink">
                          Room {idx + 1}
                        </span>
                        {formData.rooms.length > 1 && (
                          <button
                            type="button"
                            onClick={() => deleteRoom(room.id)}
                            className="text-xs text-danger hover:underline cursor-pointer"
                          >
                            Remove Room
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-2">
                          <label className="block text-2xs font-bold text-brand mb-1">Room Name</label>
                          <input
                            type="text"
                            value={room.name}
                            onChange={(e) => updateRoom(room.id, { name: e.target.value })}
                            placeholder="e.g. Deluxe Verandah Suite"
                            className="w-full px-3 py-2 bg-white rounded-xl border border-line-strong text-xs font-medium text-brand focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-2xs font-bold text-brand mb-1">Nightly Rate</label>
                          <div className="flex items-center gap-1 bg-white px-3 py-2 rounded-xl border border-line-strong">
                            <span className="text-xs font-bold text-brand">₹</span>
                            <input
                              type="number"
                              value={room.pricePerNight}
                              onChange={(e) =>
                                updateRoom(room.id, { pricePerNight: Number(e.target.value) || 0 })
                              }
                              className="w-full text-xs font-bold text-brand focus:outline-none"
                            />
                            <span className="text-2xs text-subtle">/nt</span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-2xs font-bold text-brand mb-1">Bed Type</label>
                          <select
                            value={room.bedType}
                            onChange={(e) => updateRoom(room.id, { bedType: e.target.value })}
                            className="w-full px-3 py-2 bg-white rounded-xl border border-line-strong text-xs font-medium text-brand focus:outline-none"
                          >
                            <option value="1 King Bed">1 King Bed</option>
                            <option value="1 Queen Bed">1 Queen Bed</option>
                            <option value="2 Twin Beds">2 Twin Beds</option>
                            <option value="Family Suite (King + Single)">Family Suite</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-2xs font-bold text-brand mb-1">Max Guests</label>
                          <select
                            value={room.maxGuests}
                            onChange={(e) => updateRoom(room.id, { maxGuests: Number(e.target.value) })}
                            className="w-full px-3 py-2 bg-white rounded-xl border border-line-strong text-xs font-medium text-brand focus:outline-none"
                          >
                            <option value={1}>1 Guest</option>
                            <option value={2}>2 Guests</option>
                            <option value={3}>3 Guests</option>
                            <option value={4}>4 Guests</option>
                          </select>
                        </div>

                        <div className="flex items-center gap-2 pt-5">
                          <input
                            type="checkbox"
                            id={`bath-${room.id}`}
                            checked={room.ensuiteBath}
                            onChange={(e) => updateRoom(room.id, { ensuiteBath: e.target.checked })}
                            className="w-4 h-4 accent-brand cursor-pointer"
                          />
                          <label htmlFor={`bath-${room.id}`} className="text-xs font-semibold text-brand cursor-pointer">
                            Ensuite Bathroom
                          </label>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* =========================================================================
            STEP 2: THE LOOK & PERKS (PHOTOS, AMENITIES & 10S WI-FI TEST)
           ========================================================================= */}
        {currentStep === 2 && (
          <div className="space-y-8 animate-in fade-in duration-200">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-accent-ink">
                {t("host.step2Badge")}
              </span>
              <h1 className="text-2xl sm:text-4xl font-serif font-bold text-brand mt-1.5 leading-tight">
                {t("host.step2Title")}
              </h1>
              <p className="text-sm text-muted mt-1">
                {t("host.step2Desc")}
              </p>
            </div>

            {/* 2A: CLOUDFLARE R2 PHOTO SHOWCASE & UPLOADER */}
            <div className="bg-white p-6 sm:p-7 rounded-3xl border border-line shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                    Property Photos ({formData.photos.length} Uploaded)
                  </label>
                  <p className="text-xs text-subtle">
                    Click any thumbnail to set as main cover photo, or upload fresh photos from your camera.
                  </p>
                </div>
                <span className="text-2xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200 w-fit">
                  ✨ Fast Photo Upload
                </span>
              </div>

              {/* Cover Photo Preview */}
              {formData.coverPhoto && (
                <div className="relative rounded-2xl overflow-hidden aspect-video sm:aspect-[21/9] border border-line bg-sand">
                  <img loading="lazy" decoding="async" src={formData.coverPhoto} alt="Cover preview" className="w-full h-full object-cover" />
                  <div className="absolute top-3 left-3 px-3 py-1 bg-black/70 backdrop-blur-md rounded-full text-white text-xs font-bold flex items-center gap-1.5">
                    <span className="text-amber-400">★</span>
                    <span>Main Cover Photo (Shown on payana.in search results)</span>
                  </div>
                </div>
              )}

              {/* Drag-and-Drop / Browse Dropzone */}
              <div className="relative border-2 border-dashed border-brand/40 hover:border-brand bg-sand hover:bg-sand rounded-2xl p-6 text-center transition-all cursor-pointer group">
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  disabled={isUploadingPhotos}
                  onChange={handlePhotoUpload}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                />
                <div className="space-y-2 pointer-events-none">
                  <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto text-xl group-hover:scale-110 transition-transform">
                    📷
                  </div>
                  <div className="text-xs font-bold text-brand">
                    {isUploadingPhotos ? "Processing Photos..." : "Upload Property Photos (Drag & Drop or Browse)"}
                  </div>
                  <p className="text-2xs text-subtle max-w-sm mx-auto">
                    Select photos from your camera or gallery. Photos are automatically optimized before saving to your Payana listing.
                  </p>
                </div>

                {/* Upload Progress Bar */}
                {isUploadingPhotos && (
                  <div className="mt-4 pt-3 border-t border-line text-xs font-semibold text-emerald-800 flex items-center justify-center gap-2">
                    <div className="w-4 h-4 border-2 border-emerald-700 border-t-transparent rounded-full animate-spin" />
                    <span>{uploadProgressText}</span>
                  </div>
                )}
              </div>

              {uploadError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
                  ⚠️ {uploadError}
                </div>
              )}

              {/* Gallery Thumbnails with Set Cover & Delete Actions */}
              <div className="space-y-2 pt-2">
                <div className="text-2xs font-bold text-muted uppercase tracking-wider">
                  Photo Gallery ({formData.photos.length}):
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {formData.photos.map((photo, idx) => (
                    <div
                      key={idx}
                      className={`relative rounded-xl overflow-hidden aspect-square border-2 transition-all group ${
                        formData.coverPhoto === photo
                          ? "border-brand ring-2 ring-brand/30"
                          : "border-line hover:border-subtle"
                      }`}
                    >
                      <img loading="lazy" decoding="async" src={photo} alt={`Photo ${idx + 1}`} className="w-full h-full object-cover" />
                      
                      {/* Set Cover Overlay */}
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, coverPhoto: photo })}
                        className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-2xs font-bold cursor-pointer"
                      >
                        {formData.coverPhoto === photo ? "★ Current Cover" : "Set as Cover"}
                      </button>

                      {/* Active Cover Badge */}
                      {formData.coverPhoto === photo && (
                        <span className="absolute bottom-2 left-2 bg-brand text-white text-2xs font-bold px-2 py-0.5 rounded-md shadow-xs pointer-events-none">
                          ★ Cover
                        </span>
                      )}

                      {/* Delete Button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemovePhoto(photo);
                        }}
                        title="Remove photo"
                        className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 hover:bg-rose-600 text-white text-xs font-bold flex items-center justify-center transition-colors shadow-xs cursor-pointer z-10"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 2B: AMENITIES GRID */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                  Comforts &amp; Inclusions
                </label>
                <span className="text-xs text-subtle">Select all that apply</span>
              </div>

              {/* Custom Amenity Adder */}
              <div className="p-3 bg-white rounded-2xl border border-line-strong flex gap-2">
                <input
                  type="text"
                  placeholder="Add custom amenity (e.g. Bonfire pit, Organic orchard, Telescope...)"
                  value={newAmenityInput}
                  onChange={(e) => setNewAmenityInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCustomAmenity();
                    }
                  }}
                  className="flex-1 px-3 py-1.5 text-xs text-brand focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddCustomAmenity}
                  className="btn btn-primary btn-sm"
                >
                  + Add
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {Array.from(new Set([...availableAmenities, ...formData.amenities])).map((amenity) => {
                  const isSelected = formData.amenities.includes(amenity);
                  return (
                    <button
                      key={amenity}
                      type="button"
                      onClick={() => toggleAmenity(amenity)}
                      className={`p-3.5 rounded-xl border text-left flex items-center gap-3 transition-all cursor-pointer ${
                        isSelected
                          ? "border-brand bg-sand ring-1 ring-brand"
                          : "border-line bg-white hover:bg-sand"
                      }`}
                    >
                      <div
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                          isSelected ? "bg-brand border-brand text-white" : "border-line-strong bg-white"
                        }`}
                      >
                        {isSelected && <CheckIcon className="w-3 h-3" />}
                      </div>
                      <span className="text-xs font-semibold text-brand">{amenity}</span>
                    </button>
                  );
                })}
              </div>
            </div>

          </div>
        )}

        {/* =========================================================================
            STEP 3: PRICING, FAIR RULES & AUTO-COPY (READY TO PUBLISH)
           ========================================================================= */}
        {currentStep === 3 && (
          <div className="space-y-8 animate-in fade-in duration-200">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-accent-ink">
                {t("host.step3Badge")}
              </span>
              <h1 className="text-2xl sm:text-4xl font-serif font-bold text-brand mt-1.5 leading-tight">
                {t("host.step3Title")}
              </h1>
              <p className="text-sm text-muted mt-1">
                {t("host.step3Desc")}
              </p>
            </div>

            {/* 3A: DYNAMIC SMART PRICING & OTA COMPARISON */}
            <div className="bg-white p-6 sm:p-8 rounded-3xl border border-line shadow-xs space-y-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                    Base Nightly Rate {formData.rentalType === "rooms" ? "(Per Room Average)" : "(Entire Property)"}
                  </label>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-xs text-subtle">
                      Suggested for {formData.city}:{" "}
                      <strong className="text-brand">₹{recommendedNightlyPrice.toLocaleString("en-IN")}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, nightlyPrice: recommendedNightlyPrice })}
                      className="text-2xs font-bold text-[#0369a1] bg-[#e0f2fe] px-2 py-0.5 rounded-md hover:bg-[#bae6fd] cursor-pointer"
                    >
                      Apply Suggested
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-brand">₹</span>
                  <input
                    type="number"
                    min={500}
                    step={100}
                    value={formData.nightlyPrice}
                    onChange={(e) => setFormData({ ...formData, nightlyPrice: Number(e.target.value) || 0 })}
                    className="w-36 px-4 py-2.5 rounded-xl border-2 border-brand text-xl font-bold text-brand focus:outline-none"
                  />
                  <span className="text-sm font-semibold text-muted">/ night</span>
                </div>
              </div>

              {/* Side-by-Side Earnings Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="p-5 rounded-2xl bg-brand text-white space-y-3 shadow-md">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-full bg-accent-soft text-brand text-2xs font-black uppercase tracking-wider">
                      Payana (4% Flat Fee)
                    </span>
                    <span className="text-xs text-white/70">Your Platform</span>
                  </div>
                  <div className="text-2xl sm:text-3xl font-serif font-bold text-white">
                    ₹{singleNightPayanaEarnings.toLocaleString("en-IN")}
                    <span className="text-xs font-sans font-normal text-white/70"> / night in your bank</span>
                  </div>
                  <p className="text-2xs text-[#4ade80] font-medium">
                    ✓ You take home 96% of every booking (No hidden split charges)
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-sand border border-line text-ink space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-full bg-line text-muted text-2xs font-bold uppercase tracking-wider">
                      Standard OTAs (18% Blended Fee)
                    </span>
                    <span className="text-xs text-subtle">Other Platforms</span>
                  </div>
                  <div className="text-2xl font-serif font-bold text-subtle">
                    ₹{singleNightStandardOtaEarnings.toLocaleString("en-IN")}
                    <span className="text-xs font-sans font-normal text-subtle"> / night</span>
                  </div>
                  <p className="text-2xs text-accent-ink font-medium">
                    ⚠ Typical OTA platforms take ~18% in host &amp; guest fees. You lose ₹{singleNightExtra.toLocaleString("en-IN")}/night.
                  </p>
                </div>
              </div>
            </div>

            {/* 3B: AUTO-GENERATED TITLE & DESCRIPTION (Kills Writer's Block) */}
            <div className="bg-white p-6 sm:p-7 rounded-3xl border border-line shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-brand">
                    Listing Title &amp; Description
                  </label>
                  <p className="text-xs text-subtle">
                    Auto-generated from your inputs. Tap customize if you want to tweak wording.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCustomTitle(!isCustomTitle)}
                  className="text-xs font-bold text-brand underline cursor-pointer"
                >
                  {isCustomTitle ? "Use Auto-Draft" : "✏️ Custom Edit"}
                </button>
              </div>

              {isCustomTitle ? (
                <div className="space-y-3 pt-2">
                  <input
                    type="text"
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    placeholder={autoGeneratedTitle}
                    className="w-full px-4 py-2.5 rounded-xl border border-line-strong text-sm font-bold text-brand focus:outline-none"
                  />
                  <textarea
                    rows={3}
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    placeholder={autoGeneratedDescription}
                    className="w-full px-4 py-2.5 rounded-xl border border-line-strong text-xs text-brand focus:outline-none"
                  />
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-sand border border-line space-y-2">
                  <div className="text-sm font-bold text-brand">{activeTitle}</div>
                  <p className="text-xs text-muted leading-relaxed">{activeDescription}</p>
                </div>
              )}
            </div>

            {/* 3C: CANCELLATION PRESETS & ZERO-CHORE GUARANTEE */}
            <div className="bg-white p-6 sm:p-7 rounded-3xl border border-line shadow-xs space-y-5">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-brand mb-2">
                  Cancellation Policy
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { title: "Flexible", desc: "100% refund up to 48 hrs before" },
                    { title: "Moderate", desc: "100% refund up to 5 days before" },
                    { title: "Strict", desc: "50% refund up to 7 days before" },
                  ].map((tier) => (
                    <button
                      key={tier.title}
                      type="button"
                      onClick={() =>
                        setFormData({
                          ...formData,
                          cancellationPolicy: `${tier.title} (${tier.desc})`,
                        })
                      }
                      className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                        formData.cancellationPolicy.startsWith(tier.title)
                          ? "border-brand bg-sand ring-1 ring-brand"
                          : "border-line bg-white hover:bg-sand"
                      }`}
                    >
                      <div className="font-bold text-xs text-brand">{tier.title}</div>
                      <div className="text-2xs text-subtle mt-0.5">{tier.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Other booking sites (Payana has no channel manager yet) */}
              <fieldset className="p-4 sm:p-5 rounded-2xl bg-white border border-line space-y-3">
                <legend className="px-1 font-bold text-sm text-brand">
                  Is this property listed on other booking sites?
                </legend>
                <p className="text-xs text-subtle">
                  For example Airbnb, Booking.com, MakeMyTrip, Agoda or Goibibo. Payana does not sync calendars with other sites yet.
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { value: false, label: "No, only on Payana" },
                    { value: true, label: "Yes, also on other sites" },
                  ].map((opt) => (
                    <button
                      key={String(opt.value)}
                      type="button"
                      aria-pressed={formData.listedElsewhere === opt.value}
                      onClick={() => setFormData({ ...formData, listedElsewhere: opt.value })}
                      className={`btn btn-md ${formData.listedElsewhere === opt.value ? "btn-primary" : "btn-secondary"}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {formData.listedElsewhere === true && (
                  <div className="space-y-2">
                    <label htmlFor="otherListingUrls" className="text-xs font-bold text-brand block">
                      Links to the listing on those sites (one per line, optional)
                    </label>
                    <textarea
                      id="otherListingUrls"
                      rows={3}
                      maxLength={2600}
                      value={formData.otherListingUrls}
                      onChange={(e) => setFormData({ ...formData, otherListingUrls: e.target.value })}
                      placeholder="https://www.airbnb.co.in/rooms/..."
                      className="w-full px-3 py-2 rounded-xl border border-line bg-white text-sm"
                    />
                    <p className="text-xs p-3 rounded-xl bg-accent-wash border border-accent-soft text-accent-ink">
                      Important: when you get a booking on another site, or a phone or walk-in booking, block those dates in
                      your Payana calendar straight away. Otherwise a Payana guest can book the same dates.
                    </p>
                  </div>
                )}
              </fieldset>

              {/* Zero-Chore Standard Platform Guarantee */}
              <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-sand via-white to-success-wash border-2 border-brand space-y-2">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    id="zeroChoreAgreement"
                    checked={formData.zeroChoreAgreed}
                    onChange={(e) => setFormData({ ...formData, zeroChoreAgreed: e.target.checked })}
                    className="w-5 h-5 accent-brand mt-0.5 cursor-pointer shrink-0 rounded"
                  />
                  <label htmlFor="zeroChoreAgreement" className="cursor-pointer space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-brand">✨ Payana Zero-Chore Standard</span>
                      <span className="text-2xs font-bold bg-success-wash text-success border border-[#a7f3d0] px-2 py-0.5 rounded-full">
                        Platform Policy
                      </span>
                    </div>
                    <p className="text-xs text-brand-hover leading-relaxed">
                      &ldquo;I agree to Payana&apos;s Zero-Chore Standard: My cleaning staff will handle linen, sanitization, and dishes. Guests are only expected to lock up and drop trash in the bin.&rdquo;
                    </p>
                  </label>
                </div>
              </div>

              {/* Just-In-Time Payout Notice */}
              <div className="p-3.5 bg-[#fefce8] border border-[#fef08a] rounded-xl text-xs text-[#713f12] flex items-center gap-2.5">
                <span className="text-base">🔒</span>
                <div>
                  <strong>Publish Immediately:</strong> You do not need to enter bank details now. You can link your Bank IFSC or UPI ID anytime before your first guest check-in from your Host Dashboard.
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            STEP 4: PUBLISH SUCCESS SCREEN
           ========================================================================= */}
        {currentStep === 4 && (
          <div className="max-w-2xl mx-auto py-8 text-center space-y-6 animate-in zoom-in-95 duration-200">
            <div className="w-20 h-20 mx-auto rounded-full bg-success-wash text-success flex items-center justify-center shadow-md">
              <CheckIcon className="w-10 h-10" />
            </div>

            <div className="space-y-2">
              <span className="px-3 py-1 rounded-full bg-brand text-accent-soft text-xs font-bold uppercase tracking-wider">
                Submitted for review
              </span>
              <h1 className="text-3xl sm:text-4xl font-serif font-bold text-brand">
                Congratulations, {formData.hostName || "Host"}!
              </h1>
              <p className="text-sm sm:text-base text-muted max-w-lg mx-auto">
                <strong>{activeTitle}</strong> goes live after our team checks it. We will email you.
              </p>
            </div>

            {/* Summary Card */}
            <div className="p-6 bg-white rounded-3xl border border-line shadow-xs text-left max-w-md mx-auto space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-accent-ink">{formData.category}</span>
                <span className="text-success font-bold">
                  {formData.rentalType === "rooms"
                    ? `${formData.rooms.length} Rooms Configured`
                    : `${formData.bedrooms} Bedrooms · Entire Place`}
                </span>
              </div>
              <div className="font-serif font-bold text-base text-brand">{activeTitle}</div>
              <div className="text-xs text-subtle">
                {formData.city}, {formData.state} · Base rate: ₹{formData.nightlyPrice.toLocaleString("en-IN")}/night
              </div>
              {formData.wifiSpeed?.isVerified && (
                <div className="text-xs font-bold text-success flex items-center gap-1 pt-1">
                  <span>⚡</span> {formData.wifiSpeed.downloadMbps} Mbps Verified Wi-Fi
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-4">
              <Link
                href="/host/dashboard"
                className="btn btn-primary btn-lg w-full sm:w-auto"
              >
                Open Host Dashboard →
              </Link>
              <Link
                href="/stays"
                className="btn btn-secondary btn-lg w-full sm:w-auto"
              >
                View Marketplace
              </Link>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Sticky Action Bar (For Steps 1 to 3) */}
      {currentStep <= totalSteps && (
        <footer className="sticky bottom-0 z-40 bg-white/95 backdrop-blur-md border-t border-line px-4 sm:px-8 py-4 shadow-md">
          <div className="max-w-4xl mx-auto flex items-center justify-between">
            <button
              type="button"
              onClick={handleBack}
              disabled={currentStep === 1}
              className={`text-xs font-bold px-5 py-2.5 rounded-full border transition-all cursor-pointer ${
                currentStep === 1
                  ? "border-transparent text-line-strong cursor-not-allowed"
                  : "border-line-strong text-brand hover:bg-sand"
              }`}
            >
              ← Back
            </button>

            {publishError && <p className="text-xs text-danger font-semibold mr-3">{publishError}</p>}
            <button
              type="button"
              onClick={handleNext}
              disabled={publishing}
              className="btn btn-primary btn-md flex items-center gap-2"
            >
              <span>{currentStep === totalSteps ? (publishing ? "Submitting…" : "Submit for review") : "Continue to Step " + (currentStep + 1)}</span>
              <span>→</span>
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
