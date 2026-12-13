"use client";

import React, { useEffect, useRef } from "react";

interface PlaceSelection {
  streetAddress: string;
  city?: string;
  state?: string;
  pincode?: string;
  placeId?: string;
}

interface GoogleAddressAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  onPlaceSelected?: (place: PlaceSelection) => void;
  placeholder?: string;
  className?: string;
}

declare global {
  interface Window {
    google?: any;
    __payanaMapsScriptPromise?: Promise<void>;
  }
}

function loadGooglePlacesScript(apiKey: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.google?.maps?.places) return Promise.resolve();
  if (window.__payanaMapsScriptPromise) return window.__payanaMapsScriptPromise;

  window.__payanaMapsScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Google Places"));
    document.head.appendChild(script);
  });

  return window.__payanaMapsScriptPromise;
}

export function GoogleAddressAutocomplete({
  value,
  onChange,
  onPlaceSelected,
  placeholder,
  className,
}: GoogleAddressAutocompleteProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onPlaceSelectedRef = useRef(onPlaceSelected);
  // Keep the latest callback without re-creating the Google widget (updated after render).
  useEffect(() => {
    onPlaceSelectedRef.current = onPlaceSelected;
  }, [onPlaceSelected]);

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!apiKey || !inputRef.current) return;

    let cancelled = false;
    let listener: any = null;

    loadGooglePlacesScript(apiKey)
      .then(() => {
        if (cancelled || !inputRef.current || !window.google?.maps?.places) return;
        const autocomplete = new window.google.maps.places.Autocomplete(inputRef.current, {
          componentRestrictions: { country: "in" },
          fields: ["address_components", "formatted_address", "name", "place_id"],
        });

        listener = autocomplete.addListener("place_changed", () => {
          const place = autocomplete.getPlace();
          if (!place) return;
          const components: Array<{ long_name: string; types: string[] }> =
            place.address_components || [];

          const findPart = (type: string) =>
            components.find((c) => c.types.includes(type))?.long_name;

          const city =
            findPart("locality") ||
            findPart("administrative_area_level_2") ||
            findPart("sublocality_level_1");
          const state = findPart("administrative_area_level_1");
          const rawPostal = findPart("postal_code") || "";
          const pincode = rawPostal.replace(/\D/g, "").slice(0, 6) || undefined;
          const streetAddress = place.formatted_address || place.name || "";

          onPlaceSelectedRef.current?.({
            streetAddress,
            city,
            state,
            pincode,
            placeId: typeof place.place_id === "string" ? place.place_id : undefined,
          });
        });
      })
      .catch(() => {
        // Fallback silently to standard text input
      });

    return () => {
      cancelled = true;
      if (listener && window.google?.maps?.event) {
        window.google.maps.event.removeListener(listener);
      }
    };
  }, []);

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={className}
    />
  );
}
