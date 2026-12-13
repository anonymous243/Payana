"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";

/** Admin listing review page: photos, details, rooms, host, and approve / request changes / reject. */

type Listing = {
  id: string;
  title: string;
  category: string | null;
  city: string | null;
  state: string | null;
  status: string | null;
  bucket: "pending" | "active" | "other";
  nightlyPrice: number | null;
  maxGuests: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  host: { id: string | null; name: string | null; email: string | null; kycStatus: string | null; accountStatus: string | null };
  description: string;
  spaceType: string | null;
  inventoryModel: string | null;
  address: string;
  cleaningFee: number | null;
  bedrooms: number | null;
  beds: number | null;
  bathrooms: number | null;
  amenities: string[];
  checkInTime: string | null;
  checkOutTime: string | null;
  hasCancellationPolicy: boolean;
  listedElsewhere: boolean | null;
  otherListingUrls: string[];
  otherListingsCheckedAt: string | null;
  otherListingsCheckedBy: string | null;
  gallery: string[];
  roomTypes: { id: string; name: string; description: string; maxOccupancy: number | null; units: number | null; basePrice: number | null; active: boolean }[];
};

const rupees = (v: number | null) => (v == null ? "—" : `₹${v.toLocaleString("en-IN")}`);
const when = (v: string | null) =>
  v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-line rounded-2xl p-5">
      <h2 className="text-xs font-bold uppercase tracking-wider text-brand/60 mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 border-b border-sand last:border-0 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right text-brand font-medium break-words">{value ?? "—"}</span>
    </div>
  );
}

