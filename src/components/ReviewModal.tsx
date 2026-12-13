"use client";

import { useState } from "react";
import { StarIcon } from "./icons";

interface Props {
  bookingRef: string;
  stayName: string;
  onClose: () => void;
  onSubmitted: (rating: number) => void;
}

const ASPECTS = [
  { key: "cleanliness", label: "Cleanliness" },
  { key: "accuracy", label: "Matched the listing" },
  { key: "location", label: "Location" },
  { key: "value", label: "Value for money" },
] as const;

function Stars({ value, onChange, label, size = "w-7 h-7" }: { value: number; onChange: (n: number) => void; label: string; size?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          onClick={() => onChange(n)}
          className={`p-0.5 transition-colors ${n <= value ? "text-accent" : "text-[#d9d2c3] hover:text-accent-soft"}`}
        >
          <StarIcon className={size} />
        </button>
      ))}
    </div>
  );
}

/** Review form for a completed stay. The server checks ownership, completion and one-per-stay. */
export function ReviewModal({ bookingRef, stayName, onClose, onSubmitted }: Props) {
  const [rating, setRating] = useState(0);
  const [aspects, setAspects] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setError("");
    if (rating < 1) return setError("Please choose an overall rating.");
    if (comment.trim().length < 10) return setError("Please write at least 10 characters.");
    setSaving(true);
    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: bookingRef, rating, ...aspects, comment: comment.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Your review could not be saved. Please try again.");
        return;
      }
      onSubmitted(rating);
    } catch {
      setError("Network problem. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="review-title">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="review-title" className="text-xl font-serif font-bold text-brand">How was your stay?</h2>
            <p className="text-xs text-muted mt-1">{stayName}</p>
          </div>
          <button type="button" onClick={onClose} className="w-9 h-9 rounded-full hover:bg-sand text-brand" aria-label="Close">
            <span aria-hidden="true">&times;</span>
          </button>
        </div>

        <div className="mt-5">
          <div className="text-xs font-bold text-brand mb-1.5">Overall</div>
          <Stars value={rating} onChange={setRating} label="Overall rating" size="w-8 h-8" />
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ASPECTS.map((a) => (
            <div key={a.key}>
              <div className="text-xs text-muted mb-1">{a.label} (optional)</div>
              <Stars value={aspects[a.key] || 0} onChange={(n) => setAspects((p) => ({ ...p, [a.key]: n }))} label={a.label} size="w-5 h-5" />
            </div>
          ))}
        </div>

        <label className="block mt-5">
          <span className="text-xs font-bold text-brand">Your review</span>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value.slice(0, 2000))}
            rows={5}
            placeholder="What did you like? Anything the host could improve?"
            className="mt-1.5 w-full rounded-xl border border-line p-3 text-sm focus:outline-none focus:border-brand"
          />
          <span className="block text-right text-2xs text-subtle">{comment.length}/2000</span>
        </label>

        <p className="text-2xs text-subtle mt-1">Reviews are checked by our team before they appear on the stay page.</p>

        {error && (
          <div role="alert" className="mt-3 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl">
            {error}
          </div>
        )}

        <div className="mt-5 flex gap-3">
          <button type="button" onClick={onClose} className="btn btn-secondary btn-md flex-1">
            Later
          </button>
          <button type="button" onClick={submit} disabled={saving} className="btn btn-primary btn-md flex-1 disabled:opacity-60">
            {saving ? "Saving..." : "Submit review"}
          </button>
        </div>
      </div>
    </div>
  );
}
