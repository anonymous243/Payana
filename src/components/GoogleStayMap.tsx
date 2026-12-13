"use client";

import React from "react";
import { MapPinIcon } from "./icons";

interface GoogleStayMapProps {
  title: string;
  destination: string;
  state?: string;
  lat?: number;
  lng?: number;
}

export function GoogleStayMap({
  title,
  destination,
  state,
  lat,
  lng,
}: GoogleStayMapProps) {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
  const hasCoords =
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (lat !== 0 || lng !== 0);

  const locationLabel = [destination, state].filter(Boolean).join(", ");
  const query = hasCoords
    ? `${lat},${lng}`
    : [title, destination, state, "India"].filter(Boolean).join(", ");

  const externalMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  const embedUrl = apiKey
    ? `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&zoom=13`
    : "";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-lg sm:text-xl font-serif font-bold text-brand">
            Where you&apos;ll stay
          </h3>
          <p className="text-xs sm:text-sm text-muted flex items-center gap-1.5 mt-0.5">
            <MapPinIcon className="w-3.5 h-3.5 text-accent shrink-0" />
            <span>{locationLabel || "India"}</span>
          </p>
        </div>
        <a
          href={externalMapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs font-semibold text-brand underline hover:text-accent-ink shrink-0"
        >
          Open in Google Maps ↗
        </a>
      </div>

      {embedUrl ? (
        <div className="rounded-2xl overflow-hidden border border-line shadow-xs bg-sand h-64 sm:h-80">
          <iframe
            title={`Map showing ${title} in ${locationLabel}`}
            src={embedUrl}
            className="w-full h-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            allowFullScreen
          />
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-sand/70 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-brand">
              {locationLabel || title}
            </p>
            <p className="text-xs text-muted">
              Exact estate directions and landmark pin are shared immediately after booking confirmation.
            </p>
          </div>
          <a
            href={externalMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm shrink-0"
          >
            View Area on Google Maps
          </a>
        </div>
      )}
    </div>
  );
}
