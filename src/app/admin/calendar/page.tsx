"use client";

import React, { useState, useMemo } from "react";
import Image from "next/image";
import {
  CalendarIcon,
  SlidersIcon,
  TrendingUpIcon,
  CheckCircle2Icon,
  AlertTriangleIcon,
  CloseIcon,
  BuildingIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SparklesIcon,
  ClockIcon,
} from "@/components/icons";

interface StayCalendarRow {
  id: string;
  title: string;
  destination: string;
  state: string;
  image: string;
  basePrice: number;
  category: string;
  overrides: Record<
    string,
    {
      price?: number;
      isBlocked?: boolean;
      blockedReason?: string;
      isBooked?: boolean;
      bookingRef?: string;
      surgePercent?: number;
      minStay?: number;
    }
  >;
}

// Generate date strings (YYYY-MM-DD) starting from reference date
function generateDates(startDate: Date, daysCount: number): { dateStr: string; dayName: string; dayNum: number; isWeekend: boolean }[] {
  const dates = [];
  for (let i = 0; i < daysCount; i++) {
    const d = new Date(startDate);
    d.setDate(d.getDate() + i);
    const dateStr = d.toISOString().split("T")[0];
    const dayName = d.toLocaleDateString("en-IN", { weekday: "short" });
    const dayNum = d.getDate();
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    dates.push({ dateStr, dayName, dayNum, isWeekend });
  }
  return dates;
}

interface QuickEditCell {
  stayId: string;
  stayTitle: string;
  stayImage: string;
  destination: string;
  basePrice: number;
  dateStr: string;
  formattedDate: string;
  price: number;
  surgePercent?: number;
  minStay: number;
  isBlocked: boolean;
  blockedReason: string;
}