export default function AdminStayDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState(0);
  const [notes, setNotes] = useState("");
  const [checkedOtherSites, setCheckedOtherSites] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/admin/properties/${encodeURIComponent(id)}`, { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load the listing.");
      setListing(data.property);
    } catch (err: any) {
      setError(err.message || "Could not load the listing.");
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const setStatus = async (status: "Active" | "Under Review" | "Rejected" | "Snoozed", confirmText: string) => {
    if ((status === "Under Review" || status === "Rejected") && !notes.trim()) {
      setMessage({ tone: "err", text: "Write a reason first (what to fix, or why it was rejected)." });
      return;
    }
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/properties/${encodeURIComponent(id)}/status`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          adminNotes: notes.trim() || undefined,
          otherListingsChecked: status === "Active" ? checkedOtherSites : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not update the listing.");
      setMessage({ tone: "ok", text: `Listing is now ${data.status}.` });
      setNotes("");
      load();
    } catch (err: any) {
      setMessage({ tone: "err", text: err.message || "Could not update the listing." });
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <div className="space-y-4">
        <Link href="/admin/stays" className="text-xs font-semibold text-accent hover:underline">
          ← Back to stays
        </Link>
        <p className="p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</p>
      </div>
    );
  }
  if (!listing) return <p className="text-sm text-brand/60">Loading listing…</p>;

  const suspended = String(listing.status || "").toLowerCase() === "suspended";
  const kycOk = String(listing.host.kycStatus || "").toUpperCase() === "APPROVED";
  const current = listing.gallery[photo] || null;

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/stays" className="text-xs font-semibold text-accent hover:underline">
            ← Back to stays
          </Link>
          <h1 className="text-2xl font-serif font-bold text-brand mt-1">{listing.title || "Untitled listing"}</h1>
          <p className="text-xs text-brand/60">
            {[listing.city, listing.state].filter(Boolean).join(", ") || "No location"} · Submitted {when(listing.createdAt)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-full text-xs font-bold border bg-sand border-line text-brand">
            {listing.status || "—"}
          </span>
          {listing.bucket === "active" && (
            <a
              href={`/stays/${listing.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-accent hover:underline"
            >
              View public page ↗
            </a>
          )}
        </div>
      </div>

      <Card title={`Photos (${listing.gallery.length})`}>
        {listing.gallery.length === 0 ? (
          <p className="text-sm text-amber-800">No photos uploaded. Ask the host to add photos before approving.</p>
        ) : (
          <div className="space-y-3">
            {current && (
               
              <img loading="lazy" decoding="async" src={current} alt={`${listing.title} photo ${photo + 1}`} className="w-full max-h-[480px] object-contain rounded-xl bg-sand" />
            )}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {listing.gallery.map((url, i) => (
                <button
                  key={url + i}
                  onClick={() => setPhoto(i)}
                  className={`shrink-0 rounded-lg overflow-hidden border-2 ${i === photo ? "border-accent" : "border-transparent"}`}
                >
                  { }
                  <img loading="lazy" decoding="async" src={url} alt={`Thumbnail ${i + 1}`} className="w-20 h-14 object-cover" />
                </button>
              ))}
            </div>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card title="Listing">
          <Row label="Type" value={[listing.category, listing.spaceType].filter(Boolean).join(" · ") || "—"} />
          <Row label="Inventory" value={listing.inventoryModel === "ROOM_BASED" ? "Room types" : "Entire property"} />
          <Row label="Nightly price" value={rupees(listing.nightlyPrice)} />
          <Row label="Cleaning fee" value={rupees(listing.cleaningFee)} />
          <Row label="Max guests" value={listing.maxGuests} />
          <Row label="Bedrooms / beds / baths" value={`${listing.bedrooms ?? "—"} / ${listing.beds ?? "—"} / ${listing.bathrooms ?? "—"}`} />
          <Row label="Check-in / out" value={`${listing.checkInTime || "—"} / ${listing.checkOutTime || "—"}`} />
          <Row label="Cancellation policy" value={listing.hasCancellationPolicy ? "Set" : "Not set"} />
          <Row label="Address" value={listing.address || "—"} />
        </Card>

        <Card title="Host">
          <Row label="Name" value={listing.host.name} />
          <Row label="Email" value={listing.host.email} />
          <Row
            label="KYC"
            value={<span className={kycOk ? "text-emerald-700" : "text-amber-700"}>{listing.host.kycStatus || "Not submitted"}</span>}
          />
          <Row label="Account" value={listing.host.accountStatus || "ACTIVE"} />
          <Row
            label="On other sites"
            value={
              listing.listedElsewhere == null ? (
                <span className="text-amber-700">Not asked (older listing)</span>
              ) : listing.listedElsewhere ? (
                <span className="text-amber-700 font-bold">Yes: double-booking risk</span>
              ) : (
                "No (host says Payana only)"
              )
            }
          />
          {listing.otherListingUrls.length > 0 && (
            <ul className="pt-1 space-y-1 text-xs">
              {listing.otherListingUrls.map((u) => (
                <li key={u} className="truncate">
                  <a href={u} target="_blank" rel="noopener noreferrer nofollow" className="text-accent hover:underline">
                    {u}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <div className="pt-3 flex gap-3 text-xs font-semibold">
            <Link href="/admin/kyc" className="text-accent hover:underline">
              Open KYC queue →
            </Link>
            <Link href="/admin/users" className="text-accent hover:underline">
              Open users →
            </Link>
          </div>
        </Card>
      </div>

      <Card title="Description">
        <p className="text-sm text-brand/80 whitespace-pre-line">{listing.description || "No description."}</p>
        {listing.amenities.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {listing.amenities.map((a) => (
              <span key={a} className="text-[11px] px-2 py-0.5 rounded-md bg-sand border border-line text-brand">
                {a}
              </span>
            ))}
          </div>
        )}
      </Card>

      {listing.roomTypes.length > 0 && (
        <Card title="Room types">
          <div className="space-y-2">
            {listing.roomTypes.map((r) => (
              <div key={r.id} className="flex justify-between gap-4 text-sm border-b border-sand last:border-0 py-1.5">
                <span className="text-brand font-medium">
                  {r.name} <span className="text-xs text-brand/50">({r.units ?? "—"} units, up to {r.maxOccupancy ?? "—"})</span>
                </span>
                <span className="text-brand">
                  {rupees(r.basePrice)} {r.active ? "" : <span className="text-xs text-amber-700">(inactive)</span>}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Decision">
        {message && (
          <p
            className={`mb-3 p-2 rounded-lg border text-xs ${
              message.tone === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"
            }`}
          >
            {message.text}
          </p>
        )}
        {suspended ? (
          <p className="text-sm text-brand/70">
            This listing is suspended with its host. Reinstate the host from the Users page to restore it.
          </p>
        ) : (
          <div className="space-y-3">
            {!kycOk && (
              <p className="text-xs p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                The host&apos;s KYC is not approved yet. Check it in the KYC queue before publishing.
              </p>
            )}
            {listing.bucket !== "active" &&
              (listing.otherListingsCheckedAt ? (
                <p className="text-xs text-brand/70">
                  Other sites checked {when(listing.otherListingsCheckedAt)} by {listing.otherListingsCheckedBy || "an admin"}.
                </p>
              ) : (
                <label className="flex items-start gap-2 text-xs p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  <input
                    type="checkbox"
                    checked={checkedOtherSites}
                    onChange={(e) => setCheckedOtherSites(e.target.checked)}
                    className="mt-0.5 w-4 h-4"
                  />
                  <span>
                    I searched Airbnb, Booking.com and MakeMyTrip for this property.
                    {listing.listedElsewhere
                      ? " It is listed elsewhere: the host must block every outside booking in the Payana calendar."
                      : " If it is listed there, ask the host before publishing."}
                  </span>
                </label>
              ))}
            <label className="block text-xs font-bold text-brand">
              Reason (saved in the audit log; needed for “Request changes” and “Reject”)
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                maxLength={1000}
                className="mt-1 w-full px-3 py-2 rounded-xl border border-line bg-white text-sm font-normal"
                placeholder="e.g. Please add photos of the bathroom and the entrance."
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {listing.bucket !== "active" && (
                <button
                  disabled={busy || (!listing.otherListingsCheckedAt && !checkedOtherSites)}
                  onClick={() => setStatus("Active", `Publish "${listing.title}" on payana.in?`)}
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-50"
                >
                  Approve &amp; publish
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => setStatus("Under Review", "Send this listing back to the host for changes?")}
                className="px-4 py-2 rounded-xl bg-white border border-amber-300 text-amber-900 hover:bg-amber-50 text-xs font-bold disabled:opacity-50"
              >
                Request changes
              </button>
              {listing.bucket === "active" && (
                <button
                  disabled={busy}
                  onClick={() => setStatus("Snoozed", "Hide this listing from guests for now?")}
                  className="px-4 py-2 rounded-xl bg-white border border-line text-brand hover:bg-sand text-xs font-bold disabled:opacity-50"
                >
                  Snooze (hide)
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => setStatus("Rejected", `Reject "${listing.title}"? It will not be published.`)}
                className="px-4 py-2 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold disabled:opacity-50"
              >
                Reject
              </button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
