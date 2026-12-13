"use client";

import React, { useState, useEffect } from "react";
import {
  TicketIcon,
  TagIcon,
  SearchIcon,
  CheckCircle2Icon,
  CloseIcon,
  ClockIcon,
} from "@/components/icons";
import { Coupon } from "@/lib/coupons/store";

export default function AdminCouponsPage() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [filter, setFilter] = useState<"all" | "active" | "paused">("all");
  const [search, setSearch] = useState("");
  const [, setIsLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "info" } | null>(null);

  // Form State
  const [newCode, setNewCode] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newType, setNewType] = useState<"PERCENTAGE" | "FLAT">("PERCENTAGE");
  const [newValue, setNewValue] = useState("10");
  const [newMinSpend, setNewMinSpend] = useState("3000");
  const [newMaxCap, setNewMaxCap] = useState("1500");
  const [newMaxUses, setNewMaxUses] = useState("200");
  const [newExpiry, setNewExpiry] = useState("2026-12-31");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const showToast = (message: string, type: "success" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  };

  const fetchCoupons = async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/coupons");
      const data = await res.json();
      if (data.coupons) {
        setCoupons(data.coupons);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchCoupons();
  }, []);

  const handleToggleActive = async (id: string) => {
    try {
      const res = await fetch(`/api/coupons/${id}`, { method: "PATCH" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setCoupons((prev) =>
        prev.map((c) => (c.id === id ? { ...c, active: !c.active } : c))
      );
      showToast(data.message);
    } catch (err: any) {
      showToast(err.message, "info");
    }
  };

  const handleDelete = async (id: string, code: string) => {
    if (!confirm(`Are you sure you want to delete promo code '${code}'?`)) return;
    try {
      const res = await fetch(`/api/coupons/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete coupon");

      setCoupons((prev) => prev.filter((c) => c.id !== id));
      showToast(`✓ Coupon '${code}' deleted.`);
    } catch (err: any) {
      showToast(err.message, "info");
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: newCode,
          description: newDescription,
          discountType: newType,
          discountValue: Number(newValue),
          minBookingAmount: Number(newMinSpend),
          maxDiscountCap: newType === "PERCENTAGE" ? Number(newMaxCap) : 0,
          maxRedemptions: Number(newMaxUses),
          expiresAt: new Date(newExpiry).toISOString(),
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setCoupons((prev) => [data.coupon, ...prev]);
      setModalOpen(false);
      showToast(`✓ Promo code '${data.coupon.code}' created and ready for checkout!`);

      // Reset Form
      setNewCode("");
      setNewDescription("");
      setNewValue("10");
    } catch (err: any) {
      showToast(err.message, "info");
    } finally {
      setIsSubmitting(false);
    }
  };

  const filtered = coupons.filter((c) => {
    const matchFilter =
      filter === "all" ||
      (filter === "active" && c.active) ||
      (filter === "paused" && !c.active);
    const matchSearch =
      c.code.toLowerCase().includes(search.toLowerCase()) ||
      c.description.toLowerCase().includes(search.toLowerCase());
    return matchFilter && matchSearch;
  });

  const totalRedemptions = coupons.reduce((sum, c) => sum + c.redemptionsCount, 0);
  const activeCount = coupons.filter((c) => c.active).length;

  return (
    <div className="space-y-6">
      {/* TOAST */}
      {toast && (
        <div className="fixed top-14 right-6 z-50 bg-brand border border-emerald-500 text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2 text-xs font-semibold animate-bounce">
          <CheckCircle2Icon className="w-4 h-4 text-emerald-400" />
          <span>{toast.message}</span>
        </div>
      )}

      {/* HEADER */}
      <div className="bg-white p-6 rounded-2xl border border-line shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif font-bold text-brand flex items-center gap-2.5">
            <TicketIcon className="w-6 h-6 text-emerald-700" />
            Discounts &amp; Promo Codes
          </h1>
          <p className="text-xs text-brand/60 mt-1">
            Create discount codes, set minimum booking amounts, and manage guest discounts.
          </p>
        </div>

        <button
          onClick={() => setModalOpen(true)}
          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-colors shadow-xs flex items-center gap-2"
        >
          <TagIcon className="w-4 h-4" />
          <span>Create Discount Code</span>
        </button>
      </div>

      {/* 3 SUMMARY CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-line shadow-xs">
          <div className="text-xs font-bold text-brand/60 uppercase tracking-wide">
            Active Discount Codes
          </div>
          <div className="text-2xl font-bold font-serif text-brand my-2">
            {activeCount} Live Codes
          </div>
          <div className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5">
            <CheckCircle2Icon className="w-4 h-4" />
            <span>Ready to use on checkout</span>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-line shadow-xs">
          <div className="text-xs font-bold text-brand/60 uppercase tracking-wide">
            Total Times Used
          </div>
          <div className="text-2xl font-bold font-serif text-emerald-800 my-2">
            {totalRedemptions} Uses
          </div>
          <div className="text-[11px] text-brand/60 flex items-center gap-1.5">
            <ClockIcon className="w-4 h-4 text-emerald-600" />
            <span>Across Hampi, Coorg, Goa & Rishikesh bookings</span>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-line shadow-xs">
          <div className="text-xs font-bold text-brand/60 uppercase tracking-wide">
            Traveler Value Delivered
          </div>
          <div className="text-2xl font-bold font-serif text-brand my-2">
            ₹1,84,200
          </div>
          <div className="text-[11px] text-brand/60">
            Total promotional incentives sponsored by Payana
          </div>
        </div>
      </div>

      {/* FILTER & SEARCH BAR */}
      <div className="bg-white p-4 rounded-2xl border border-line shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <SearchIcon className="w-4 h-4 text-brand/40 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search coupon code or campaign..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-xl bg-sand border border-line text-xs text-brand focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setFilter("all")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              filter === "all" ? "bg-brand text-white" : "bg-sand text-brand/70"
            }`}
          >
            All Codes ({coupons.length})
          </button>
          <button
            onClick={() => setFilter("active")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              filter === "active" ? "bg-emerald-700 text-white" : "bg-sand text-brand/70"
            }`}
          >
            Active Only ({activeCount})
          </button>
          <button
            onClick={() => setFilter("paused")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              filter === "paused" ? "bg-gray-700 text-white" : "bg-sand text-brand/70"
            }`}
          >
            Paused ({coupons.length - activeCount})
          </button>
        </div>
      </div>

      {/* TABLE */}
      <div className="bg-white rounded-2xl border border-line shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-canvas text-brand/70 font-bold border-b border-line">
                <th className="py-3 px-4">Coupon Code</th>
                <th className="py-3 px-4">Discount Value</th>
                <th className="py-3 px-4">Min Spend</th>
                <th className="py-3 px-4">Usage / Cap</th>
                <th className="py-3 px-4">Expiry Date</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.map((c) => {
                const percentUsed = Math.min(100, Math.round((c.redemptionsCount / c.maxRedemptions) * 100));
                return (
                  <tr key={c.id} className="hover:bg-sand transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-sm bg-emerald-50 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded-lg tracking-wider">
                          {c.code}
                        </span>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(c.code);
                            showToast(`Copied '${c.code}' to clipboard!`);
                          }}
                          className="text-[10px] text-brand/50 hover:text-brand"
                          title="Copy Code"
                        >
                          📋
                        </button>
                      </div>
                      <div className="text-[11px] text-brand/60 mt-1 max-w-xs line-clamp-1">
                        {c.description}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-bold text-brand">
                      {c.discountType === "PERCENTAGE" ? (
                        <div>
                          <span>{c.discountValue}% OFF</span>
                          {c.maxDiscountCap > 0 && (
                            <div className="text-[10px] text-brand/50 font-normal">
                              Cap: ₹{c.maxDiscountCap.toLocaleString("en-IN")}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span>₹{c.discountValue.toLocaleString("en-IN")} Flat</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-brand/80">
                      ₹{c.minBookingAmount.toLocaleString("en-IN")}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-between text-[11px] font-bold text-brand mb-1">
                        <span>{c.redemptionsCount} / {c.maxRedemptions}</span>
                        <span className="text-[10px] text-brand/50">{percentUsed}%</span>
                      </div>
                      <div className="w-28 bg-line h-1.5 rounded-full overflow-hidden">
                        <div
                          className="bg-emerald-600 h-full rounded-full"
                          style={{ width: `${percentUsed}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-brand/70">
                      {new Date(c.expiresAt).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </td>
                    <td className="py-3.5 px-4">
                      <button
                        onClick={() => handleToggleActive(c.id)}
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold transition-all ${
                          c.active
                            ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                            : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                        }`}
                      >
                        {c.active ? "● Active" : "○ Paused"}
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        onClick={() => handleDelete(c.id, c.code)}
                        className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg transition-colors"
                        title="Delete Coupon"
                      >
                        🗑️
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* CREATE NEW COUPON MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-xs"
            onClick={() => setModalOpen(false)}
          />
          <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl p-6 z-10 space-y-5 border border-line">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <TagIcon className="w-5 h-5 text-emerald-700" />
                <h2 className="text-lg font-serif font-bold text-brand">
                  Create Promotional Code
                </h2>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-gray-500 hover:bg-gray-100"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCoupon} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-brand mb-1">
                    Coupon Code (Uppercase)
                  </label>
                  <input
                    type="text"
                    required
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                    placeholder="e.g. MONSOON25"
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-mono font-bold text-brand uppercase tracking-wider"
                  />
                </div>

                <div>
                  <label className="block font-bold text-brand mb-1">
                    Discount Type
                  </label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as any)}
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-bold text-brand"
                  >
                    <option value="PERCENTAGE">Percentage (% Off)</option>
                    <option value="FLAT">Flat Amount (₹ Off)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-brand mb-1">
                  Campaign Description
                </label>
                <input
                  type="text"
                  required
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="e.g. 15% off for Monsoon bookings in Western Ghats"
                  className="w-full p-2.5 rounded-xl bg-sand border border-line text-brand"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-brand mb-1">
                    {newType === "PERCENTAGE" ? "Discount %" : "Discount ₹"}
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-bold text-brand"
                  />
                </div>

                <div>
                  <label className="block font-bold text-brand mb-1">
                    Min Booking Spend (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={newMinSpend}
                    onChange={(e) => setNewMinSpend(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-bold text-brand"
                  />
                </div>

                <div>
                  <label className="block font-bold text-brand mb-1">
                    {newType === "PERCENTAGE" ? "Max Cap (₹)" : "Redemptions Cap"}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={newType === "PERCENTAGE" ? newMaxCap : newMaxUses}
                    onChange={(e) =>
                      newType === "PERCENTAGE"
                        ? setNewMaxCap(e.target.value)
                        : setNewMaxUses(e.target.value)
                    }
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-bold text-brand"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-brand mb-1">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    required
                    value={newExpiry}
                    onChange={(e) => setNewExpiry(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-bold text-brand"
                  />
                </div>

                <div>
                  <label className="block font-bold text-brand mb-1">
                    Total Available Uses
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={newMaxUses}
                    onChange={(e) => setNewMaxUses(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-bold text-brand"
                  />
                </div>
              </div>

              {/* LIVE CARD PREVIEW */}
              <div className="p-3.5 bg-canvas rounded-xl border border-dashed border-emerald-300 text-xs flex items-center justify-between">
                <div>
                  <span className="font-mono font-bold text-emerald-900 bg-emerald-100 px-2 py-0.5 rounded">
                    {newCode || "CODE_PREVIEW"}
                  </span>
                  <div className="text-[11px] text-brand/60 mt-1">
                    {newType === "PERCENTAGE" ? `${newValue || 0}% Off` : `₹${newValue || 0} Off`} on min spend ₹{newMinSpend || 0}
                  </div>
                </div>
                <span className="text-[10px] bg-emerald-700 text-white font-bold px-2 py-1 rounded-lg">
                  Preview
                </span>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold disabled:opacity-50"
                >
                  {isSubmitting ? "Saving..." : "Create & Publish Coupon"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

