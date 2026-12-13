"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";

/**
 * Admin stays: every host listing from PostgreSQL, grouped by status.
 * Each listing opens its own review page (/admin/stays/[id]) for photos, details and the decision.
 */

type Row = {
  id: string;
  title: string;
  category: string | null;
  city: string | null;
  state: string | null;
  status: string | null;
  nightlyPrice: number | null;
  coverPhoto: string | null;
  photoCount: number;
  listedElsewhere: boolean | null;
  createdAt: string | null;
  host: { name: string | null; email: string | null; kycStatus: string | null };
};

const TABS = [
  { id: "pending", label: "Needs approval" },
  { id: "active", label: "Live" },
  { id: "other", label: "Rejected / hidden" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const day = (v: string | null) =>
  v ? new Date(v).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }) : "—";

export default function AdminStaysPage() {
  const [tab, setTab] = useState<Tab>("pending");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/admin/properties?filter=${tab}`, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not load listings.");
        if (!cancelled) setRows(Array.isArray(data.properties) ? data.properties : []);
      })
      .catch((err) => !cancelled && setError(err.message || "Could not load listings."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const q = search.trim().toLowerCase();
  const shown = q
    ? rows.filter((r) =>
        [r.title, r.city, r.state, r.host.name, r.host.email].some((v) => String(v || "").toLowerCase().includes(q))
      )
    : rows;

  return (
    <div className="space-y-5">
      <div className="bg-white p-6 rounded-2xl border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif font-bold text-brand">Properties &amp; stays</h1>
          <p className="text-xs text-brand/60 mt-1">Open a listing to check its photos, details and host, then approve or send it back.</p>
        </div>
        <div className="flex gap-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold ${
                tab === t.id ? "bg-brand text-white" : "bg-sand text-brand/70 hover:bg-line"
              }`}
            >
              {t.label}
              {tab === t.id && !loading ? ` (${rows.length})` : ""}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-line overflow-hidden">
        <div className="p-4 border-b border-line">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, place or host"
            className="w-full sm:w-80 px-3 py-2 rounded-xl bg-sand border border-line text-xs text-brand focus:outline-none"
          />
        </div>

        {error ? (
          <p className="p-6 text-sm text-red-700">{error}</p>
        ) : loading ? (
          <p className="p-6 text-sm text-brand/60">Loading listings…</p>
        ) : shown.length === 0 ? (
          <p className="p-10 text-center text-sm text-brand/60">
            {tab === "pending" ? "No listings are waiting for approval." : "No listings here."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-sand text-brand/60 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3 px-4">Listing</th>
                  <th className="py-3 px-4">Host</th>
                  <th className="py-3 px-4">Price / night</th>
                  <th className="py-3 px-4">Photos</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-4" />
                </tr>
              </thead>
              <tbody className="divide-y divide-sand">
                {shown.map((r) => (
                  <tr key={r.id} className="hover:bg-sand/60">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        {r.coverPhoto ? (
                           
                          <img loading="lazy" decoding="async" src={r.coverPhoto} alt="" className="w-14 h-10 rounded-lg object-cover bg-sand" />
                        ) : (
                          <div className="w-14 h-10 rounded-lg bg-sand border border-line" />
                        )}
                        <div>
                          <div className="font-bold text-brand max-w-xs truncate">{r.title || "Untitled"}</div>
                          <div className="text-[11px] text-brand/60">
                            {[r.category, [r.city, r.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-brand">{r.host.name || "—"}</div>
                      <div className={`text-[11px] ${String(r.host.kycStatus).toUpperCase() === "APPROVED" ? "text-emerald-700" : "text-amber-700"}`}>
                        KYC: {r.host.kycStatus || "not submitted"}
                      </div>
                      {r.listedElsewhere && (
                        <div className="text-[11px] font-bold text-amber-700">Also on other sites</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-bold text-brand">
                      {r.nightlyPrice == null ? "—" : `₹${r.nightlyPrice.toLocaleString("en-IN")}`}
                    </td>
                    <td className="py-3 px-4 text-brand">{r.photoCount}</td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded-full border border-line bg-sand font-semibold text-brand">
                        {r.status || "—"}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-brand/70">{day(r.createdAt)}</td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        href={`/admin/stays/${r.id}`}
                        className="px-3 py-1.5 rounded-lg bg-brand text-white font-bold hover:bg-brand-hover"
                      >
                        {tab === "pending" ? "Review" : "Open"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
