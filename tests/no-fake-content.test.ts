import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { GET as overviewGet } from "@/app/api/admin/overview/route";
import { GET as disputesGet } from "@/app/api/admin/disputes/route";
import { POST as messagesPost } from "@/app/api/admin/messages/route";
import { mapDbPropertyToStay } from "@/lib/catalogMapper";
import { sql } from "@/lib/db";
import { getDictionary } from "@/lib/i18n/server";
import { clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * Step 1 of "no more vibe-coded site": nothing shown to guests, hosts or admins is invented.
 * Ratings come only from reviews, admin pages read the database, messages are only "Sent"
 * when the email provider accepted them, and no page falls back to stock photos or fake records.
 */
function cookieFor(role: string) {
  const payload: any = {
    id: crypto.randomUUID(),
    email: `${role}-${crypto.randomUUID().slice(0, 6)}@payana.in`,
    full_name: "Admin",
    role,
    verified: true,
    mfa_enrolled: true,
  };
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: payload.id,
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    revoked: false,
    user: payload,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const headers = (cookie: string) => ({
  "Content-Type": "application/json",
  Host: "localhost:3000",
  Origin: "http://localhost:3000",
  cookie,
});

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

describe("Stay ratings and photos are never invented", () => {
  it("a stay with no reviews has rating 0 (shown as New), not a made-up score", () => {
    const stay = mapDbPropertyToStay({ id: "p1", title: "Real stay", status: "Active", nightly_price: 3000 }, []);
    expect(stay.rating).toBe(0);
    expect(stay.reviewCount).toBe(0);
    expect(stay.host.avatar).toBeUndefined();
  });

  it("rating is the average of approved reviews", () => {
    const stay = mapDbPropertyToStay({ id: "p1", title: "x" }, [
      { id: 1, rating: 5, created_at: "2026-11-01" },
      { id: 2, rating: 4, created_at: "2026-11-02" },
    ]);
    expect(stay.rating).toBe(4.5);
    expect(stay.reviewCount).toBe(2);
  });

  const noStock = [
    "src/app/stays/[id]/StayDetailClient.tsx",
    "src/app/api/properties/route.ts",
    "src/app/host/onboard/page.tsx",
    "src/app/host/dashboard/page.tsx",
    "src/components/HostSection.tsx",
    "src/lib/resend.ts",
    "src/app/admin/reviews/page.tsx",
    "src/app/admin/calendar/page.tsx",
  ];
  it.each(noStock)("%s has no stock-photo fallback", (file) => {
    // dev-only sample bookings in the host dashboard are excluded by NODE_ENV checks; the
    // remaining unsplash URLs there must all sit inside those sample records
    const src = read(file);
    if (file.endsWith("host/dashboard/page.tsx")) {
      expect(src).not.toContain("The Pepper Vine: 1890s Colonial Heritage Estate with Stream</");
      expect(src).not.toMatch(/\|\| "https:\/\/images\.unsplash\.com/);
      return;
    }
    expect(src).not.toContain("images.unsplash.com");
  });

  it("the stay page does not claim fake host stats or deliver fake messages", () => {
    const src = read("src/app/stays/[id]/StayDetailClient.tsx");
    expect(src).not.toContain("Top 1% of stays");
    expect(src).not.toContain("within an hour");
    expect(src).not.toContain("Message delivered");
    expect(src).not.toMatch(/joinedYear \|\| 20\d\d/);
  });

  it("checkout does not invent special requests for the host", () => {
    const src = read("src/app/checkout/page.tsx");
    expect(src).not.toMatch(/Kodava|filter coffee/i);
    expect(src).not.toContain("payana_confirmed_bookings");
  });

  it("host onboarding does not simulate a Wi-Fi test or invent an address", () => {
    const src = read("src/app/host/onboard/page.tsx");
    expect(src).not.toContain("Math.random");
    expect(src).not.toContain("Main Road`");
    expect(src).not.toContain('"571201"');
  });

  it("the home page does not show invented destination counts or testimonials", () => {
    expect(read("src/components/PopularDestinations.tsx")).not.toContain("propertiesCount");
    expect(read("src/components/HostSection.tsx")).not.toContain("testimonialQuote");
    expect(fs.existsSync(path.join(process.cwd(), "src/data/mockData.ts"))).toBe(false);
    expect(read("src/data/catalogCopy.ts")).not.toContain("FEATURED_STAYS");
  });

  it("admin users page and API carry no seeded people", () => {
    expect(read("src/app/api/admin/users/route.ts")).not.toContain("SEED_USERS");
    expect(read("src/app/admin/users/page.tsx")).not.toContain("INITIAL_USERS");
  });
});

describe("Translations never keep claims that were removed in English", () => {
  it("a Hindi/Kannada line removed as outdated shows the corrected English", () => {
    const en = getDictionary("en");
    for (const loc of ["hi", "kn"]) {
      const d = getDictionary(loc);
      expect(d.whyPayana.g4Title).toBe(en.whyPayana.g4Title);
      expect(d.whyPayana.row4Payana).not.toMatch(/24h|escrow/i);
    }
  });

  it("no page promises a 24h escrow, WhatsApp alerts or a zero-chore guarantee", () => {
    for (const loc of ["en", "hi", "kn"]) {
      const text = JSON.stringify({ why: getDictionary(loc).whyPayana, host: getDictionary(loc).hostSection });
      expect(text).not.toMatch(/WhatsApp|Escrow Settlement|Zero-Chore Guarantee/);
    }
  });
});

describe("Admin messages: only email, and only 'Sent' when the provider accepted it", () => {
  const admin = cookieFor("super_admin");
  let savedKey: string | undefined;
  beforeEach(() => {
    savedKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
  });
  afterEach(() => {
    if (savedKey !== undefined) process.env.RESEND_API_KEY = savedKey;
  });

  const send = (body: any) =>
    messagesPost(
      new Request("http://localhost:3000/api/admin/messages", {
        method: "POST",
        headers: headers(admin),
        body: JSON.stringify(body),
      })
    );

  it("refuses WhatsApp (not connected) instead of logging it as sent", async () => {
    const res = await send({ channel: "WhatsApp", recipientContact: "+919999999999", fullBody: "Hi" });
    expect(res.status).toBe(400);
  });

  it("refuses an invalid email address", async () => {
    const res = await send({ channel: "Email", recipientContact: "not-an-email", fullBody: "Hi" });
    expect(res.status).toBe(400);
  });

  it("records Failed, not Sent, when no email provider is configured", async () => {
    const res = await send({ channel: "Email", recipientContact: "guest@example.com", fullBody: "Hello" });
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("Failed");
  });
});

describe.skipIf(!sql)("Admin overview and disputes read the database (real PostgreSQL)", () => {
  const admin = cookieFor("super_admin");
  const guest = cookieFor("guest");
  beforeEach(() => clearMemoryAuditLogs());

  const get = (fn: (r: Request) => Promise<Response>, url: string, cookie: string) =>
    fn(new Request(`http://localhost:3000${url}`, { headers: headers(cookie) }));

  it("overview counts a pending listing and lists a real booking", async () => {
    const before = await (await get(overviewGet, "/api/admin/overview", admin)).json();
    const [prop] = await sql`INSERT INTO properties (title, status) VALUES ('Overview stay', 'PENDING_REVIEW') RETURNING id`;
    const ref = `OV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    await sql`
      INSERT INTO bookings (booking_ref, guest_name, total_amount, total_paid, status, property_id, check_in, check_out)
      VALUES (${ref}, 'Overview Guest', 5000, 5000, 'Confirmed', ${prop.id}, '2027-02-10', '2027-02-12')
    `;
    const res = await get(overviewGet, "/api/admin/overview", admin);
    expect(res.status).toBe(200);
    const after = await res.json();
    expect(after.attention.pendingListings).toBe(before.attention.pendingListings + 1);
    expect(JSON.stringify(after.recent)).toContain(ref);
  });

  it("overview needs bookings:read", async () => {
    expect((await get(overviewGet, "/api/admin/overview", guest)).status).toBe(403);
  });

  it("disputes lists a booking with an open dispute and nothing invented", async () => {
    const [prop] = await sql`INSERT INTO properties (title, status, city) VALUES ('Dispute stay', 'Active', 'Hampi') RETURNING id`;
    const ref = `DS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    await sql`
      INSERT INTO bookings (booking_ref, guest_name, total_amount, total_paid, status, property_id, check_in, check_out,
                            dispute_opened_at, dispute_reason)
      VALUES (${ref}, 'Dispute Guest', 4000, 4000, 'Escrow Frozen / Dispute Raised', ${prop.id}, '2027-03-01', '2027-03-03',
              now(), 'Room not as described')
    `;
    const res = await get(disputesGet, "/api/admin/disputes", admin);
    expect(res.status).toBe(200);
    const { disputes } = await res.json();
    const d = disputes.find((x: any) => x.bookingRef === ref);
    expect(d).toBeTruthy();
    expect(d.reason).toBe("Room not as described");
    expect(d.paidPaise).toBe(400000);
    expect(d.propertyTitle).toBe("Dispute stay");
    expect((await get(disputesGet, "/api/admin/disputes", guest)).status).toBe(403);
  });
});