export default function AdminMultiCalendarPage() {
  const [windowDays, setWindowDays] = useState<number>(14);
  const [startOffset, setStartOffset] = useState<number>(0);
  const [selectedDestination, setSelectedDestination] = useState<string>("all");
  const [selectedStayIds, setSelectedStayIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isBulkModalOpen, setIsBulkModalOpen] = useState<boolean>(false);
  const [quickEditCell, setQuickEditCell] = useState<QuickEditCell | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Bulk Edit Form State
  const [bulkAction, setBulkAction] = useState<"surge_percent" | "flat_add" | "block_dates" | "unblock_reset">("surge_percent");
  const [surgeValue, setSurgeValue] = useState<number>(25);
  const [flatAddValue, setFlatAddValue] = useState<number>(1500);
  const [blockReason, setBlockReason] = useState<string>("Property Annual Maintenance / Deep Clean");
  const [bulkStartDate, setBulkStartDate] = useState<string>("");
  const [bulkEndDate, setBulkEndDate] = useState<string>("");

  // Base reference date (today)
  const baseDate = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + startOffset);
    return d;
  }, [startOffset]);

  const calendarDays = useMemo(() => generateDates(baseDate, windowDays), [baseDate, windowDays]);

  // Calendar rows loaded from live database properties & blocks
  const [staysData, setStaysData] = useState<StayCalendarRow[]>([]);

  // Dynamic Live Database Fetch & Persistent Overrides
  React.useEffect(() => {
    fetch("/api/properties", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.properties && Array.isArray(data.properties)) {
          const mapped: StayCalendarRow[] = data.properties.map((p: any) => ({
            id: String(p.id),
            title: p.title,
            destination: p.city || p.destination || "India",
            state: p.state || "Karnataka",
            image: p.cover_photo || p.image || "",
            basePrice: Number(p.nightly_price || p.base_price || 4500),
            category: p.category || "Homestay",
            overrides: {},
          }));
          setStaysData(mapped);

          // Fetch database calendar overrides & maintenance blocks for each live property
          data.properties.forEach(async (p: any) => {
            try {
              const bRes = await fetch(`/api/properties/${p.id}/blocks`, { credentials: "include" });
              if (bRes.ok) {
                const bData = await bRes.json();
                const propertyOverrides: Record<string, any> = {};
                if (Array.isArray(bData.overrides)) {
                  bData.overrides.forEach((ov: any) => {
                    propertyOverrides[ov.date] = {
                      price: ov.price_override_paise ? Math.round(ov.price_override_paise / 100) : undefined,
                      isBlocked: ov.is_blocked,
                    };
                  });
                }
                if (Array.isArray(bData.blocks)) {
                  bData.blocks.forEach((bl: any) => {
                    const dStr = typeof bl.allocation_date === "string" ? bl.allocation_date.split("T")[0] : bl.allocation_date;
                    propertyOverrides[dStr] = {
                      ...propertyOverrides[dStr],
                      isBlocked: true,
                      blockedReason: bl.notes || "Maintenance Block",
                    };
                  });
                }
                if (Object.keys(propertyOverrides).length > 0) {
                  setStaysData((prev) =>
                    prev.map((s) => (s.id === String(p.id) ? { ...s, overrides: { ...s.overrides, ...propertyOverrides } } : s))
                  );
                }
              }
            } catch {}
          });
        }
      })
      .catch((e) => console.error("Error loading properties for calendar:", e));
  }, []);

  const destinations = useMemo(() => {
    const set = new Set(staysData.map((s) => s.destination));
    return ["all", ...Array.from(set)];
  }, [staysData]);

  const filteredStays = useMemo(() => {
    return staysData.filter((s) => {
      const matchDest = selectedDestination === "all" || s.destination === selectedDestination;
      const matchSearch =
        searchQuery.trim() === "" ||
        s.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.destination.toLowerCase().includes(searchQuery.toLowerCase());
      return matchDest && matchSearch;
    });
  }, [staysData, selectedDestination, searchQuery]);

  const toggleSelectAll = () => {
    if (selectedStayIds.length === filteredStays.length) {
      setSelectedStayIds([]);
    } else {
      setSelectedStayIds(filteredStays.map((s) => s.id));
    }
  };

  const toggleSelectStay = (id: string) => {
    setSelectedStayIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // Quick Festive Preset Handlers
  const applyPreset = (presetName: string, daysAheadStart: number, durationDays: number, surgePct: number) => {
    const dStart = new Date();
    dStart.setDate(dStart.getDate() + daysAheadStart);
    const dEnd = new Date(dStart);
    dEnd.setDate(dEnd.getDate() + durationDays);

    const startStr = dStart.toISOString().split("T")[0];
    const endStr = dEnd.toISOString().split("T")[0];

    setBulkStartDate(startStr);
    setBulkEndDate(endStr);
    setSurgeValue(surgePct);
    setBulkAction("surge_percent");
    setIsBulkModalOpen(true);
  };

  const handleApplyBulkAction = () => {
    if (!bulkStartDate || !bulkEndDate) {
      alert("Please select both start and end dates.");
      return;
    }

    const targetStayIds = selectedStayIds.length > 0 ? selectedStayIds : filteredStays.map((s) => s.id);
    const start = new Date(bulkStartDate);
    const end = new Date(bulkEndDate);

    if (end < start) {
      alert("End date cannot be earlier than start date.");
      return;
    }

    // Generate date range keys
    const dateKeys: string[] = [];
    const curr = new Date(start);
    while (curr <= end) {
      dateKeys.push(curr.toISOString().split("T")[0]);
      curr.setDate(curr.getDate() + 1);
    }

    const targets = staysData.filter((st) => targetStayIds.includes(st.id));
    setIsBulkModalOpen(false);
    void (async () => {
      let saved = 0;
      const failed: string[] = [];
      for (const stay of targets) {
        // Price changes skip dates that are blocked, so a surge never re-opens a blocked night.
        const datesForStay =
          bulkAction === "surge_percent" || bulkAction === "flat_add"
            ? dateKeys.filter((d) => !stay.overrides[d]?.isBlocked)
            : dateKeys;
        if (datesForStay.length === 0) continue;
        const priceOverride =
          bulkAction === "surge_percent"
            ? Math.round(stay.basePrice * (1 + surgeValue / 100))
            : bulkAction === "flat_add"
            ? stay.basePrice + flatAddValue
            : null;
        try {
          const res = await fetch(`/api/properties/${stay.id}/blocks`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              dates: datesForStay,
              isBlocked: bulkAction === "block_dates",
              priceOverride,
              reason: bulkAction === "block_dates" ? blockReason : "Admin rate change",
            }),
          });
          if (!res.ok) throw new Error(String(res.status));
          saved++;
          setStaysData((prev) =>
            prev.map((st) => {
              if (st.id !== stay.id) return st;
              const next = { ...st.overrides };
              for (const d of datesForStay) {
                if (bulkAction === "block_dates") next[d] = { isBlocked: true, blockedReason: blockReason };
                else if (bulkAction === "unblock_reset") delete next[d];
                else if (priceOverride !== null)
                  next[d] = { price: priceOverride, surgePercent: Math.round(((priceOverride - st.basePrice) / st.basePrice) * 100) };
              }
              return { ...st, overrides: next };
            })
          );
        } catch {
          failed.push(stay.title);
        }
      }
      setToastMessage(
        failed.length === 0
          ? `Saved ${dateKeys.length} dates for ${saved} ${saved === 1 ? "property" : "properties"}.`
          : `Saved ${saved}; could not save ${failed.length} (${failed.slice(0, 3).join(", ")}${failed.length > 3 ? "…" : ""}). Check your permissions and try again.`
      );
      setTimeout(() => setToastMessage(null), 5000);
    })();
  };

  // In-Place Quick Rate & Inventory Editor (Replaces raw browser prompt)
  const handleOpenQuickEdit = (
    stay: StayCalendarRow,
    col: { dateStr: string; dayName: string; dayNum: number },
    override?: any
  ) => {
    const isBlocked = !!override?.isBlocked;
    const effectivePrice = override?.price || stay.basePrice;
    const surge =
      override?.surgePercent !== undefined
        ? override.surgePercent
        : Math.round(((effectivePrice - stay.basePrice) / stay.basePrice) * 100);

    const d = new Date(col.dateStr);
    const formattedDate = `${col.dayName}, ${col.dayNum} ${d.toLocaleDateString("en-IN", {
      month: "short",
      year: "numeric",
    })}`;

    setQuickEditCell({
      stayId: stay.id,
      stayTitle: stay.title,
      stayImage: stay.image,
      destination: stay.destination,
      basePrice: stay.basePrice,
      dateStr: col.dateStr,
      formattedDate,
      price: effectivePrice,
      surgePercent: surge,
      minStay: override?.minStay || 1,
      isBlocked,
      blockedReason: override?.blockedReason || "Property Maintenance & Deep Clean",
    });
  };

  const handleSaveQuickEdit = async () => {
    if (!quickEditCell) return;
    const { stayId, dateStr, isBlocked, price, basePrice, blockedReason, stayTitle, formattedDate } = quickEditCell;
    try {
      const res = await fetch(`/api/properties/${stayId}/blocks`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dates: [dateStr],
          isBlocked,
          priceOverride: !isBlocked && price !== basePrice ? price : null,
          reason: blockedReason || "Property Maintenance",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save.");
    } catch (e: any) {
      setToastMessage(`Not saved: ${e?.message || "network error"}`);
      setTimeout(() => setToastMessage(null), 5000);
      return;
    }

    setStaysData((prev) =>
      prev.map((s) => {
        if (s.id !== stayId) return s;
        const nextOv = { ...s.overrides };
        if (isBlocked) {
          nextOv[dateStr] = { isBlocked: true, blockedReason: blockedReason || "Property Maintenance" };
        } else if (price === basePrice) {
          delete nextOv[dateStr];
        } else {
          nextOv[dateStr] = { price, surgePercent: Math.round(((price - basePrice) / basePrice) * 100) };
        }
        return { ...s, overrides: nextOv };
      })
    );
    setToastMessage(
      isBlocked
        ? `Blocked ${dateStr} for ${stayTitle}.`
        : `Rate set to ₹${price.toLocaleString("en-IN")} on ${formattedDate}.`
    );
    setQuickEditCell(null);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleResetQuickEdit = async () => {
    if (!quickEditCell) return;
    const { stayId, dateStr, stayTitle, formattedDate } = quickEditCell;

    // Clear the override and any manual block for that date.
    let ok = false;
    try {
      const res = await fetch(`/api/properties/${stayId}/blocks`, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: dateStr }),
      });
      ok = res.ok;
    } catch {
      ok = false;
    }

    if (ok) {
      setStaysData((prev) =>
        prev.map((s) => {
          if (s.id !== stayId) return s;
          const nextOv = { ...s.overrides };
          delete nextOv[dateStr];
          return { ...s, overrides: nextOv };
        })
      );
    }
    setToastMessage(
      ok
        ? `Reset ${stayTitle} to the standard rate on ${formattedDate}.`
        : `Could not reset ${formattedDate}. Please try again.`
    );
    setQuickEditCell(null);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Compute live statistics for summary pills
  const stats = useMemo(() => {
    let totalSurgedDays = 0;
    let totalBlockedDays = 0;
    let totalBookedDays = 0;

    staysData.forEach((s) => {
      Object.values(s.overrides).forEach((ov) => {
        if (ov.isBlocked) totalBlockedDays++;
        else if (ov.isBooked) totalBookedDays++;
        else if (ov.surgePercent && ov.surgePercent > 0) totalSurgedDays++;
      });
    });

    return { totalSurgedDays, totalBlockedDays, totalBookedDays };
  }, [staysData]);

  return (
    <div className="space-y-6">
      {/* TOAST ALERT */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 flex items-center gap-2.5 bg-brand border border-accent-soft text-white px-5 py-3.5 rounded-2xl shadow-2xl animate-in fade-in slide-in-from-top-4">
          <CheckCircle2Icon className="w-5 h-5 text-accent-soft" />
          <span className="text-sm font-semibold">{toastMessage}</span>
        </div>
      )}

      {/* HEADER SECTION */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold tracking-widest text-accent-soft uppercase mb-1">
            <SlidersIcon className="w-4 h-4" />
            All Properties Calendar
          </div>
          <h1 className="text-2xl lg:text-3xl font-serif font-bold text-brand">
            Calendar & Rates
          </h1>
          <p className="text-xs lg:text-sm text-gray-600 mt-1">
            Easily set holiday pricing, block dates for maintenance, or change minimum stay rules across your stays.
          </p>
        </div>

        {/* TOP QUICK ACTION BUTTONS */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={() => {
              if (selectedStayIds.length === 0) {
                setSelectedStayIds(filteredStays.map((s) => s.id));
              }
              const todayStr = new Date().toISOString().split("T")[0];
              const nextWeek = new Date();
              nextWeek.setDate(nextWeek.getDate() + 7);
              setBulkStartDate(todayStr);
              setBulkEndDate(nextWeek.toISOString().split("T")[0]);
              setIsBulkModalOpen(true);
            }}
            className="flex items-center gap-2 bg-brand hover:bg-brand-hover text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-sm transition-all"
          >
            <SlidersIcon className="w-3.5 h-3.5 text-accent-soft" />
            Change Rates or Block Dates ({selectedStayIds.length > 0 ? `${selectedStayIds.length} Selected` : "All"})
          </button>
        </div>
      </div>

      {/* METRIC PILLS & FESTIVE PRESETS */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Metric 1: Properties */}
        <div className="bg-white border border-line p-4 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs sm:text-sm font-bold text-gray-500 uppercase tracking-wider">Total Stays</span>
            <div className="text-3xl font-bold font-serif text-brand mt-0.5">{staysData.length} Stays</div>
            <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1 mt-1">
              <CheckCircle2Icon className="w-3.5 h-3.5" /> Live on Website
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-800 flex items-center justify-center">
            <BuildingIcon className="w-5 h-5" />
          </div>
        </div>

        {/* Metric 2: Surged Dates */}
        <div className="bg-white border border-line p-4 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs sm:text-sm font-bold text-gray-500 uppercase tracking-wider">Dates with Holiday Rates</span>
            <div className="text-3xl font-bold font-serif text-brand mt-0.5">{stats.totalSurgedDays} Dates</div>
            <span className="text-xs text-amber-700 font-semibold flex items-center gap-1 mt-1">
              <TrendingUpIcon className="w-3.5 h-3.5 text-accent-soft" /> Average Increase: +25%
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-accent flex items-center justify-center">
            <TrendingUpIcon className="w-5 h-5" />
          </div>
        </div>

        {/* Metric 3: Blocked Maintenance */}
        <div className="bg-white border border-line p-4 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs sm:text-sm font-bold text-gray-500 uppercase tracking-wider">Blocked for Maintenance</span>
            <div className="text-3xl font-bold font-serif text-brand mt-0.5">{stats.totalBlockedDays} Nights</div>
            <span className="text-xs text-gray-600 font-medium flex items-center gap-1 mt-1">
              <ClockIcon className="w-3.5 h-3.5" /> Protected against double bookings
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-gray-100 text-gray-700 flex items-center justify-center">
            <AlertTriangleIcon className="w-5 h-5" />
          </div>
        </div>

        {/* Metric 4: Booked Nights */}
        <div className="bg-white border border-line p-4 rounded-2xl shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs sm:text-sm font-bold text-gray-500 uppercase tracking-wider">Confirmed Bookings</span>
            <div className="text-3xl font-bold font-serif text-brand mt-0.5">{stats.totalBookedDays} Booked</div>
            <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1 mt-1">
              <SparklesIcon className="w-3.5 h-3.5 text-emerald-600" /> Payment held safely
            </span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-800 flex items-center justify-center">
            <CalendarIcon className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* QUICK SURGE PRESET BAR */}
      <div className="bg-brand text-white p-4 rounded-2xl shadow-md border border-brand-hover flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <SparklesIcon className="w-4 h-4 text-accent-soft" />
          <span className="text-xs font-bold uppercase tracking-wider text-accent-soft">
            Quick Holiday Pricing:
          </span>
        </div>
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <button
            onClick={() => applyPreset("Diwali", 3, 7, 30)}
            className="px-3 py-1.5 bg-brand-hover hover:bg-[#1C5B4D] border border-accent-soft/30 rounded-lg text-white font-medium transition-colors"
          >
            🪔 Diwali (+30%)
          </button>
          <button
            onClick={() => applyPreset("New Year", 45, 10, 45)}
            className="px-3 py-1.5 bg-brand-hover hover:bg-[#1C5B4D] border border-accent-soft/30 rounded-lg text-white font-medium transition-colors"
          >
            🎆 New Year (+45%)
          </button>
          <button
            onClick={() => applyPreset("Republic Day", 75, 4, 20)}
            className="px-3 py-1.5 bg-brand-hover hover:bg-[#1C5B4D] border border-accent-soft/30 rounded-lg text-white font-medium transition-colors"
          >
            🇮🇳 Long Weekend (+20%)
          </button>
          <button
            onClick={() => {
              setBulkAction("unblock_reset");
              const todayStr = new Date().toISOString().split("T")[0];
              const nextMonth = new Date();
              nextMonth.setDate(nextMonth.getDate() + 30);
              setBulkStartDate(todayStr);
              setBulkEndDate(nextMonth.toISOString().split("T")[0]);
              setIsBulkModalOpen(true);
            }}
            className="px-3 py-1.5 bg-brand hover:bg-brand-hover border border-gray-600 rounded-lg text-gray-300 font-medium transition-colors"
          >
            ↺ Reset Range to Standard Rates
          </button>
        </div>
      </div>

      {/* FILTER & DATE CONTROLS BAR */}
      <div className="bg-white border border-line p-4 rounded-2xl shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Search & Location Filter */}
        <div className="flex items-center gap-3 flex-1">
          <input
            type="text"
            placeholder="Search homestay title or region..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="text-xs bg-sand border border-gray-200 px-3 py-2 rounded-xl w-full max-w-xs focus:outline-hidden focus:border-accent-soft"
          />
          <select
            value={selectedDestination}
            onChange={(e) => setSelectedDestination(e.target.value)}
            className="text-xs bg-sand border border-gray-200 px-3 py-2 rounded-xl focus:outline-hidden focus:border-accent-soft"
          >
            {destinations.map((d) => (
              <option key={d} value={d}>
                {d === "all" ? "All Destinations" : d}
              </option>
            ))}
          </select>
        </div>

        {/* Viewport Range Controls (14 days, 30 days + Next/Prev) */}
        <div className="flex items-center gap-2 self-end md:self-auto">
          <div className="flex items-center bg-sand border border-gray-200 p-1 rounded-xl">
            <button
              onClick={() => setWindowDays(14)}
              className={`text-xs px-3 py-1 rounded-lg font-semibold transition-colors ${
                windowDays === 14 ? "bg-brand text-white" : "text-gray-600 hover:text-black"
              }`}
            >
              14 Days
            </button>
            <button
              onClick={() => setWindowDays(30)}
              className={`text-xs px-3 py-1 rounded-lg font-semibold transition-colors ${
                windowDays === 30 ? "bg-brand text-white" : "text-gray-600 hover:text-black"
              }`}
            >
              30 Days
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setStartOffset((prev) => prev - 7)}
              title="Previous 7 days"
              className="p-2 border border-gray-200 hover:bg-gray-100 rounded-xl text-gray-700 transition-colors"
            >
              <ChevronLeftIcon className="w-4 h-4" />
            </button>
            <button
              onClick={() => setStartOffset(0)}
              title="Jump to Today"
              className="text-xs font-semibold px-2.5 py-1.5 border border-gray-200 hover:bg-gray-100 rounded-xl text-gray-700 transition-colors"
            >
              Today
            </button>
            <button
              onClick={() => setStartOffset((prev) => prev + 7)}
              title="Next 7 days"
              className="p-2 border border-gray-200 hover:bg-gray-100 rounded-xl text-gray-700 transition-colors"
            >
              <ChevronRightIcon className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* MULTI-CALENDAR MATRIX TABLE */}
      <div className="bg-white border border-line rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-brand text-white border-b border-brand-hover">
                {/* Fixed Left Header */}
                <th className="sticky left-0 z-20 bg-brand px-4 py-3.5 min-w-[260px] border-r border-brand-hover">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selectedStayIds.length === filteredStays.length && filteredStays.length > 0}
                        onChange={toggleSelectAll}
                        className="rounded border-gray-300 accent-accent-soft cursor-pointer"
                      />
                      <span className="text-xs font-bold uppercase tracking-wider text-white">
                        Property & Base Rate
                      </span>
                    </div>
                    <span className="text-[10px] text-gray-400 font-mono">
                      {filteredStays.length} stays
                    </span>
                  </div>
                </th>

                {/* Day Columns */}
                {calendarDays.map((col) => (
                  <th
                    key={col.dateStr}
                    className={`px-2.5 py-2.5 text-center min-w-[70px] border-r border-brand-hover/60 ${
                      col.isWeekend ? "bg-brand-hover" : "bg-brand"
                    }`}
                  >
                    <div className="text-[10px] uppercase font-bold text-gray-300">
                      {col.dayName}
                    </div>
                    <div
                      className={`text-sm font-bold font-mono mt-0.5 ${
                        col.isWeekend ? "text-accent-soft" : "text-white"
                      }`}
                    >
                      {col.dayNum}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-sm">
              {filteredStays.map((stay) => {
                const isSelected = selectedStayIds.includes(stay.id);

                return (
                  <tr
                    key={stay.id}
                    className={`hover:bg-gray-50/80 transition-colors ${
                      isSelected ? "bg-amber-50/30" : ""
                    }`}
                  >
                    {/* Fixed Left Property Cell */}
                    <td className="sticky left-0 z-10 bg-white border-r border-gray-200 px-4 py-3.5 shadow-xs min-w-[260px]">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectStay(stay.id)}
                          className="rounded border-gray-300 accent-accent-soft cursor-pointer shrink-0"
                        />
                        <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 border border-gray-200">
                          {stay.image ? (
                            <Image src={stay.image} alt={stay.title} fill className="object-cover" />
                          ) : (
                            <div className="w-full h-full bg-sand" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-brand truncate text-sm" title={stay.title}>
                            {stay.title}
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-0.5">
                            <span>{stay.destination}</span>
                            <span>•</span>
                            <span className="font-semibold text-emerald-800">
                              ₹{stay.basePrice.toLocaleString("en-IN")}/nt base
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Day Matrix Cells */}
                    {calendarDays.map((col) => {
                      const override = stay.overrides[col.dateStr];
                      const isBlocked = override?.isBlocked;
                      const isBooked = override?.isBooked;
                      const isSurged = override?.surgePercent && override.surgePercent > 0;
                      const effectivePrice = override?.price || stay.basePrice;

                      return (
                        <td
                          key={col.dateStr}
                          className={`p-1.5 text-center border-r border-gray-100 ${
                            col.isWeekend ? "bg-amber-50/15" : ""
                          }`}
                        >
                          {isBlocked ? (
                            <div
                              title={`Maintenance Block: ${override?.blockedReason || "Unavailable"}`}
                              className="w-full py-1.5 px-1 bg-gray-100 border border-gray-300 rounded-lg text-xs font-bold text-gray-700 flex flex-col items-center justify-center cursor-pointer hover:bg-gray-200 transition-colors shadow-2xs"
                              onClick={() => handleOpenQuickEdit(stay, col, override)}
                            >
                              <span>BLOCKED</span>
                              <span className="text-[10px] text-gray-500 font-normal">Edit status</span>
                            </div>
                          ) : isBooked ? (
                            <div
                              title={`Confirmed Booking ${override?.bookingRef}`}
                              className="w-full py-1.5 px-1 bg-emerald-50 border border-emerald-300 rounded-lg text-xs font-bold text-emerald-800 flex flex-col items-center justify-center shadow-2xs"
                            >
                              <span>BOOKED</span>
                              <span className="text-[10px] font-mono text-emerald-600 truncate max-w-[60px]">
                                {override?.bookingRef}
                              </span>
                            </div>
                          ) : isSurged ? (
                            <div
                              title={`Surge Active (+${override?.surgePercent}%): ₹${effectivePrice} - Click to adjust`}
                              className="w-full py-1.5 px-1 bg-amber-50 border border-accent-soft/70 rounded-lg text-xs font-bold text-[#8C5D1E] flex flex-col items-center justify-center cursor-pointer hover:border-accent-soft hover:bg-amber-100/70 shadow-2xs transition-all"
                              onClick={() => handleOpenQuickEdit(stay, col, override)}
                            >
                              <span className="font-mono">₹{effectivePrice.toLocaleString("en-IN")}</span>
                              <span className="text-[10px] text-amber-800 font-extrabold">
                                +{override?.surgePercent}%
                              </span>
                            </div>
                          ) : (
                            <div
                              title={`Standard Base Rate: ₹${stay.basePrice} - Click to override`}
                              className="w-full py-2 px-1 bg-white hover:bg-gray-100 border border-transparent hover:border-gray-300 rounded-lg text-xs font-semibold text-gray-800 cursor-pointer transition-all shadow-2xs"
                              onClick={() => handleOpenQuickEdit(stay, col, override)}
                            >
                              ₹{stay.basePrice.toLocaleString("en-IN")}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* BULK PRICING & DATE BLOCK OVERRIDE MODAL */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-gray-200 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="bg-brand text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-brand-hover text-accent-soft flex items-center justify-center">
                  <SlidersIcon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif font-bold text-lg text-white">
                    Bulk Pricing & Inventory Override
                  </h3>
                  <p className="text-xs text-gray-300">
                    Applying to{" "}
                    {selectedStayIds.length > 0
                      ? `${selectedStayIds.length} Selected Properties`
                      : `All ${filteredStays.length} Properties`}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsBulkModalOpen(false)}
                className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-brand-hover transition-colors"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-5 text-xs text-gray-700">
              {/* Date Range Picker */}
              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
                  Date Range
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-[11px] text-gray-500 block mb-1">From Date</span>
                    <input
                      type="date"
                      value={bulkStartDate}
                      onChange={(e) => setBulkStartDate(e.target.value)}
                      className="w-full border border-gray-300 rounded-xl px-3 py-2 text-xs focus:outline-hidden focus:border-accent-soft"
                    />
                  </div>
                  <div>
                    <span className="text-[11px] text-gray-500 block mb-1">To Date</span>
                    <input
                      type="date"
                      value={bulkEndDate}
                      onChange={(e) => setBulkEndDate(e.target.value)}
                      className="w-full border border-gray-300 rounded-xl px-3 py-2 text-xs focus:outline-hidden focus:border-accent-soft"
                    />
                  </div>
                </div>
              </div>

              {/* Action Type */}
              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
                  Action Type
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkAction("surge_percent")}
                    className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-all ${
                      bulkAction === "surge_percent"
                        ? "bg-emerald-50 border-brand ring-1 ring-brand"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <span className="font-bold text-brand">Percentage Surge (%)</span>
                    <span className="text-[10px] text-gray-500">Add e.g. +25% on base</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkAction("flat_add")}
                    className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-all ${
                      bulkAction === "flat_add"
                        ? "bg-emerald-50 border-brand ring-1 ring-brand"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <span className="font-bold text-brand">Flat Surge (+₹)</span>
                    <span className="text-[10px] text-gray-500">Add flat ₹1,500/night</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkAction("block_dates")}
                    className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-all ${
                      bulkAction === "block_dates"
                        ? "bg-amber-50 border-amber-600 ring-1 ring-amber-600"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <span className="font-bold text-amber-900">Block Maintenance</span>
                    <span className="text-[10px] text-gray-500">Prevent any bookings</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkAction("unblock_reset")}
                    className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-all ${
                      bulkAction === "unblock_reset"
                        ? "bg-gray-100 border-gray-600 ring-1 ring-gray-600"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <span className="font-bold text-gray-800">Clear & Reset</span>
                    <span className="text-[10px] text-gray-500">Restore original base rate</span>
                  </button>
                </div>
              </div>

              {/* Dynamic Inputs based on Action */}
              {bulkAction === "surge_percent" && (
                <div className="space-y-3 bg-sand p-3.5 rounded-2xl border border-gray-200">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-gray-700">Surge Percentage:</label>
                    <span className="font-bold text-emerald-800 text-sm">+{surgeValue}%</span>
                  </div>
                  <input
                    type="range"
                    min="5"
                    max="100"
                    step="5"
                    value={surgeValue}
                    onChange={(e) => setSurgeValue(Number(e.target.value))}
                    className="w-full accent-brand"
                  />
                  <div className="flex justify-between text-[10px] text-gray-400">
                    <span>+5% (Weekend)</span>
                    <span>+25% (Festive)</span>
                    <span>+50% (New Year)</span>
                    <span>+100% (Super Peak)</span>
                  </div>
                </div>
              )}

              {bulkAction === "flat_add" && (
                <div className="space-y-2 bg-sand p-3.5 rounded-2xl border border-gray-200">
                  <label className="font-bold text-gray-700">Flat Amount to Add (₹):</label>
                  <input
                    type="number"
                    value={flatAddValue}
                    onChange={(e) => setFlatAddValue(Number(e.target.value))}
                    className="w-full border border-gray-300 rounded-xl px-3 py-2 text-xs focus:outline-hidden focus:border-accent-soft"
                    placeholder="e.g. 1500"
                  />
                </div>
              )}

              {bulkAction === "block_dates" && (
                <div className="space-y-2 bg-amber-50/50 p-3.5 rounded-2xl border border-amber-200">
                  <label className="font-bold text-amber-900">Maintenance Reason (Logged to Audit):</label>
                  <input
                    type="text"
                    value={blockReason}
                    onChange={(e) => setBlockReason(e.target.value)}
                    className="w-full border border-amber-300 rounded-xl px-3 py-2 text-xs focus:outline-hidden focus:border-amber-500"
                    placeholder="e.g. Roof repair, Deep cleaning, Host personal hold"
                  />
                </div>
              )}

            </div>

            {/* Modal Footer */}
            <div className="bg-gray-50 border-t border-gray-200 p-4 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsBulkModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-gray-600 hover:text-gray-900 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyBulkAction}
                className="px-5 py-2 text-xs font-bold bg-brand hover:bg-brand-hover text-white rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <CheckIcon className="w-3.5 h-3.5 text-accent-soft" />
                Apply Overrides Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* BESPOKE LUXURY QUICK RATE & INVENTORY INSPECTOR (REPLACES WINDOW.PROMPT) */}
      {/* ========================================================================= */}
      {quickEditCell && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-gray-200 overflow-hidden flex flex-col animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="bg-brand text-white p-5 flex items-center justify-between border-b border-brand-hover">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative w-11 h-11 rounded-xl overflow-hidden shrink-0 border border-accent-soft/40 bg-white/10">
                  {quickEditCell.stayImage ? (
                    <Image src={quickEditCell.stayImage} alt={quickEditCell.stayTitle} fill className="object-cover" />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-serif font-bold text-base text-white truncate" title={quickEditCell.stayTitle}>
                      {quickEditCell.stayTitle}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 text-xs">
                    <span className="text-accent-soft font-medium font-mono">
                      📅 {quickEditCell.formattedDate}
                    </span>
                    <span className="text-gray-400">•</span>
                    <span className="text-gray-300 font-mono">
                      Base: ₹{quickEditCell.basePrice.toLocaleString("en-IN")}/nt
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => setQuickEditCell(null)}
                className="p-1.5 rounded-xl text-gray-400 hover:text-white hover:bg-brand-hover transition-colors cursor-pointer shrink-0 ml-2"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 text-xs text-gray-700 max-h-[75vh] overflow-y-auto">
              {/* Mode Toggle: Available vs Blocked */}
              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
                  Inventory Availability Status
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickEditCell({ ...quickEditCell, isBlocked: false })}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      !quickEditCell.isBlocked
                        ? "bg-emerald-50/70 border-emerald-600 ring-1 ring-emerald-600"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <div className="w-3.5 h-3.5 rounded-full border-2 border-emerald-600 flex items-center justify-center shrink-0">
                      {!quickEditCell.isBlocked && <div className="w-1.5 h-1.5 rounded-full bg-emerald-600" />}
                    </div>
                    <div>
                      <div className="font-bold text-brand text-xs">Bookable (Live)</div>
                      <div className="text-[10px] text-gray-500">Apply custom tariff or surge</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setQuickEditCell({ ...quickEditCell, isBlocked: true })}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      quickEditCell.isBlocked
                        ? "bg-rose-50/70 border-rose-600 ring-1 ring-rose-600"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <div className="w-3.5 h-3.5 rounded-full border-2 border-rose-600 flex items-center justify-center shrink-0">
                      {quickEditCell.isBlocked && <div className="w-1.5 h-1.5 rounded-full bg-rose-600" />}
                    </div>
                    <div>
                      <div className="font-bold text-rose-900 text-xs">Blocked (Maintenance)</div>
                      <div className="text-[10px] text-gray-500">Prevent all bookings on date</div>
                    </div>
                  </button>
                </div>
              </div>

              {!quickEditCell.isBlocked ? (
                <>
                  {/* Currency Input with Steppers */}
                  <div className="bg-[#FAF9F5] p-4 rounded-2xl border border-line space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                        Effective Nightly Tariff
                      </label>
                      <span className="font-mono text-[11px] text-gray-500">
                        Base: ₹{quickEditCell.basePrice.toLocaleString("en-IN")}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-lg font-serif">
                          ₹
                        </span>
                        <input
                          type="number"
                          value={quickEditCell.price}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value));
                            const surge = Math.round(((val - quickEditCell.basePrice) / quickEditCell.basePrice) * 100);
                            setQuickEditCell({ ...quickEditCell, price: val, surgePercent: surge });
                          }}
                          className="w-full pl-8 pr-3 py-2.5 bg-white border border-[#D9D3C5] rounded-xl text-xl font-bold font-serif text-brand focus:outline-hidden focus:border-brand"
                        />
                      </div>

                      {/* Stepper Buttons */}
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const val = Math.max(500, quickEditCell.price - 100);
                            const surge = Math.round(((val - quickEditCell.basePrice) / quickEditCell.basePrice) * 100);
                            setQuickEditCell({ ...quickEditCell, price: val, surgePercent: surge });
                          }}
                          className="px-2.5 py-3 bg-white hover:bg-gray-100 border border-gray-300 rounded-xl font-mono font-bold text-gray-700 cursor-pointer shadow-2xs"
                          title="Decrease by ₹100"
                        >
                          -100
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const val = quickEditCell.price + 100;
                            const surge = Math.round(((val - quickEditCell.basePrice) / quickEditCell.basePrice) * 100);
                            setQuickEditCell({ ...quickEditCell, price: val, surgePercent: surge });
                          }}
                          className="px-2.5 py-3 bg-white hover:bg-gray-100 border border-gray-300 rounded-xl font-mono font-bold text-gray-700 cursor-pointer shadow-2xs"
                          title="Increase by ₹100"
                        >
                          +100
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const val = quickEditCell.price + 500;
                            const surge = Math.round(((val - quickEditCell.basePrice) / quickEditCell.basePrice) * 100);
                            setQuickEditCell({ ...quickEditCell, price: val, surgePercent: surge });
                          }}
                          className="px-2.5 py-3 bg-brand hover:bg-brand-hover text-accent-soft rounded-xl font-mono font-bold cursor-pointer shadow-2xs"
                          title="Increase by ₹500"
                        >
                          +500
                        </button>
                      </div>
                    </div>

                    {/* Calculated Margin Readout */}
                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="text-gray-500">Yield Delta:</span>
                      {quickEditCell.price > quickEditCell.basePrice ? (
                        <span className="font-bold text-[#8C5D1E] bg-amber-100/70 border border-accent-soft/60 px-2 py-0.5 rounded-md font-mono">
                          +{quickEditCell.surgePercent}% Surge (+₹{(quickEditCell.price - quickEditCell.basePrice).toLocaleString("en-IN")})
                        </span>
                      ) : quickEditCell.price === quickEditCell.basePrice ? (
                        <span className="font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md font-mono">
                          Standard Base Rate (0% surge)
                        </span>
                      ) : (
                        <span className="font-bold text-blue-800 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md font-mono">
                          Discounted Deal (-₹{(quickEditCell.basePrice - quickEditCell.price).toLocaleString("en-IN")})
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 1-Click Quick Surge Presets */}
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
                      1-Click Festive &amp; Weekend Presets
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        { label: "Base Rate", pct: 0 },
                        { label: "Weekend (+15%)", pct: 15 },
                        { label: "Surge (+25%)", pct: 25 },
                        { label: "Peak (+45%)", pct: 45 },
                      ].map((preset) => {
                        const targetPrice = Math.round(quickEditCell.basePrice * (1 + preset.pct / 100));
                        const isCurrent = quickEditCell.price === targetPrice;

                        return (
                          <button
                            key={preset.pct}
                            type="button"
                            onClick={() =>
                              setQuickEditCell({
                                ...quickEditCell,
                                price: targetPrice,
                                surgePercent: preset.pct,
                              })
                            }
                            className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                              isCurrent
                                ? "bg-brand text-accent-soft border-brand font-bold shadow-xs"
                                : "bg-sand hover:bg-gray-100 border-gray-200 text-gray-700"
                            }`}
                          >
                            <div className="text-[11px] font-semibold">{preset.label}</div>
                            <div className="font-mono text-xs font-bold mt-0.5">
                              ₹{targetPrice.toLocaleString("en-IN")}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                </>
              ) : (
                /* Block Date Settings */
                <div className="space-y-4">
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-900 leading-relaxed text-xs flex items-start gap-2.5">
                    <AlertTriangleIcon className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">Blackout Date Activated</div>
                      <p className="text-[11px] text-rose-800 mt-0.5">
                        These dates will be blocked on Payana only. Payana does not sync calendars with other sites yet, so block the same dates on any other site this property is listed on.
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                      Select Maintenance / Block Reason:
                    </label>
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      {[
                        "Annual Deep Clean",
                        "Host Private Stay",
                        "Plumbing / Electrical",
                        "Roof & Solar Service",
                      ].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setQuickEditCell({ ...quickEditCell, blockedReason: r })}
                          className={`p-2 rounded-xl text-xs font-medium border text-center transition-colors cursor-pointer ${
                            quickEditCell.blockedReason === r
                              ? "bg-rose-100 border-rose-400 text-rose-900 font-bold"
                              : "bg-gray-50 hover:bg-gray-100 border-gray-200 text-gray-700"
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={quickEditCell.blockedReason}
                      onChange={(e) => setQuickEditCell({ ...quickEditCell, blockedReason: e.target.value })}
                      placeholder="Specify custom maintenance reason..."
                      className="w-full border border-gray-300 rounded-xl px-3 py-2 text-xs focus:outline-hidden focus:border-rose-500 bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-gray-50 border-t border-gray-200 p-4 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleResetQuickEdit}
                className="text-xs font-semibold text-gray-500 hover:text-rose-700 transition-colors cursor-pointer"
              >
                Reset to Standard Base
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuickEditCell(null)}
                  className="px-4 py-2 text-xs font-bold text-gray-600 hover:text-gray-900 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickEdit}
                  className="px-5 py-2.5 text-xs font-bold bg-brand hover:bg-brand-hover text-accent-soft rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckIcon className="w-4 h-4" />
                  <span>Save Override</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
