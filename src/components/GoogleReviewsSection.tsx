"use client";

import React, { useEffect, useState } from "react";
import { StarIcon } from "./icons";

interface GoogleReviewItem {
  authorName: string;
  authorPhotoUrl?: string;
  rating: number;
  relativeTime: string;
  text: string;
}

interface GoogleReviewsResponse {
  enabled: boolean;
  rating?: number | null;
  userRatingCount?: number | null;
  googleMapsUri?: string | null;
  reviews: GoogleReviewItem[];
}

export function GoogleReviewsSection({ stayId }: { stayId: string }) {
  const [data, setData] = useState<GoogleReviewsResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/properties/${encodeURIComponent(stayId)}/google-reviews`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json) setData(json);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [stayId]);

  if (!data?.enabled || !Array.isArray(data.reviews) || data.reviews.length === 0) {
    return null;
  }

  return (
    <div className="pt-8 mt-8 border-t border-[#e9e3d5] space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-8 h-8 rounded-full bg-white border border-line flex items-center justify-center shadow-2xs shrink-0">
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
              <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
            </svg>
          </span>
          <div>
            <h4 className="text-base sm:text-lg font-serif font-bold text-brand">
              Google Reviews
              {typeof data.rating === "number" && (
                <span className="ml-2 text-sm font-sans font-semibold text-accent-ink">
                  ★ {data.rating.toFixed(1)}
                  {typeof data.userRatingCount === "number" && (
                    <span className="text-muted font-normal"> ({data.userRatingCount})</span>
                  )}
                </span>
              )}
            </h4>
            <p className="text-xs text-muted">Reviews sourced from Google Maps</p>
          </div>
        </div>
        {data.googleMapsUri && (
          <a
            href={data.googleMapsUri}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold text-brand underline hover:text-accent-ink shrink-0"
          >
            View all on Google ↗
          </a>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.reviews.map((rev, idx) => (
          <div key={`${rev.authorName}-${idx}`} className="card p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                {rev.authorPhotoUrl ? (
                  <img
                    src={rev.authorPhotoUrl}
                    alt={rev.authorName}
                    loading="lazy"
                    className="w-9 h-9 rounded-full object-cover border border-line shrink-0"
                  />
                ) : (
                  <span className="w-9 h-9 rounded-full bg-sand text-brand text-xs font-bold flex items-center justify-center border border-line shrink-0">
                    {rev.authorName.charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-bold text-brand truncate">
                    {rev.authorName}
                  </p>
                  {rev.relativeTime && (
                    <p className="text-2xs text-muted">{rev.relativeTime}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-0.5 text-accent shrink-0">
                {Array.from({ length: Math.max(1, Math.min(5, Math.round(rev.rating))) }).map(
                  (_, starIdx) => (
                    <StarIcon key={starIdx} className="w-3 h-3" />
                  )
                )}
              </div>
            </div>
            {rev.text && (
              <p className="text-xs text-[#435751] leading-relaxed line-clamp-4">
                {rev.text}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
