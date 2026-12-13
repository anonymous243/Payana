import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

/**
 * Design system guard. Colours come from the tokens in globals.css (bg-brand, text-muted,
 * border-line ...). The number of one-off hex colours may only go down: lower the ceilings
 * when you clean up more, never raise them.
 */
const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function files(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) files(rel, out);
    else if (rel.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

const ARBITRARY_HEX = /-\[#[0-9a-fA-F]{6}\]/g;
const all = files("src");
const count = (list: string[]) => list.reduce((n, f) => n + (read(f).match(ARBITRARY_HEX) || []).length, 0);
const distinct = (list: string[]) =>
  new Set(list.flatMap((f) => (read(f).match(ARBITRARY_HEX) || []).map((m) => m.toLowerCase()))).size;

const GUEST_PAGES = [
  "src/app/page.tsx",
  "src/app/stays/page.tsx",
  "src/app/stays/[id]/StayDetailClient.tsx",
  "src/app/checkout/page.tsx",
  "src/app/trips/page.tsx",
  "src/app/wishlist/page.tsx",
  "src/app/account/page.tsx",
  "src/app/privacy/page.tsx",
  "src/app/terms/page.tsx",
  "src/app/why-choose-payana/page.tsx",
  "src/components/FeaturedStays.tsx",
  "src/components/Footer.tsx",
  "src/components/Navbar.tsx",
  "src/components/Modals.tsx",
  "src/components/Hero.tsx",
  "src/components/HostSection.tsx",
];

describe("Design tokens", () => {
  it("globals.css defines the palette", () => {
    const css = read("src/app/globals.css");
    for (const t of ["brand", "brand-hover", "ink", "muted", "subtle", "line", "sand", "canvas", "accent", "success", "danger"]) {
      expect(css).toContain(`--color-${t}:`);
    }
  });

  it("one-off hex colours only go down (was 4,467 uses / 451 colours before tokens)", () => {
    expect(count(all)).toBeLessThanOrEqual(695);
    expect(distinct(all)).toBeLessThanOrEqual(301);
  });

  it("all icons share one line width", () => {
    const icons = read("src/components/icons.tsx");
    const body = icons.slice(icons.indexOf("export function HomestayIcon"));
    const widths = new Set(body.match(/strokeWidth="[0-9.]+"/g) || []);
    expect([...widths]).toEqual(['strokeWidth="1.75"']);
  });

  it("one button and one card style are defined", () => {
    const css = read("src/app/globals.css");
    for (const c of [".btn ", ".btn-primary", ".btn-secondary", ".btn-sm", ".btn-md", ".btn-lg", ".card "]) {
      expect(css).toContain(c);
    }
    expect(css).toContain("--text-2xs:");
  });

  it.each(GUEST_PAGES)("%s uses the fixed scales (no tiny text, no blinking dots, 3 shadow levels)", (f) => {
    const src = read(f);
    expect(src).not.toMatch(/text-\[(9|10)px\]/);
    expect(src).not.toMatch(/animate-(ping|pulse)\b/);
    expect(src).not.toMatch(/\bshadow-(2xs|sm|lg|2xl)\b/);
  });

  it("stay types use the Payana icon set everywhere", () => {
    expect(read("src/components/Hero.tsx")).toContain("STAY_ICONS");
    expect(read("src/app/stays/page.tsx")).toContain("<StayTypeIcon");
    expect(read("src/app/host/onboard/page.tsx")).toContain("StayTypeIcon");
    expect(read("src/app/host/onboard/page.tsx")).not.toMatch(/icon: "[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u);
  });

  it("listings without photos get a real placeholder, not a broken image", () => {
    expect(read("src/lib/catalogMapper.ts")).toContain("/images/placeholder-stay.svg");
    expect(fs.existsSync(path.join(ROOT, "public/images/placeholder-stay.svg"))).toBe(true);
  });

  it("checkout never collects card numbers or CVV (Razorpay's window does)", () => {
    const src = read("src/app/checkout/page.tsx");
    expect(src).not.toMatch(/cardNumber|cardCvv|checkout-card-|NET_BANKING_BANKS|UPI_HANDLES/);
  });

  it("My Trips lists real cancelled bookings", () => {
    const src = read("src/app/trips/page.tsx");
    expect(src).toContain("cancelledList");
    expect(src).not.toContain("100% flexible cancellations");
  });
});

describe("Guest pages: no decorative emojis, no promises we don't keep", () => {
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2728}\u{2709}]/u;
  it.each(GUEST_PAGES)("%s has no emojis", (f) => {
    expect(read(f)).not.toMatch(EMOJI);
  });

  it.each(GUEST_PAGES)("%s makes no escrow / WhatsApp-delivery / RBI claims", (f) => {
    const src = read(f);
    expect(src).not.toMatch(/RBI|Escrow Protection|Escrow Guarantee|Payout Escrow Active/);
    expect(src).not.toMatch(/WhatsApp confirmation|to your WhatsApp|dispatched to/i);
    expect(src).not.toMatch(/Payana Experiences India/);
  });

  it("the stay page shows the host's real amenities and policy, not a fixed list", () => {
    const src = read("src/app/stays/[id]/StayDetailClient.tsx");
    expect(src).not.toMatch(/550 GSM|ionic hairdryer|Carbon monoxide detector|Gated estate security/);
    expect(src).not.toContain("Free cancellation up to 48 hours");
    expect(src).toContain("stay.cancellationPolicy");
  });

  it("quick view does not pretend to book", () => {
    expect(read("src/components/Modals.tsx")).not.toContain("Instant Book");
  });

  it("the fake WhatsApp pop-up is gone", () => {
    expect(fs.existsSync(path.join(ROOT, "src/components/WhatsAppPushBanner.tsx"))).toBe(false);
    expect(read("src/app/layout.tsx")).not.toContain("WhatsAppPushBanner");
  });
});

describe("Host dashboard shows real data only", () => {
  // The dashboard is split into page.tsx, _lib/* and _components/*: check all of it.
  const src = () =>
    [
      ...files("src/app/host/dashboard"),
      ...fs
        .readdirSync(path.join(ROOT, "src/app/host/dashboard/_lib"))
        .map((f) => path.join("src/app/host/dashboard/_lib", f)),
    ]
      .map((f) => read(f))
      .join("\n");
  it("calendar uses the listing's real nightly price, not a fixed ₹6,500 or a fake surge", () => {
    expect(src()).toContain("selectedProperty?.nightlyPrice");
    expect(src()).not.toMatch(/6,500|"6500"|8125|holidaySurge/);
  });
  it("no invented blocked dates, ratings, competitor or tax claims", () => {
    expect(src()).not.toMatch(/DEFAULT_BLOCKED_DATES|DEFAULT_CUSTOM_RATES|4\.96 ★|foreign OTAs|Fair-Share Host Guarantee|194-O TDS 1%/);
  });
  it("no invented ratings, simulator, fake approvals, sample data or browser-computed fees", () => {
    const all = src();
    expect(all).not.toMatch(/>\s*4\.96\s*</); // rating split across lines
    expect(all).not.toMatch(/Top 1%|96% Net Host Retention|Safe Escrow Guard|30-minute SLA/);
    expect(all).not.toMatch(/handleSimulateNewBooking|Simulate Incoming Booking|handleAcceptBooking|Action Required/);
    expect(all).not.toMatch(/INITIAL_BOOKINGS|Capt\. K\.B\. Muthanna|The Pepper Vine|images\.unsplash\.com/);
    expect(all).not.toMatch(/Aadhaar Verified|1\.0% TDS|Form 26AS|Sec 194-O|Mbps Verified|ABCDE\*\*\*\*/);
    expect(all).not.toMatch(/\* 0\.18|\* 0\.01\)/); // GST/TDS rates are not computed in the browser
    expect(all).not.toMatch(/href="\/stays\/1"/);
    expect(all).not.toContain("payana_confirmed_bookings");
    expect(all).toContain("/api/auth/logout"); // sign out ends the server session
  });
  it("no fake guest ID verification shown to hosts", () => {
    expect(src()).not.toMatch(/DigiLocker Verification Status|Digitally Signed|Instant Book Pre-Approval|C-Form/);
  });
  it("failed calendar saves are undone and reported", () => {
    expect(src()).toContain("saveCalendarChange");
    expect(src()).not.toMatch(/\/blocks`, \{[\s\S]{0,200}\}\)\.catch\(\(\) => \{\}\)/);
  });
});

describe("No competitor-savings claims", () => {
  it.each(["src/app/checkout/page.tsx", "src/app/stays/[id]/StayDetailClient.tsx"])("%s", (f) => {
    expect(read(f)).not.toMatch(/Fair-Share|OTA fees|OTA guest fees|competitorComparison\.guestSavings/);
  });
});
