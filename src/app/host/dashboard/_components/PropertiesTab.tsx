"use client";

import Link from "next/link";
import { useDashboard } from "../_lib/context";

/** Real listing status (properties.status) as the host should read it. */
function listingStatus(status: string): { label: string; className: string; live: boolean } {
  const s = String(status || "").toUpperCase();
  if (s === "ACTIVE" || s === "PUBLISHED") return { label: "Live", className: "text-success", live: true };
  if (s === "PENDING_REVIEW" || s === "UNDER REVIEW") return { label: "Under review", className: "text-accent-ink", live: false };
  if (s === "SNOOZED") return { label: "Paused", className: "text-muted", live: false };
  if (s === "REJECTED") return { label: "Changes needed", className: "text-danger", live: false };
  if (s === "SUSPENDED") return { label: "Paused by Payana", className: "text-danger", live: false };
  return { label: status || "Draft", className: "text-muted", live: false };
}

export function PropertiesTab() {
  const {
    properties,
  } = useDashboard();

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {properties.length === 0 && (
        <div className="bg-white rounded-3xl p-8 border border-line text-center space-y-3">
          <p className="text-sm font-semibold text-brand">You have no listings yet.</p>
          <Link href="/host/onboard" className="btn btn-primary btn-md">
            Add your first stay
          </Link>
        </div>
      )}

      {/* Your listings */}
      {properties.map((prop) => (
        <div
          key={prop.id}
          className="bg-white rounded-3xl p-6 border border-line shadow-xs flex flex-col sm:flex-row gap-6 items-center"
        >
          {prop.coverPhoto ? (
            <img loading="lazy" decoding="async" src={prop.coverPhoto} alt={prop.title} className="w-full sm:w-60 h-44 rounded-2xl object-cover shrink-0" />
          ) : (
            <div className="w-full sm:w-60 h-44 rounded-2xl bg-sand-deep shrink-0 flex items-center justify-center text-xs text-muted">No photo yet</div>
          )}
          <div className="flex-1 space-y-3">
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-0.5 rounded-full bg-brand text-accent-soft text-2xs font-bold uppercase tracking-wider">
                {prop.category}
              </span>
              <div className="flex items-center gap-2">
                {prop.wifiSpeed?.downloadMbps ? (
                  <span className="text-2xs font-bold bg-sand-deep text-brand px-2 py-0.5 rounded-full">
                    Wi-Fi {prop.wifiSpeed.downloadMbps} Mbps
                  </span>
                ) : null}
                <span className={`text-xs font-bold ${listingStatus(prop.status).className}`}>
                  {listingStatus(prop.status).label}
                </span>
              </div>
            </div>
            <h3 className="text-lg font-serif font-bold text-brand">{prop.title}</h3>
            <p className="text-xs text-muted">
              {prop.city}, {prop.state} ·{" "}
              {prop.rentalType === "rooms" && prop.rooms
                ? `${prop.rooms.length} Private Rooms (${prop.rooms.map((r: any) => r.name).slice(0, 2).join(", ")}${prop.rooms.length > 2 ? "..." : ""})`
                : prop.bedrooms
                ? `${prop.bedrooms} ${Number(prop.bedrooms) === 1 ? "bedroom" : "bedrooms"} · Entire place`
                : "Entire place"}
            </p>
            <div className="flex items-center justify-between pt-2 border-t border-[#eee]">
              <span className="font-bold text-sm">₹{Number(prop.nightlyPrice).toLocaleString("en-IN")} / night</span>
              {listingStatus(prop.status).live ? (
                <Link href={`/stays/${prop.id}`} className="text-xs font-bold text-brand underline">
                  View on Payana
                </Link>
              ) : (
                <span className="text-xs text-muted">Visible to guests once approved</span>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
