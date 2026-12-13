import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  parseSearchDates,
  parseSearchGuests,
  nextWeekend,
  safeNextPath,
  postSignInPath,
  addDays,
  MAX_SEARCH_NIGHTS,
} from "@/lib/searchParams";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("search values from the URL", () => {
  const now = new Date(2026, 11, 9, 10, 0, 0); // Wed 9 Dec 2026, local time

  it("accepts only real, future, ordered date ranges", () => {
    expect(parseSearchDates("2026-12-12", "2026-12-14", now)).toEqual({ checkIn: "2026-12-12", checkOut: "2026-12-14" });
    expect(parseSearchDates("2026-12-09", "2026-12-10", now)).not.toBeNull(); // today is fine
    expect(parseSearchDates("2026-12-08", "2026-12-10", now)).toBeNull(); // past
    expect(parseSearchDates("2026-12-12", "2026-12-12", now)).toBeNull(); // zero nights
    expect(parseSearchDates("2026-12-14", "2026-12-12", now)).toBeNull(); // reversed
    expect(parseSearchDates("2026-02-30", "2026-03-02", now)).toBeNull(); // not a real day
    expect(parseSearchDates("Nov 15", "Nov 18", now)).toBeNull(); // the old fake values
    expect(parseSearchDates("2026-12-12", addDays("2026-12-12", MAX_SEARCH_NIGHTS + 1), now)).toBeNull();
    expect(parseSearchDates(null, "2026-12-14", now)).toBeNull();
  });

  it("guests are 1 to 16", () => {
    expect(parseSearchGuests("2")).toBe(2);
    expect(parseSearchGuests("16")).toBe(16);
    for (const bad of ["0", "17", "-1", "2.5", "abc", "", null, "999"]) expect(parseSearchGuests(bad)).toBeNull();
  });

  it("'weekend' means the coming Friday to Sunday", () => {
    expect(nextWeekend(new Date(2026, 11, 9))).toEqual({ checkIn: "2026-12-11", checkOut: "2026-12-13" }); // Wed
    expect(nextWeekend(new Date(2026, 11, 11))).toEqual({ checkIn: "2026-12-18", checkOut: "2026-12-20" }); // Fri
    expect(nextWeekend(new Date(2026, 11, 12))).toEqual({ checkIn: "2026-12-18", checkOut: "2026-12-20" }); // Sat
    expect(nextWeekend(new Date(2026, 11, 13))).toEqual({ checkIn: "2026-12-18", checkOut: "2026-12-20" }); // Sun
  });

  it("after sign-in, hosts with nowhere specific to go land on their dashboard", () => {
    expect(postSignInPath("host", "/")).toBe("/host/dashboard");
    expect(postSignInPath("host", "/trips")).toBe("/trips");
    expect(postSignInPath("guest", "/")).toBe("/");
    expect(postSignInPath("guest", "/trips")).toBe("/trips");
  });

  it("after sign-in, only same-site non-admin paths are followed", () => {
    expect(safeNextPath("/trips")).toBe("/trips");
    expect(safeNextPath("/support/SUP-ABCD2345")).toBe("/support/SUP-ABCD2345");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "/admin",
      "/admin/team",
      "/api/auth/me",
      "/login?next=/trips",
      "",
      null,
      "trips",
    ]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });
});

describe("landing page", () => {
  it("the hero does not clip its search popups", () => {
    const hero = read("src/components/Hero.tsx");
    expect(hero).not.toMatch(/<section className="[^"]*overflow-hidden/);
    expect(hero).not.toContain('"Nov 15"');
    expect(hero).not.toMatch(/count: "\d+ stays"/);
    expect(hero).toContain("min={today}");
  });

  it("search sends dates and guests, and the featured row starts with every stay type", () => {
    const page = read("src/app/page.tsx");
    expect(page).toContain('query.set("checkIn"');
    expect(page).toContain('query.set("guests"');
    expect(page).toContain('useState("all")');
  });

  it("footer categories use the real category ids", () => {
    const footer = read("src/components/Footer.tsx");
    for (const bad of ["category=heritage\"", "category=nature", "category=beach\"", "farm-plantations", "heritage-lodges", "Manali", "Rishikesh"]) {
      expect(footer).not.toContain(bad);
    }
  });

  it("no placeholder 'Experiences' link in the navbar", () => {
    expect(read("src/components/Navbar.tsx")).not.toContain("nav.experiences");
  });

  it("guests have a real /login page that uses the shared form", () => {
    const login = read("src/app/login/page.tsx");
    expect(login).toContain("GuestSignInForm");
    expect(login).toContain("safeNextPath");
    expect(read("src/components/Modals.tsx")).toContain("<GuestSignInForm");
  });
});

describe("sign-in state comes only from the server", () => {
  const files = walk(path.join(process.cwd(), "src"));

  it("no client code stores the guest profile in localStorage", () => {
    for (const f of files) {
      expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/setItem\(\s*["']payana_guest_user["']/);
    }
  });

  it("no personal email address is baked into browser code", () => {
    // Anything in a "use client" file ships to every visitor. Roles come from the server session.
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      if (!/^\s*["']use client["']/.test(src)) continue;
      expect(src, f).not.toMatch(/@gmail\.com/i);
    }
  });
});
