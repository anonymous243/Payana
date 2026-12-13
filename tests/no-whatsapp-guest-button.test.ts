import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

/**
 * Hosts contact guests through Payana messages, not a WhatsApp link that hands them the
 * guest's phone number (owner decision, December 2026).
 */
describe("host bookings: no WhatsApp guest button", () => {
  it("BookingsTab has no wa.me link to the guest's phone", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/host/dashboard/_components/BookingsTab.tsx"), "utf8");
    expect(src).not.toMatch(/wa\.me/);
    expect(src).not.toMatch(/WhatsApp guest/i);
    expect(src).toContain("Message guest");
  });
});
