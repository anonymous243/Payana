"use client";

import { useState, useEffect } from "react";
import {
  StarIcon,
  SearchIcon,
  CheckCircle2Icon,
  AlertTriangleIcon,
  ShieldCheckIcon,
  BuildingIcon,
  CloseIcon,
  EyeIcon,
} from "@/components/icons";
import { AdminReview } from "@/lib/reviews/store";

export default function AdminReviewsPage() {
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [filter, setFilter] = useState<"all" | "pending" | "published" | "flagged">("all");
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState({ total: 0, pending: 0, published: 0, flagged: 0, avgRating: "5.0" });
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: "success" | "info" } | null>(null);
  const [zoomedPhoto, setZoomedPhoto] = useState<string | null>(null);

  const showToast = (message: string, type: "success" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  };

  const loadReviews = async () => {
    try {
      const res = await fetch("/api/admin/reviews");
      const data = await res.json();
      if (data.reviews) {
        setReviews(data.reviews);
        setCounts(data.counts);
      }
    } catch (err) {
      console.error("Failed to load reviews:", err);
    }
  };

  useEffect(() => {
    loadReviews();
  }, []);

  const handleUpdateStatus = async (reviewId: string, newStatus: "published" | "flagged" | "pending", notes?: string) => {
    setProcessingId(reviewId);
    try {
      const res = await fetch(`/api/admin/reviews/${reviewId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus, moderatorNotes: notes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update review status");

      setReviews((prev) =>
        prev.map((r) => (r.id === reviewId ? { ...r, status: newStatus, moderatorNotes: notes || r.moderatorNotes } : r))
      );

      // Recalculate pending counts
      setCounts((prev) => ({
        ...prev,
        pending: newStatus === "pending" ? prev.pending + 1 : Math.max(0, prev.pending - 1),
        published: newStatus === "published" ? prev.published + 1 : prev.published,
        flagged: newStatus === "flagged" ? prev.flagged + 1 : prev.flagged,
      }));

      showToast(
        newStatus === "published"
          ? `✓ Review ${reviewId} is now APPROVED and published live on payana.in!`
          : newStatus === "flagged"
          ? `⚠️ Review ${reviewId} flagged and hidden from public view.`
          : `Review ${reviewId} moved back to pending moderation.`
      );
    } catch (err: any) {
      showToast(`Error: ${err.message}`, "info");
    } finally {
      setProcessingId(null);
    }
  };

  const filteredReviews = reviews.filter((r) => {
    const matchFilter = filter === "all" || r.status === filter;
    const matchSearch =
      r.guestName.toLowerCase().includes(search.toLowerCase()) ||
      r.propertyTitle.toLowerCase().includes(search.toLowerCase()) ||
      r.comment.toLowerCase().includes(search.toLowerCase()) ||
      r.bookingRef.toLowerCase().includes(search.toLowerCase());
    return matchFilter && matchSearch;
  });

  return (
    <div className="space-y-6">
      {/* TOAST NOTIFICATION */}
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
            <StarIcon className="w-6 h-6 text-amber-500 fill-amber-500" />
            Guest Reviews
          </h1>
          <p className="text-xs text-brand/60 mt-1">
            Check guest reviews and photos, approve genuine reviews, and remove spam.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(["all", "pending", "published", "flagged"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all capitalize flex items-center gap-1.5 cursor-pointer ${
                filter === tab
                  ? "bg-brand text-white shadow-xs"
                  : "bg-sand text-brand/70 hover:bg-line"
              }`}
            >
              <span>{tab === "all" ? "All Reviews" : tab === "pending" ? "Needs Review" : tab}</span>
              {tab === "pending" && counts.pending > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-white font-bold">
                  {counts.pending}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* 4 SUMMARY STAT CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Total Reviews</div>
          <div className="text-xl font-bold font-serif text-brand mt-1">{counts.total}</div>
          <div className="text-[10px] text-brand/50 mt-0.5">Across all stays</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Needs Review</div>
          <div className="text-xl font-bold font-serif text-amber-600 mt-1">{counts.pending}</div>
          <div className="text-[10px] text-amber-700 font-semibold mt-0.5">Awaiting approval</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Published Live</div>
          <div className="text-xl font-bold font-serif text-emerald-700 mt-1">{counts.published}</div>
          <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">Visible on payana.in</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Average Platform Rating</div>
          <div className="text-xl font-bold font-serif text-brand mt-1 flex items-center gap-1">
            <span>{counts.avgRating}</span>
            <StarIcon className="w-4 h-4 fill-amber-500 text-amber-500" />
          </div>
          <div className="text-[10px] text-brand/50 mt-0.5">High guest satisfaction</div>
        </div>
      </div>

      {/* SEARCH BAR */}
      <div className="bg-white p-4 rounded-2xl border border-line shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-96">
          <SearchIcon className="w-4 h-4 text-brand/40 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by guest name, property, booking ref, or review text..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-xl bg-sand border border-line text-xs text-brand focus:outline-none"
          />
        </div>
        <div className="text-xs text-brand/60">
          Showing <strong>{filteredReviews.length}</strong> reviews matching filter
        </div>
      </div>

      {/* REVIEWS LIST */}
      <div className="space-y-4">
        {filteredReviews.length === 0 ? (
          <div className="bg-white p-12 text-center rounded-2xl border border-line text-brand/60 text-xs">
            <CheckCircle2Icon className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
            <div className="font-bold text-sm text-brand">No Reviews Found</div>
            <p className="mt-1">All reviews matching the selected filter have been processed.</p>
          </div>
        ) : (
          filteredReviews.map((rev) => (
            <div
              key={rev.id}
              className="bg-white rounded-2xl border border-line shadow-xs p-6 space-y-4 hover:border-emerald-300 transition-all"
            >
              {/* TOP ROW: Guest & Property Context */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-[#EAF1EE] border border-line text-brand font-bold text-sm flex items-center justify-center shrink-0">
                    {String(rev.guestName || "G").trim().charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-brand">{rev.guestName}</span>
                      {rev.verifiedStay && (
                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
                          <ShieldCheckIcon className="w-3 h-3" />
                          Verified Stay
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-brand/50 bg-sand px-2 py-0.5 rounded border border-line">
                        {rev.bookingRef}
                      </span>
                    </div>
                    <div className="text-xs text-brand/70 mt-0.5 flex items-center gap-1.5">
                      <BuildingIcon className="w-3.5 h-3.5 text-emerald-700" />
                      <span>{rev.propertyTitle} ({rev.destination})</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-start sm:self-center">
                  <span
                    className={`text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider ${
                      rev.status === "published"
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                        : rev.status === "flagged"
                        ? "bg-rose-100 text-rose-800 border border-rose-300"
                        : "bg-amber-100 text-amber-800 border border-amber-300"
                    }`}
                  >
                    {rev.status === "published" ? "✓ Published Live" : rev.status === "flagged" ? "🚩 Flagged & Hidden" : "⏳ Pending Audit"}
                  </span>
                </div>
              </div>

              {/* RATING BREAKDOWN */}
              <div className="flex flex-wrap items-center gap-4 text-xs pt-1 border-t border-line/60">
                <div className="flex items-center gap-1">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <StarIcon
                      key={i}
                      className={`w-4 h-4 ${
                        i < rev.rating ? "fill-amber-500 text-amber-500" : "fill-gray-200 text-gray-200"
                      }`}
                    />
                  ))}
                  <span className="font-bold text-brand ml-1">{rev.rating}.0</span>
                </div>
                <span className="text-[11px] text-brand/60">
                  Cleanliness: <strong>{rev.subRatings.cleanliness}★</strong>
                  {rev.subRatings.hospitality !== undefined && (
                    <> • Hospitality: <strong>{rev.subRatings.hospitality}★</strong></>
                  )}
                  {rev.subRatings.foodKitchen !== undefined && (
                    <> • Food &amp; Kitchen: <strong>{rev.subRatings.foodKitchen}★</strong></>
                  )}
                  {" "}• Value: <strong>{rev.subRatings.value}★</strong>
                </span>
                <span className="text-[11px] text-brand/40 ml-auto">{rev.submittedAt}</span>
              </div>

              {/* REVIEW BODY */}
              <div className="space-y-1.5">
                {rev.title && <h3 className="text-sm font-bold text-brand">{rev.title}</h3>}
                <p className="text-xs text-brand/80 leading-relaxed bg-canvas p-3 rounded-xl border border-line">
                  &ldquo;{rev.comment}&rdquo;
                </p>
              </div>

              {/* POLICY WARNING BANNER IF FLAGGED */}
              {rev.flagReason && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-900 rounded-xl text-xs flex items-center gap-2">
                  <AlertTriangleIcon className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>
                    <strong>Automated Content Violation:</strong> {rev.flagReason}
                  </span>
                </div>
              )}

              {/* UPLOADED GUEST PHOTOS */}
              {rev.photos && rev.photos.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">
                    Guest Uploaded Photos ({rev.photos.length}):
                  </div>
                  <div className="flex items-center gap-2">
                    {rev.photos.map((img: string, i: number) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setZoomedPhoto(img)}
                        className="relative w-20 h-20 rounded-xl overflow-hidden border border-line hover:opacity-90 transition-opacity cursor-pointer group"
                      >
                        <img loading="lazy" decoding="async" src={img} alt={`Review photo ${i + 1}`} className="w-full h-full object-cover" />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-[10px]">
                          <EyeIcon className="w-4 h-4" />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* MODERATION ACTION CONTROLS */}
              <div className="pt-3 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="text-[11px] text-brand/50 font-mono">
                  Review ID: {rev.id}
                </span>

                <div className="flex items-center gap-2">
                  {rev.status !== "published" && (
                    <button
                      disabled={processingId === rev.id}
                      onClick={() => handleUpdateStatus(rev.id, "published", "Approved by admin")}
                      className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2Icon className="w-3.5 h-3.5" />
                      <span>Approve &amp; Publish</span>
                    </button>
                  )}

                  {rev.status !== "flagged" && (
                    <button
                      disabled={processingId === rev.id}
                      onClick={() => handleUpdateStatus(rev.id, "flagged", "Contains contact numbers or abusive content")}
                      className="px-3.5 py-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-lg text-xs font-bold transition-all disabled:opacity-50 cursor-pointer"
                    >
                      <span>Flag &amp; Hide</span>
                    </button>
                  )}

                  {rev.status !== "pending" && (
                    <button
                      disabled={processingId === rev.id}
                      onClick={() => handleUpdateStatus(rev.id, "pending", "Under re-audit")}
                      className="px-3 py-1.5 bg-sand hover:bg-line text-brand rounded-lg text-xs font-bold transition-all disabled:opacity-50 cursor-pointer"
                    >
                      Reset to Pending
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* PHOTO ZOOM MODAL */}
      {zoomedPhoto && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="relative max-w-3xl w-full bg-black rounded-2xl overflow-hidden border border-white/20">
            <button
              onClick={() => setZoomedPhoto(null)}
              className="absolute top-3 right-3 p-1.5 rounded-full bg-black/60 text-white hover:bg-black/90 transition-colors z-10"
            >
              <CloseIcon className="w-5 h-5" />
            </button>
            <img loading="lazy" decoding="async" src={zoomedPhoto} alt="Zoomed guest photo" className="w-full max-h-[80vh] object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
