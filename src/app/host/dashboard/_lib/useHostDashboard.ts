"use client";

import React, { useState, useEffect, useMemo } from "react";
import { KycDocRule, DEFAULT_KYC_DOC_RULES } from "@/lib/settings/types";
import { validateKycDocNumber } from "@/lib/kyc/docNumbers";
import type { BookingRequest, BlockedDateEntry, CustomDateRate, DateStatus } from "./types";
import type { ConversationSummary } from "@/lib/chat/service";

/** Paid bookings that are not cancelled (bookings.status values). */
const LIVE_STATUSES = ["Confirmed", "Checked-in", "Completed", "Escrow Frozen / Dispute Raised"];

/** Booking dates come as DATE (YYYY-MM-DD) or ISO strings; show them as calendar dates in India. */
function formatStayDate(value: unknown): string {
  const key = toDateKey(value);
  if (!key) return "";
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function toDateKey(value: unknown): string {
  if (!value) return "";
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return "";
  // The India calendar date of that instant.
  return dt.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** All host dashboard state, data loading and actions. Shared with the tab components via context. */
export function useHostDashboard() {
  const [activeTab, setActiveTab] = useState<"bookings" | "messages" | "calendar" | "ledger" | "properties" | "kyc">("bookings");
  const [hostName, setHostName] = useState("");
  const [bookings, setBookings] = useState<BookingRequest[]>([]);
  const [bookingFilter, setBookingFilter] = useState<"all" | "confirmed" | "checked_in" | "completed">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [properties, setProperties] = useState<any[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>("1");

  // Host Profile & KYC State
  const [hostProfile, setHostProfile] = useState<any>(null);
  const [isUploadingKyc, setIsUploadingKyc] = useState(false);
  const [kycUploadProgress, setKycUploadProgress] = useState("");
  const [kycUploadError, setKycUploadError] = useState("");
  const [selectedKycDocType, setSelectedKycDocType] = useState("aadhaar");
  const [docNumberInput, setDocNumberInput] = useState("");
  const [kycDocRules, setKycDocRules] = useState<KycDocRule[]>(DEFAULT_KYC_DOC_RULES);
  const [panInput, setPanInput] = useState("");
  const [isSavingPan, setIsSavingPan] = useState(false);

  // Calendar State
  // Calendar opens on the current month.
  const [currentYear, setCurrentYear] = useState(() => new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState(() => new Date().getMonth());
  const [blockedDates, setBlockedDates] = useState<BlockedDateEntry[]>([]);
  const [customRates, setCustomRates] = useState<Record<string, CustomDateRate>>({});
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);
  const [dateModalTab, setDateModalTab] = useState<"pricing" | "blocking">("pricing");
  const [customPriceInput, setCustomPriceInput] = useState<string>("");
  const [customRateNote, setCustomRateNote] = useState<string>("");
  const [applyToRange, setApplyToRange] = useState<boolean>(false);
  const [applyRangeEnd, setApplyRangeEnd] = useState<string>("");
  const [blockingReason, setBlockingReason] = useState("Personal / Family Stay");

  // Guest messages: the host's conversations (from /api/chat), refreshed every minute.
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationsState, setConversationsState] = useState<"loading" | "ready" | "error">("loading");
  const chatUnread = conversations.reduce((n, c) => n + c.unread, 0);
  useEffect(() => {
    let stopped = false;
    const loadChats = () =>
      fetch("/api/chat", { credentials: "include", cache: "no-store" })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error("load"))))
        .then((data) => {
          if (stopped) return;
          setConversations(Array.isArray(data?.conversations) ? data.conversations : []);
          setConversationsState("ready");
        })
        .catch(() => {
          if (!stopped) setConversationsState((s) => (s === "loading" ? "error" : s));
        });
    loadChats();
    const timer = setInterval(loadChats, 60000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  // Modals & Inspection State
  const [inspectingGuest, setInspectingGuest] = useState<BookingRequest | null>(null);
  const [notificationToast, setNotificationToast] = useState<string | null>(null);

  // Bank Info State
  const [bankDetails, setBankDetails] = useState({
    // Empty until the host profile loads: never show sample bank details to a real host.
    // Empty strings (not placeholder text) so the edit form never saves "Not added yet".
    beneficiary: "",
    bankName: "",
    branch: "",
    accountNumber: "",
    ifsc: "",
    pan: "",
  });
  const [showEditBankModal, setShowEditBankModal] = useState(false);
  const [isUpdatingBank, setIsUpdatingBank] = useState(false);

  // Load persistence and database data
  useEffect(() => {
    if (typeof window !== "undefined") {
      // Fetch host profile from database
      fetch("/api/host/profile")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.kycDocRules && Array.isArray(data.kycDocRules) && data.kycDocRules.length > 0) {
            setKycDocRules(data.kycDocRules);
            const enabledRules = data.kycDocRules.filter((r: KycDocRule) => r.enabled);
            if (enabledRules.length > 0) {
              setSelectedKycDocType(enabledRules[0].id);
            }
          }
          if (data?.profile) {
            setHostProfile(data.profile);
            if (data.profile.accountHolderName) setHostName(data.profile.accountHolderName);
            setBankDetails((prev) => ({
              ...prev,
              beneficiary: data.profile.accountHolderName || prev.beneficiary,
              bankName: data.profile.bankName || prev.bankName,
              accountNumber: data.profile.bankAccountMasked || prev.accountNumber,
              ifsc: data.profile.ifsc || prev.ifsc,
              pan: data.profile.panMasked || prev.pan,
            }));
          }
        })
        .catch(() => {});

      // Fetch authenticated host user and their live properties from PostgreSQL
      fetch("/api/auth/me")
        .then((res) => (res.ok ? res.json() : null))
        .then((authData) => {
          if (authData?.user) {
            if (authData.user.full_name) setHostName(authData.user.full_name);
            fetch(`/api/properties?hostId=${authData.user.id}`)
              .then((res) => (res.ok ? res.json() : null))
              .then((propData) => {
                if (propData?.properties && Array.isArray(propData.properties) && propData.properties.length > 0) {
                  const dbProps = propData.properties.map((p: any) => ({
                    id: p.id,
                    title: p.title,
                    category: p.category || "",
                    city: p.city,
                    state: p.state || "Karnataka",
                    coverPhoto: p.cover_photo || (Array.isArray(p.photos) ? p.photos[0] : null) || (Array.isArray(p.images) ? p.images[0] : null) || "",
                    nightlyPrice: Number(p.nightly_price) || 0,
                    status: p.status || "PENDING_REVIEW",
                    bedrooms: p.bedrooms ?? null,
                    rentalType: p.rental_type || "entire",
                    wifiSpeed: p.wifi_speed_mbps ? { downloadMbps: p.wifi_speed_mbps } : null, // host-reported
                  }));
                  setProperties(dbProps);
                  setSelectedPropertyId(String(dbProps[0].id));
                }
              })
              .catch(() => {});
          }
        })
        .catch(() => {});

      // Old versions kept host data in the browser; never show it, and clear it.
      for (const key of [
        "payana_host_user",
        "payana_host_properties",
        "payana_host_blocked_dates",
        "payana_host_custom_rates",
      ]) {
        localStorage.removeItem(key);
      }

      // Fetch live reservations from PostgreSQL
      fetch("/api/bookings")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.bookings && Array.isArray(data.bookings)) {
            const dbBookings: BookingRequest[] = data.bookings
              // Unpaid holds are not bookings yet.
              .filter((b: any) => b.status !== "Pending Payment")
              .map((b: any) => ({
              id: b.booking_ref || b.id,
              guestName: b.guest_name,
              guestAvatar: b.guest_avatar || "",
              propertyTitle: b.property_title || b.stay_name,
              stayId: b.property_id || b.stay_id,
              checkIn: formatStayDate(b.check_in),
              checkOut: formatStayDate(b.check_out),
              rawCheckIn: toDateKey(b.check_in),
              rawCheckOut: toDateKey(b.check_out),
              nights: b.nights,
              guests: b.guests,
              totalAmount: parseFloat(b.total_paid) || 0,
              hostFee: parseFloat(b.host_fee) || 0,
              hostFeeGst: parseFloat(b.host_fee_gst) || 0,
              hostNetPayout: parseFloat(b.net_host_payout) || 0,
              status: b.status,
              specialRequests: b.special_requests || "",
              guestPhone: b.guest_phone || null,
              guestEmail: b.guest_email || null,
              bookedAt: b.created_at ? formatStayDate(b.created_at) : undefined,
              escrowStatus: b.escrow_status,
              disputeReason: b.dispute_reason,
              // Real payout eligibility: 24h after the recorded check-in (server rule).
              escrowSettlesAt: b.checked_in_at
                ? new Date(new Date(b.checked_in_at).getTime() + 24 * 3600 * 1000).toISOString()
                : undefined,
              noShowReportedAt: b.no_show_reported_at || undefined,
            }));
            setBookings(dbBookings);
          } else if (process.env.NODE_ENV === "production") {
            setBookings([]);
          }
        })
        .catch(() => {
          if (process.env.NODE_ENV === "production") {
            setBookings([]);
          }
        });
    }
  }, []);

  // Sync calendar blocked dates and price overrides from PostgreSQL for active property
  useEffect(() => {
    if (!selectedPropertyId) return;
    setBlockedDates([]);
    setCustomRates({});
    fetch(`/api/properties/${selectedPropertyId}/blocks`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        if (Array.isArray(data.blocks)) {
          const apiBlocked: BlockedDateEntry[] = data.blocks.map((b: any) => ({
            date: typeof b.allocation_date === "string" ? b.allocation_date.split("T")[0] : b.allocation_date,
            reason: b.notes || "Host maintenance block",
          }));
          if (Array.isArray(data.overrides)) {
            data.overrides.forEach((ov: any) => {
              if (ov.is_blocked && !apiBlocked.some((x) => x.date === ov.date)) {
                apiBlocked.push({ date: ov.date, reason: "Host calendar block" });
              }
            });
          }
          setBlockedDates(apiBlocked);
        }
        if (Array.isArray(data.overrides)) {
          const apiCustomRates: Record<string, CustomDateRate> = {};
          data.overrides.forEach((ov: any) => {
            if (ov.price_override_paise && ov.price_override_paise > 0) {
              apiCustomRates[ov.date] = {
                price: ov.price_override_paise / 100,
                note: "Custom Host Rate",
              };
            }
          });
          setCustomRates(apiCustomRates);
        }
      })
      .catch(() => {});
  }, [selectedPropertyId]);

  // Sends a calendar change to the server; on failure, undoes the on-screen change and says so.
  const saveCalendarChange = (init: RequestInit, undo: () => void) => {
    if (!selectedPropertyId) {
      undo();
      showToast("Choose a property first.");
      return;
    }
    fetch(`/api/properties/${selectedPropertyId}/blocks`, {
      ...init,
      headers: { "Content-Type": "application/json" },
    })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
      })
      .catch(() => {
        undo();
        showToast("Could not save that calendar change. Please try again.");
      });
  };

  const selectedProperty = properties.find((p) => String(p.id) === selectedPropertyId);
  const basePrice = Number(selectedProperty?.nightlyPrice) || 0;
  const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
  const roundTo100 = (n: number) => Math.max(100, Math.round(n / 100) * 100);

  const showToast = (message: string) => {
    setNotificationToast(message);
    setTimeout(() => {
      setNotificationToast(null);
    }, 4500);
  };

  // KYC Upload & Management Handlers
  const handleUploadKycFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    if (file.size > 15 * 1024 * 1024) {
      setKycUploadError("File exceeds the maximum limit of 15MB.");
      showToast("⚠️ File exceeds 15MB size limit.");
      return;
    }

    const activeRule =
      kycDocRules.find((r) => r.label === selectedKycDocType || r.id === selectedKycDocType) ||
      kycDocRules.find((r) => r.enabled) ||
      kycDocRules[0];

    // Document number must match the format of the selected document type.
    // The server checks again; this just gives the host instant feedback.
    let checkedDocNumber = "";
    if (activeRule?.requiresDocNumber) {
      const checked = validateKycDocNumber(activeRule.id, docNumberInput);
      if (!checked.ok) {
        setKycUploadError(checked.error);
        showToast(`⚠️ ${checked.error}`);
        if (e.target) e.target.value = "";
        return;
      }
      checkedDocNumber = checked.value;
    }

    setIsUploadingKyc(true);
    setKycUploadError("");
    setKycUploadProgress(`Uploading ${file.name} to private compliance vault...`);

    try {
      const formData = new FormData();
      formData.append("folder", "kyc");
      formData.append("file", file);

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok || !data.files || data.files.length === 0) {
        throw new Error(data.error || "Failed to upload document.");
      }

      const uploadedUrl = data.files[0].url;
      const trimmedNum = checkedDocNumber;
      const masked = trimmedNum
        ? trimmedNum.length > 4
          ? "•".repeat(trimmedNum.length - 4) + trimmedNum.slice(-4)
          : trimmedNum
        : undefined;

      const newDocItem = {
        url: uploadedUrl,
        name: file.name,
        type: activeRule?.label || selectedKycDocType,
        docTypeId: activeRule?.id,
        category: activeRule?.category,
        docNumber: trimmedNum || undefined,
        docNumberMasked: masked,
        uploadedAt: new Date().toISOString(),
        size: file.size,
      };

      const existingDocs = Array.isArray(hostProfile?.kycDocuments) ? hostProfile.kycDocuments : [];
      const updatedDocs = [...existingDocs, newDocItem];

      // Save to host profile via PATCH /api/host/profile
      const patchRes = await fetch("/api/host/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kycDocuments: updatedDocs }),
      });

      const patchData = await patchRes.json();
      if (!patchRes.ok) {
        throw new Error(patchData.error || "Failed to save KYC document to profile.");
      }

      setHostProfile((prev: any) => ({
        ...prev,
        kycDocuments: updatedDocs,
        adminApproved: false,
      }));

      setDocNumberInput("");
      showToast(`✓ ${file.name} uploaded successfully and submitted for compliance review.`);
    } catch (err: any) {
      console.error("KYC upload error:", err);
      setKycUploadError(err.message || "Failed to upload document. Please try again.");
      showToast(`⚠️ ${err.message || "Upload failed."}`);
    } finally {
      setIsUploadingKyc(false);
      setKycUploadProgress("");
      if (e.target) e.target.value = "";
    }
  };

  const handleRemoveKycDoc = async (indexToRemove: number) => {
    if (!confirm("Are you sure you want to remove this verification document?")) return;
    try {
      const existingDocs = Array.isArray(hostProfile?.kycDocuments) ? hostProfile.kycDocuments : [];
      const updatedDocs = existingDocs.filter((_: any, idx: number) => idx !== indexToRemove);

      const patchRes = await fetch("/api/host/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kycDocuments: updatedDocs }),
      });

      if (!patchRes.ok) {
        const d = await patchRes.json().catch(() => ({}));
        throw new Error(d.error || "Failed to remove document.");
      }

      setHostProfile((prev: any) => ({
        ...prev,
        kycDocuments: updatedDocs,
      }));
      showToast("✓ Verification document removed.");
    } catch (err: any) {
      showToast(`⚠️ ${err.message || "Failed to remove document."}`);
    }
  };

  const handleSavePan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!panInput.trim()) return;
    setIsSavingPan(true);
    try {
      const cleanPan = panInput.trim().toUpperCase();
      const res = await fetch("/api/host/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pan: cleanPan }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update PAN.");
      }
      setHostProfile((prev: any) => ({
        ...prev,
        panMasked: `••••••${cleanPan.slice(-4)}`,
        panLast4: cleanPan.slice(-4),
      }));
      setBankDetails((prev) => ({
        ...prev,
        pan: `••••••${cleanPan.slice(-4)}`,
      }));
      setPanInput("");
      showToast("✓ PAN successfully encrypted and linked to your host profile.");
    } catch (err: any) {
      showToast(`⚠️ ${err.message || "Failed to update PAN."}`);
    } finally {
      setIsSavingPan(false);
    }
  };

  // Host cancels a confirmed booking: the guest gets a full refund (server route).
  const handleCancelBooking = async (id: string) => {
    if (
      !confirm(
        `Cancel booking ${id}? The guest will get a full refund, the dates will be freed, and Payana will review the cancellation.`
      )
    ) {
      return;
    }

    try {
      const res = await fetch(`/api/host/bookings/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Cancelled by host from dashboard" }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || "Could not cancel the booking.");
      }

      setBookings((prev) =>
        prev.map((b) => (b.id === id ? { ...b, status: "Cancelled" } : b))
      );
      showToast(`Booking ${id} was cancelled. The guest will get a full refund.`);
    } catch (err: any) {
      showToast(err.message || `Could not cancel booking ${id}.`);
    }
  };

  // Records the guest's arrival on the server. The payout becomes eligible 24h later unless
  // the guest raises a problem; the booking completes automatically after check-out.
  const handleCheckInGuest = async (id: string) => {
    if (!confirm(`Confirm that the guest for booking ${id} has arrived and checked in?`)) return;
    try {
      const res = await fetch(`/api/host/bookings/${id}/check-in`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "check_in" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not record check-in.");
      setBookings((prev) =>
        prev.map((b) =>
          b.id === id ? { ...b, status: "Checked-in", escrowSettlesAt: data.payoutEligibleAt } : b
        )
      );
      showToast(`Guest checked in. Your payout becomes eligible on ${new Date(data.payoutEligibleAt).toLocaleString("en-IN")}.`);
    } catch (err: any) {
      showToast(err.message || "Could not record check-in.");
    }
  };

  // A no-show is never cancelled automatically: Payana reviews it and settles any refund.
  const handleReportNoShow = async (id: string) => {
    if (!confirm(`Report that the guest for booking ${id} did not arrive? Payana will review it before anything is cancelled or refunded.`)) return;
    try {
      const res = await fetch(`/api/host/bookings/${id}/check-in`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "no_show" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not report the no-show.");
      setBookings((prev) =>
        prev.map((b) => (b.id === id ? { ...b, noShowReportedAt: data.reportedAt } : b))
      );
      showToast(`No-show reported for ${id}. Payana support will review it.`);
    } catch (err: any) {
      showToast(err.message || "Could not report the no-show.");
    }
  };

  // Filtered Bookings
  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      // Tab filter
      if (bookingFilter === "confirmed" && b.status !== "Confirmed") return false;
      if (bookingFilter === "checked_in" && b.status !== "Checked-in") return false;
      if (bookingFilter === "completed" && b.status !== "Completed") return false;
      // Search
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          b.guestName.toLowerCase().includes(q) ||
          b.id.toLowerCase().includes(q) ||
          b.propertyTitle.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [bookings, bookingFilter, searchQuery]);

  // Calendar Helpers
  const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
  const firstDayOfMonth = (year: number, month: number) => new Date(year, month, 1).getDay();

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const formatDateKey = (year: number, month: number, day: number) => {
    const m = String(month + 1).padStart(2, "0");
    const d = String(day).padStart(2, "0");
    return `${year}-${m}-${d}`;
  };


  // Check date status in calendar
  const getDateStatus = (dateKey: string): DateStatus => {
    // 1. Is it blocked by host?
    const blocked = blockedDates.find((b) => b.date === dateKey);
    if (blocked) return { type: "blocked", entry: blocked };

    // 2. Is it booked by guest?
    for (const b of bookings) {
      // Only paid, not-cancelled bookings occupy dates.
      if (!LIVE_STATUSES.includes(b.status)) continue;
      if (b.rawCheckIn && b.rawCheckOut) {
        if (dateKey >= b.rawCheckIn && dateKey < b.rawCheckOut) {
          return { type: "booked", booking: b };
        }
      }
    }

    return { type: "available" };
  };

  const handleOpenDateModal = (dateKey: string) => {
    setSelectedCalendarDate(dateKey);
    const existingRate = customRates[dateKey];
    if (existingRate) {
      setCustomPriceInput(String(existingRate.price));
      setCustomRateNote(existingRate.note || "");
      setDateModalTab("pricing");
    } else {
      setCustomPriceInput(basePrice ? String(basePrice) : "");
      setCustomRateNote("");
      setDateModalTab(blockedDates.some((b) => b.date === dateKey) ? "blocking" : "pricing");
    }
    setApplyToRange(false);
    setApplyRangeEnd(dateKey);
  };

  const handleSaveCustomPrice = (dateKey: string) => {
    const numPrice = parseInt(customPriceInput.replace(/\D/g, ""), 10);
    if (!numPrice || numPrice < 500) {
      showToast("Please enter a valid nightly rate of at least ₹500");
      return;
    }

    const targetDates: string[] = [];
    const updated = { ...customRates };
    if (applyToRange && applyRangeEnd && applyRangeEnd >= dateKey) {
      const start = new Date(dateKey);
      const end = new Date(applyRangeEnd);
      for (let cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 1)) {
        const key = cur.toISOString().split("T")[0];
        updated[key] = { price: numPrice, note: customRateNote || "Custom Host Rate" };
        targetDates.push(key);
      }
      showToast(`⚡ Custom rate ₹${numPrice.toLocaleString("en-IN")}/night applied from ${dateKey} to ${applyRangeEnd}!`);
    } else {
      updated[dateKey] = { price: numPrice, note: customRateNote || "Custom Host Rate" };
      targetDates.push(dateKey);
      showToast(`⚡ Custom rate ₹${numPrice.toLocaleString("en-IN")}/night saved for ${dateKey}!`);
    }

    const previousRates = customRates;
    setCustomRates(updated);
    if (targetDates.length > 0) {
      saveCalendarChange(
        { method: "POST", body: JSON.stringify({ dates: targetDates, priceOverride: numPrice, isBlocked: false }) },
        () => setCustomRates(previousRates)
      );
    }

    setSelectedCalendarDate(null);
  };

  const handleResetCustomPrice = (dateKey: string) => {
    const updated = { ...customRates };
    delete updated[dateKey];
    const previousRates = customRates;
    setCustomRates(updated);
    showToast(`Date ${dateKey} is back to your standard nightly price.`);
    saveCalendarChange({ method: "DELETE", body: JSON.stringify({ date: dateKey }) }, () => setCustomRates(previousRates));

    setSelectedCalendarDate(null);
  };

  const handleToggleBlockDate = (dateKey: string) => {
    const existing = blockedDates.find((b) => b.date === dateKey);
    let updated: BlockedDateEntry[];
    if (existing) {
      updated = blockedDates.filter((b) => b.date !== dateKey);
      showToast(`Date ${dateKey} is open for bookings again.`);
      saveCalendarChange({ method: "DELETE", body: JSON.stringify({ date: dateKey }) }, () => setBlockedDates(blockedDates));
    } else {
      updated = [...blockedDates, { date: dateKey, reason: blockingReason }];
      showToast(`Date ${dateKey} blocked: "${blockingReason}"`);
      saveCalendarChange(
        { method: "POST", body: JSON.stringify({ dates: [dateKey], reason: blockingReason, isBlocked: true }) },
        () => setBlockedDates(blockedDates)
      );
    }
    setBlockedDates(updated);
    setSelectedCalendarDate(null);
  };

  // Financial Calculations
  // Totals use the server's per-booking figures (never rates computed in the browser).
  const activeBookings = bookings.filter((b) => LIVE_STATUSES.includes(b.status));
  const totalGrossEarnings = activeBookings.reduce((sum, b) => sum + b.totalAmount, 0);
  const totalHostNetPayout = activeBookings.reduce((sum, b) => sum + b.hostNetPayout, 0);
  const checkedInCount = bookings.filter((b) => b.status === "Checked-in").length;
  const upcomingCount = bookings.filter((b) => b.status === "Confirmed").length;



  return {
    activeTab,
    setActiveTab,
    conversations,
    conversationsState,
    chatUnread,
    hostName,
    setHostName,
    bookings,
    setBookings,
    bookingFilter,
    setBookingFilter,
    searchQuery,
    setSearchQuery,
    properties,
    setProperties,
    selectedPropertyId,
    setSelectedPropertyId,
    hostProfile,
    setHostProfile,
    isUploadingKyc,
    setIsUploadingKyc,
    kycUploadProgress,
    setKycUploadProgress,
    kycUploadError,
    setKycUploadError,
    selectedKycDocType,
    setSelectedKycDocType,
    docNumberInput,
    setDocNumberInput,
    kycDocRules,
    setKycDocRules,
    panInput,
    setPanInput,
    isSavingPan,
    setIsSavingPan,
    currentYear,
    setCurrentYear,
    currentMonth,
    setCurrentMonth,
    blockedDates,
    setBlockedDates,
    customRates,
    setCustomRates,
    selectedCalendarDate,
    setSelectedCalendarDate,
    dateModalTab,
    setDateModalTab,
    customPriceInput,
    setCustomPriceInput,
    customRateNote,
    setCustomRateNote,
    applyToRange,
    setApplyToRange,
    applyRangeEnd,
    setApplyRangeEnd,
    blockingReason,
    setBlockingReason,
    inspectingGuest,
    setInspectingGuest,
    notificationToast,
    setNotificationToast,
    bankDetails,
    setBankDetails,
    showEditBankModal,
    setShowEditBankModal,
    isUpdatingBank,
    setIsUpdatingBank,
    saveCalendarChange,
    selectedProperty,
    basePrice,
    inr,
    roundTo100,
    showToast,
    handleUploadKycFile,
    handleRemoveKycDoc,
    handleSavePan,
    handleCancelBooking,
    handleCheckInGuest,
    handleReportNoShow,
    filteredBookings,
    daysInMonth,
    firstDayOfMonth,
    monthNames,
    handlePrevMonth,
    handleNextMonth,
    formatDateKey,
    getDateStatus,
    handleOpenDateModal,
    handleSaveCustomPrice,
    handleResetCustomPrice,
    handleToggleBlockDate,
    activeBookings,
    totalGrossEarnings,
    totalHostNetPayout,
    checkedInCount,
    upcomingCount,
  };
}

export type HostDashboard = ReturnType<typeof useHostDashboard>;
