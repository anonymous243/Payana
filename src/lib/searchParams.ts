/**
 * Search values that travel in the URL (landing page -> /stays -> /stays/[id]).
 * Everything coming from the URL is untrusted: invalid values are dropped, never "fixed up".
 * Dates are local calendar days in YYYY-MM-DD.
 */

export const MAX_SEARCH_GUESTS = 16;
export const MAX_SEARCH_NIGHTS = 30;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function toIsoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(isoDay: string, days: number): string {
  const d = new Date(`${isoDay}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toIsoDay(d);
}

export function todayIso(now: Date = new Date()): string {
  return toIsoDay(now);
}

function isRealDay(v: string): boolean {
  if (!ISO_DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00`);
  return !Number.isNaN(d.getTime()) && toIsoDay(d) === v;
}

/** Both dates valid, check-in today or later, check-out after check-in, at most MAX_SEARCH_NIGHTS. */
export function parseSearchDates(
  checkIn: string | null | undefined,
  checkOut: string | null | undefined,
  now: Date = new Date()
): { checkIn: string; checkOut: string } | null {
  if (!checkIn || !checkOut || !isRealDay(checkIn) || !isRealDay(checkOut)) return null;
  if (checkIn < todayIso(now)) return null;
  if (checkOut <= checkIn) return null;
  if (checkOut > addDays(checkIn, MAX_SEARCH_NIGHTS)) return null;
  return { checkIn, checkOut };
}

export function parseSearchGuests(v: string | null | undefined): number | null {
  if (!v || !/^\d{1,2}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= MAX_SEARCH_GUESTS ? n : null;
}

/** The coming Friday -> Sunday (if today is Friday or Saturday, the next one). */
export function nextWeekend(now: Date = new Date()): { checkIn: string; checkOut: string } {
  const day = now.getDay(); // 0 Sun .. 6 Sat
  const ahead = day === 5 ? 7 : (5 - day + 7) % 7;
  const friday = addDays(todayIso(now), ahead);
  return { checkIn: friday, checkOut: addDays(friday, 2) };
}

/** Short label for a YYYY-MM-DD day, e.g. "12 Dec". */
export function shortDayLabel(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/**
 * After sign-in: hosts with no specific page to return to (home or nothing) go to their
 * dashboard; everyone else goes back to where they came from.
 */
export function postSignInPath(role: string, next: string): string {
  return role === "host" && (next === "/" || next === "") ? "/host/dashboard" : next;
}

/**
 * Where to go after sign-in. Only same-site paths; never another origin ("//evil", "/\\evil",
 * "https://..."), and never the admin area or the login page itself.
 */
export function safeNextPath(v: string | null | undefined): string {
  if (!v || typeof v !== "string" || v.length > 300) return "/";
  if (!v.startsWith("/") || v.startsWith("//") || v.includes("\\") || /[\u0000-\u001f]/.test(v)) return "/";
  if (/^\/(admin|api|login)(\/|\?|#|$)/i.test(v)) return "/";
  return v;
}
