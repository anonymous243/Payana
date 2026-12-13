import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { newBookingRef } from "@/lib/bookings/ref";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("booking reference", () => {
  it("is PYN- plus 8 unambiguous characters", () => {
    for (let i = 0; i < 200; i++) {
      expect(newBookingRef()).toMatch(/^PYN-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    }
  });

  it("does not repeat across many draws", () => {
    const seen = new Set(Array.from({ length: 20000 }, () => newBookingRef()));
    expect(seen.size).toBe(20000);
  });

  it("is the only generator (no 5-digit Math.random refs left)", () => {
    for (const f of ["src/lib/bookings/service.ts", "src/app/api/payments/create-order/route.ts", "src/app/checkout/page.tsx"]) {
      expect(read(f)).not.toMatch(/PYN-.{0,10}Math\.random/);
    }
  });
});

describe("DATE columns", () => {
  it("are returned as YYYY-MM-DD strings, not shifted Date objects", () => {
    expect(read("src/lib/db.ts")).toMatch(/setTypeParser\(1082/);
  });
});

describe("checkout shows only server figures", () => {
  const src = read("src/app/checkout/page.tsx");
  it("never prices in the browser or invents a stay or dates", () => {
    expect(src).not.toMatch(/calculateBookingPricing/);
    expect(src).not.toMatch(/"stay-1"/);
    expect(src).not.toMatch(/defaultCI|defaultCO/);
  });
  it("does not show the host payout or a hardcoded tax line to the guest", () => {
    expect(src).not.toMatch(/Host receives/);
    expect(src).not.toMatch(/5% Payana fee \+ 18% GST/);
  });
});

describe("stay page price comes from the server quote", () => {
  const src = read("src/app/stays/[id]/StayDetailClient.tsx");
  it("uses /quote and no browser pricing or invented discount", () => {
    expect(src).toMatch(/\/quote`/);
    expect(src).not.toMatch(/calculateBookingPricing/);
    expect(src).not.toMatch(/0\.08\)/);
    expect(src).not.toMatch(/SAVE 10% ON GUEST FEES|Seasonal Direct Booking Discount|Host keeps 96%/);
  });
});

describe("account page is honest", () => {
  const src = read("src/app/account/page.tsx");
  it("has no fake save, stale localStorage identity, verified badges or admin links", () => {
    expect(src).not.toMatch(/Preferences updated successfully|Save Preferences/);
    expect(src).not.toMatch(/localStorage/);
    expect(src).not.toMatch(/Verified Traveler|Verified Host|DPDP Aligned/);
    expect(src).not.toMatch(/href="\/admin/);
  });
});
