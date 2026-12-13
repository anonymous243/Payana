"use client";

import React, { useState, useEffect } from "react";
import {
  TrendingUpIcon,
  CalendarIcon,
  ShieldCheckIcon,
  SparklesIcon,
  MapPinIcon,
  CheckCircle2Icon,
} from "@/components/icons";

interface DestinationYield {
  destination: string;
  state: string;
  adr: number;
  revpar: number;
  occupancy: number;
  totalNights: number;
  bookingsCount: number;
  revenueInr: number;
}

interface LeadTimeBucket {
  range: string;
  percentage: number;
  count: number;
  color: string;
}

interface StateCancellation {
  state: string;
  totalBookings: number;
  cancelledBookings: number;
  cancellationRate: number;
}

export default function AdminAnalyticsPage() {
  const [timeRange, setTimeRange] = useState<"30d" | "festive" | "fy">("30d");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [destinationYields, setDestinationYields] = useState<DestinationYield[]>([]);
  const [leadTimeBuckets, setLeadTimeBuckets] = useState<LeadTimeBucket[]>([]);
  const [stateCancellations, setStateCancellations] = useState<StateCancellation[]>([]);
  const [summary, setSummary] = useState({
    adr: 0,
    revpar: 0,
    occupancy: 0,
    avgLeadDays: 0,
    totalBookings: 0,
    confirmedBookings: 0,
    cancelledBookings: 0,
    totalNights: 0,
    totalGmvInr: 0,
    cancellationRate: 0,
    totalProperties: 0,
  });

  useEffect(() => {
    let cancelled = false;
    async function loadAnalytics() {
      setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/admin/analytics?range=${timeRange}`, {
          credentials: "include",
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || "Failed to load analytics.");
        }
        if (!cancelled) {
          if (data.summary) setSummary(data.summary);
          setDestinationYields(Array.isArray(data.destinationYields) ? data.destinationYields : []);
          setLeadTimeBuckets(Array.isArray(data.leadTimeBuckets) ? data.leadTimeBuckets : []);
          setStateCancellations(Array.isArray(data.stateCancellations) ? data.stateCancellations : []);
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Failed to load live analytics.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadAnalytics();
    return () => {
      cancelled = true;
    };
  }, [timeRange]);

  return (
    <div className="space-y-6">
      {/* HEADER SECTION */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold tracking-widest text-accent-soft uppercase mb-1">
            <TrendingUpIcon className="w-4 h-4" />
            Performance &amp; Earnings Insights
          </div>
          <h1 className="text-2xl lg:text-3xl font-serif font-bold text-brand">
            Performance Analytics
          </h1>
          <p className="text-xs lg:text-sm text-gray-600 mt-1">
            Live ADR, RevPAR, occupancy, booking lead times, and cancellation rates from PostgreSQL.
          </p>
        </div>

        {/* TIME RANGE SELECTOR */}
        <div className="flex items-center bg-white border border-line p-1.5 rounded-2xl shadow-xs">
          {[
            { id: "30d", label: "Last 30 Days" },
            { id: "festive", label: "Last 90 Days" },
            { id: "fy", label: "Last 365 Days" },
          ].map((opt) => (
            <button
              key={opt.id}
              onClick={() => setTimeRange(opt.id as "30d" | "festive" | "fy")}
              className={`text-xs px-3 py-1.5 rounded-xl font-bold transition-all ${
                timeRange === opt.id
                  ? "bg-brand text-white shadow-xs"
                  : "text-gray-600 hover:text-gray-900"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
          {error}
        </div>
      )}

      {/* 4 PRIMARY HOSPITALITY YIELD KPI CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-line p-5 rounded-2xl shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-gray-500 text-xs font-bold uppercase tracking-wider">
              <span>Average Daily Rate (ADR)</span>
              <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-md text-[11px]">
                {summary.confirmedBookings} stays
              </span>
            </div>
            <div className="text-3xl font-serif font-bold text-brand mt-2">
              {loading ? "—" : `₹${summary.adr.toLocaleString("en-IN")}`}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Average booking revenue per night across confirmed stays.
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
            <span className="text-gray-500">Total GMV</span>
            <span className="text-brand font-bold">₹{summary.totalGmvInr.toLocaleString("en-IN")}</span>
          </div>
        </div>

        <div className="bg-white border border-line p-5 rounded-2xl shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-gray-500 text-xs font-bold uppercase tracking-wider">
              <span>RevPAR</span>
              <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-md text-[11px]">
                {summary.totalProperties} properties
              </span>
            </div>
            <div className="text-3xl font-serif font-bold text-brand mt-2">
              {loading ? "—" : `₹${summary.revpar.toLocaleString("en-IN")}`}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Revenue per available property-night in the selected window.
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
            <span className="text-gray-500">Booked Nights</span>
            <span className="text-brand font-bold">{summary.totalNights} nights</span>
          </div>
        </div>

        <div className="bg-white border border-line p-5 rounded-2xl shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-gray-500 text-xs font-bold uppercase tracking-wider">
              <span>Occupancy Rate</span>
              <span className="text-amber-700 font-bold bg-amber-50 px-2 py-0.5 rounded-md flex items-center gap-0.5 text-[11px]">
                <SparklesIcon className="w-3 h-3 text-accent-soft" /> Live
              </span>
            </div>
            <div className="text-3xl font-serif font-bold text-brand mt-2">
              {loading ? "—" : `${summary.occupancy}%`}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Confirmed room-nights divided by total property capacity nights.
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
            <span className="text-gray-500">Cancellation Rate</span>
            <span className="text-emerald-800 font-bold">{summary.cancellationRate}%</span>
          </div>
        </div>

        <div className="bg-white border border-line p-5 rounded-2xl shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-gray-500 text-xs font-bold uppercase tracking-wider">
              <span>Avg Booking Lead Time</span>
              <span className="text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded-md text-[11px]">
                {summary.totalBookings} total
              </span>
            </div>
            <div className="text-3xl font-serif font-bold text-brand mt-2">
              {loading ? "—" : `${summary.avgLeadDays} Days`}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Average days between booking creation and guest check-in date.
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
            <span className="text-gray-500">Cancelled</span>
            <span className="text-gray-800 font-bold">{summary.cancelledBookings}</span>
          </div>
        </div>
      </div>

      {/* DESTINATION YIELD TABLE */}
      <div className="bg-white border border-line rounded-2xl shadow-xs overflow-hidden">
        <div className="p-5 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 className="font-serif font-bold text-lg text-brand">
              Destination Yield Breakdown
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Aggregated from live properties and confirmed bookings per city.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-sand text-[11px] font-bold uppercase tracking-wider text-gray-500 border-b border-gray-200">
                <th className="px-5 py-3.5">Destination</th>
                <th className="px-5 py-3.5">ADR</th>
                <th className="px-5 py-3.5">RevPAR</th>
                <th className="px-5 py-3.5">Occupancy</th>
                <th className="px-5 py-3.5">Nights</th>
                <th className="px-5 py-3.5 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {destinationYields.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-gray-500">
                    {loading ? "Loading destination yields..." : "No properties or bookings recorded yet."}
                  </td>
                </tr>
              ) : (
                destinationYields.map((item) => (
                  <tr key={`${item.destination}-${item.state}`} className="hover:bg-gray-50/70">
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2 font-bold text-brand text-sm">
                        <MapPinIcon className="w-4 h-4 text-accent-soft" />
                        <span>{item.destination}</span>
                      </div>
                      <div className="text-xs text-gray-500 pl-6">{item.state}</div>
                    </td>
                    <td className="px-5 py-4 font-mono text-sm font-bold text-gray-800">
                      ₹{item.adr.toLocaleString("en-IN")}
                    </td>
                    <td className="px-5 py-4 font-mono text-sm text-gray-700">
                      ₹{item.revpar.toLocaleString("en-IN")}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <div className="w-20 bg-gray-200 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-brand h-2 rounded-full"
                            style={{ width: `${item.occupancy}%` }}
                          />
                        </div>
                        <span className="font-bold text-gray-800 text-sm">{item.occupancy}%</span>
                      </div>
                    </td>
                    <td className="px-5 py-4 font-bold text-gray-700 text-sm">
                      {item.totalNights} nights
                    </td>
                    <td className="px-5 py-4 text-right font-mono font-bold text-emerald-800 text-sm">
                      ₹{item.revenueInr.toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* TWO COLUMN GRID: BOOKING WINDOW & STATE CANCELLATION RATES */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-line p-6 rounded-2xl shadow-xs space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-serif font-bold text-lg text-brand flex items-center gap-2">
              <CalendarIcon className="w-5 h-5 text-accent-soft" />
              Booking Window Curve (Lead Time)
            </h3>
            <span className="text-[11px] font-bold text-gray-500">Live Distribution %</span>
          </div>

          <div className="space-y-4">
            {leadTimeBuckets.map((bucket) => (
              <div key={bucket.range} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-gray-800">{bucket.range}</span>
                  <span className="font-mono font-bold text-brand">
                    {bucket.percentage}% ({bucket.count})
                  </span>
                </div>
                <div className="w-full bg-gray-100 rounded-full h-3 overflow-hidden">
                  <div
                    className={`${bucket.color} h-3 rounded-full transition-all duration-500`}
                    style={{ width: `${bucket.percentage}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-line p-6 rounded-2xl shadow-xs space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-serif font-bold text-lg text-brand flex items-center gap-2">
              <ShieldCheckIcon className="w-5 h-5 text-emerald-700" />
              State Cancellation Breakdown
            </h3>
            <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full">
              Overall: {summary.cancellationRate}%
            </span>
          </div>

          <div className="space-y-3">
            {stateCancellations.length === 0 ? (
              <p className="text-xs text-gray-500 py-4 text-center">
                {loading ? "Loading cancellation breakdown..." : "No bookings recorded in this period."}
              </p>
            ) : (
              stateCancellations.map((item) => (
                <div
                  key={item.state}
                  className="bg-sand border border-gray-200 p-3.5 rounded-xl flex items-center justify-between"
                >
                  <div>
                    <div className="font-bold text-gray-900 text-xs">{item.state}</div>
                    <div className="text-[11px] text-gray-500">
                      {item.cancelledBookings} cancelled of {item.totalBookings} bookings
                    </div>
                  </div>
                  <span className="font-mono font-bold text-emerald-800 text-xs">
                    {item.cancellationRate}%
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-xl text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2Icon className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              All cancellation metrics are computed directly from PostgreSQL booking records.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
