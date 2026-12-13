"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays, todayIso } from "@/lib/searchParams";

interface Props {
  stayId: string;
  checkIn: string;
  checkOut: string;
  onChange: (checkIn: string, checkOut: string) => void;
}

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS_SHOWN = 2;
const MAX_NIGHTS = 30;

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}
function addMonths(isoMonthStart: string, n: number): string {
  const d = new Date(`${isoMonthStart}T00:00:00`);
  d.setMonth(d.getMonth() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}
function monthLabel(isoMonthStart: string): string {
  return new Date(`${isoMonthStart}T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}
function daysInMonth(isoMonthStart: string): number {
  const d = new Date(`${isoMonthStart}T00:00:00`);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}
/** Monday = 0 ... Sunday = 6 */
function weekdayIndex(iso: string): number {
  return (new Date(`${iso}T00:00:00`).getDay() + 6) % 7;
}

/**
 * Two-month calendar with booked nights crossed out. Click a check-in day, then a check-out day.
 * A stay cannot span a booked night; a booked night can still be the check-out day.
 * Display only: checkout re-checks availability on the server.
 */
export function StayAvailabilityCalendar({ stayId, checkIn, checkOut, onChange }: Props) {
  const today = todayIso();
  const [firstMonth, setFirstMonth] = useState(() => monthStart(checkIn && checkIn >= today ? checkIn : today));
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<"loading" | "ok" | "failed">("loading");
  const [pickingStart, setPickingStart] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const from = firstMonth < today ? today : firstMonth;
  useEffect(() => {
    let active = true;
    setStatus("loading");
    const end = addMonths(firstMonth, MONTHS_SHOWN);
    const days = Math.max(1, Math.round((new Date(`${end}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000));
    fetch(`/api/stays/${encodeURIComponent(stayId)}/calendar?from=${from}&days=${days}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("calendar"))))
      .then((data) => {
        if (!active) return;
        setUnavailable(new Set(Array.isArray(data.unavailable) ? data.unavailable : []));
        setStatus("ok");
      })
      .catch(() => {
        if (active) setStatus("failed");
      });
    return () => {
      active = false;
    };
  }, [stayId, firstMonth, from]);

  const months = useMemo(() => Array.from({ length: MONTHS_SHOWN }, (_, i) => addMonths(firstMonth, i)), [firstMonth]);

  const rangeHasBookedNight = (start: string, end: string) => {
    for (let d = start; d < end; d = addDays(d, 1)) if (unavailable.has(d)) return true;
    return false;
  };

  const pick = (day: string) => {
    setMessage("");
    if (!pickingStart) {
      if (unavailable.has(day)) {
        setMessage("That night is already booked.");
        return;
      }
      setPickingStart(day);
      return;
    }
    if (day <= pickingStart) {
      if (unavailable.has(day)) {
        setMessage("That night is already booked.");
        return;
      }
      setPickingStart(day);
      return;
    }
    if (day > addDays(pickingStart, MAX_NIGHTS)) {
      setMessage(`Stays can be up to ${MAX_NIGHTS} nights.`);
      return;
    }
    if (rangeHasBookedNight(pickingStart, day)) {
      setMessage("Some nights in between are already booked. Pick other dates.");
      return;
    }
    onChange(pickingStart, day);
    setPickingStart(null);
  };

  const selStart = pickingStart ?? checkIn;
  const selEnd = pickingStart ? "" : checkOut;
  const canGoBack = firstMonth > monthStart(today);

  return (
    <div className="rounded-2xl border border-line bg-white p-4 sm:p-5">
      <div className="flex items-center justify-between mb-3">
        <button
          type="button"
          onClick={() => setFirstMonth(addMonths(firstMonth, -1))}
          disabled={!canGoBack}
          className="w-9 h-9 rounded-full hover:bg-sand disabled:opacity-30 disabled:cursor-not-allowed text-brand"
          aria-label="Previous month"
        >
          ‹
        </button>
        <p className="text-xs text-muted" aria-live="polite">
          {pickingStart ? "Now pick your check-out day" : status === "failed" ? "Could not load booked dates" : "Pick check-in, then check-out"}
        </p>
        <button
          type="button"
          onClick={() => setFirstMonth(addMonths(firstMonth, 1))}
          disabled={firstMonth >= addMonths(monthStart(today), 11)}
          className="w-9 h-9 rounded-full hover:bg-sand disabled:opacity-30 disabled:cursor-not-allowed text-brand"
          aria-label="Next month"
        >
          ›
        </button>
      </div>

      <div className={`grid gap-6 sm:grid-cols-2 ${status === "loading" ? "opacity-60" : ""}`} aria-busy={status === "loading"}>
        {months.map((m) => {
          const count = daysInMonth(m);
          const lead = weekdayIndex(m);
          return (
            <div key={m}>
              <div className="text-sm font-bold text-brand text-center mb-2">{monthLabel(m)}</div>
              <div className="grid grid-cols-7 text-center text-2xs font-semibold text-subtle mb-1">
                {WEEKDAYS.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-y-1 text-center">
                {Array.from({ length: lead }, (_, i) => (
                  <div key={`b${i}`} />
                ))}
                {Array.from({ length: count }, (_, i) => {
                  const day = `${m.slice(0, 8)}${String(i + 1).padStart(2, "0")}`;
                  const past = day < today;
                  const booked = unavailable.has(day);
                  const isStart = day === selStart;
                  const isEnd = day === selEnd;
                  const inRange = !!selStart && !!selEnd && day > selStart && day < selEnd;
                  // A booked night may still be a check-out day while choosing the end.
                  const clickable = !past && (!booked || (!!pickingStart && day > pickingStart));
                  return (
                    <button
                      key={day}
                      type="button"
                      disabled={!clickable}
                      onClick={() => pick(day)}
                      aria-label={`${day}${booked ? ", booked" : ""}`}
                      aria-pressed={isStart || isEnd}
                      className={`h-9 text-xs rounded-full transition-colors ${
                        isStart || isEnd
                          ? "bg-brand text-white font-bold"
                          : inRange
                          ? "bg-sand text-brand"
                          : past
                          ? "text-[#c5ccc9]"
                          : booked
                          ? "text-[#a7b1ad] line-through"
                          : "text-brand hover:bg-sand"
                      } ${!clickable ? "cursor-not-allowed" : "cursor-pointer"}`}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 text-2xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="line-through text-[#a7b1ad]">12</span> Booked
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-brand inline-block" /> Your dates
        </span>
        {message && <span className="text-accent-ink font-semibold">{message}</span>}
      </div>
    </div>
  );
}
