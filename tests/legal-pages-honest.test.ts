import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const read = (f: string) => fs.readFileSync(path.join(path.resolve(__dirname, ".."), f), "utf8");

// Promises the product does not keep must not reappear on guest-facing legal/checkout pages.
const FORBIDDEN = [
  /24\/7/i,
  /escrow/i,
  /256-?bit/i,
  /₹1,000 penalty/i,
  /never on full room tariff/i,
  /Extenuating Weather/i,
  /TLS 1\.3/i,
  /Zero-Chore Terms/i,
  /DPDP Privacy Policy/i,
];

describe("Terms, Privacy and checkout make only true claims", () => {
  for (const f of ["src/app/terms/page.tsx", "src/app/privacy/page.tsx", "src/app/checkout/page.tsx"]) {
    it(f, () => {
      const src = read(f);
      for (const re of FORBIDDEN) expect(src, `${f} matches ${re}`).not.toMatch(re);
    });
  }

  it("terms describe the real payout rule and cancellation snapshot", () => {
    const src = read("src/app/terms/page.tsx");
    expect(src).toContain("24 hours after the host marks the guest as checked in");
    expect(src).toContain("is saved with");
    expect(src).toContain("TODO(counsel)");
  });

  it("privacy does not claim guest contact details are encrypted", () => {
    const src = read("src/app/privacy/page.tsx");
    expect(src).not.toMatch(/phone numbers, email addresses[^.]*encrypted/i);
    expect(src).toContain("Host PAN and bank details are stored encrypted.");
  });
});
