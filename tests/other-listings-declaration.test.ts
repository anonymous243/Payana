import { describe, it, expect } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { PATCH as statusPatch } from "@/app/api/admin/properties/[id]/status/route";
import { POST as postProperty } from "@/app/api/properties/route";
import { GET as detailGet } from "@/app/api/admin/properties/[id]/route";
import { sql } from "@/lib/db";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import { isValidPincode } from "@/lib/validation/pincode";
import { cleanOtherListingUrls } from "@/lib/validation/otherListings";

const ROOT = path.resolve(__dirname, "..");

function cookieFor(role: string, id = crypto.randomUUID()) {
  const payload: any = { id, email: `${role}-${id.slice(0, 6)}@payana.in`, full_name: role, role, verified: true, mfa_enrolled: true };
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: id,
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

describe("Pincode and link validation", () => {
  it("accepts real 6-digit Indian PIN codes only", () => {
    for (const ok of ["587201", "560 001", "110001"]) expect(isValidPincode(ok)).toBe(true);
    for (const bad of ["dddddd", "012345", "58720", "5872011", "", null, "58a201"]) expect(isValidPincode(bad)).toBe(false);
  });

  it("host sign-up uses the shared pincode check (the inline regex had lost its backslash)", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/app/host/onboard/page.tsx"), "utf8");
    expect(src).toContain("isValidPincode(payload.pincode)");
    expect(src).not.toContain("/^d{6}$/");
  });

  it("cleans other-site links", () => {
    expect(cleanOtherListingUrls("https://airbnb.co.in/rooms/1\nhttps://airbnb.co.in/rooms/1, https://booking.com/h/x").urls).toEqual([
      "https://airbnb.co.in/rooms/1",
      "https://booking.com/h/x",
    ]);
    expect(cleanOtherListingUrls(["javascript:alert(1)"]).error).toBeTruthy();
    expect(cleanOtherListingUrls(["not a link"]).error).toBeTruthy();
    expect(cleanOtherListingUrls(Array.from({ length: 6 }, (_, i) => `https://x.com/${i}`)).error).toBeTruthy();
    expect(cleanOtherListingUrls(undefined).urls).toEqual([]);
  });
});

describe.skipIf(!sql)("Other booking sites declaration (real PostgreSQL)", () => {
  const admin = cookieFor("super_admin");

  async function hostCookie() {
    const [host] = await sql`
      INSERT INTO users (full_name, email, role, verified)
      VALUES ('Decl Host', ${`decl-${crypto.randomUUID().slice(0, 8)}@example.com`}, 'host', true)
      RETURNING id::text AS id;
    `;
    return cookieFor("host", host.id);
  }

  const create = async (cookie: string, extra: Record<string, unknown>) =>
    postProperty(
      new Request("http://localhost:3000/api/properties", {
        method: "POST",
        headers: headers(cookie),
        body: JSON.stringify({
          title: "Decl Stay " + crypto.randomUUID().slice(0, 6),
          category: "Homestays",
          city: "Hampi",
          state: "Karnataka",
          streetAddress: "Temple Road",
          pincode: "583239",
          nightlyPrice: 3000,
          ...extra,
        }),
      })
    );

  const approve = (id: string, otherListingsChecked?: boolean) =>
    statusPatch(
      new Request(`http://localhost:3000/api/admin/properties/${id}/status`, {
        method: "PATCH",
        headers: headers(admin),
        body: JSON.stringify({ status: "Active", otherListingsChecked }),
      }),
      { params: Promise.resolve({ id }) }
    );

  it("a new listing must answer the question; bad pincodes and links are refused", async () => {
    const cookie = await hostCookie();
    expect((await create(cookie, {})).status).toBe(400);
    expect((await create(cookie, { listedElsewhere: "no" })).status).toBe(400);
    expect((await create(cookie, { listedElsewhere: false, pincode: "dddddd" })).status).toBe(400);
    expect((await create(cookie, { listedElsewhere: true, otherListingUrls: ["ftp://x"] })).status).toBe(400);
  });

  it("stores the answer and links; admin sees them", async () => {
    const cookie = await hostCookie();
    const res = await create(cookie, { listedElsewhere: true, otherListingUrls: "https://www.airbnb.co.in/rooms/42" });
    expect(res.status).toBe(201);
    const { property } = await res.json();
    const d = await detailGet(new Request(`http://localhost:3000/api/admin/properties/${property.id}`, { headers: headers(admin) }), {
      params: Promise.resolve({ id: String(property.id) }),
    });
    const { property: p } = await d.json();
    expect(p.listedElsewhere).toBe(true);
    expect(p.otherListingUrls).toEqual(["https://www.airbnb.co.in/rooms/42"]);
    expect(p.otherListingsCheckedAt).toBeNull();
  });

  it("links are dropped when the host says the property is only on Payana", async () => {
    const cookie = await hostCookie();
    const res = await create(cookie, { listedElsewhere: false, otherListingUrls: ["https://airbnb.co.in/rooms/1"] });
    const { property } = await res.json();
    const [row] = await sql`SELECT listed_elsewhere, other_listing_urls FROM properties WHERE id = ${property.id}`;
    expect(row.listed_elsewhere).toBe(false);
    expect(row.other_listing_urls).toEqual([]);
  });

  it("publishing needs the admin's 'checked other sites' confirmation, recorded once", async () => {
    const cookie = await hostCookie();
    const { property } = await (await create(cookie, { listedElsewhere: false })).json();
    const id = String(property.id);

    const refused = await approve(id);
    expect(refused.status).toBe(400);
    let [row] = await sql`SELECT status, other_listings_checked_at FROM properties WHERE id::text = ${id}`;
    expect(row.status).toBe("PENDING_REVIEW");
    expect(row.other_listings_checked_at).toBeNull();

    expect((await approve(id, true)).status).toBe(200);
    [row] = await sql`SELECT status, other_listings_checked_at, other_listings_checked_by FROM properties WHERE id::text = ${id}`;
    expect(row.status).toBe("Active");
    expect(row.other_listings_checked_at).not.toBeNull();
    expect(row.other_listings_checked_by).toContain("super_admin");

    // Snooze and re-publish: already checked, no need to confirm again.
    await sql`UPDATE properties SET status = 'Snoozed' WHERE id::text = ${id}`;
    expect((await approve(id)).status).toBe(200);
  });
});

describe("Listing check-in/out times are stored as HH:MM (DB constraint)", () => {
  it("normalises the form's formats", async () => {
    const { toHHMM } = await import("@/lib/validation/time");
    expect(toHHMM("02:00 PM", "x")).toBe("14:00");
    expect(toHHMM("11:00 AM", "x")).toBe("11:00");
    expect(toHHMM("12:30 AM", "x")).toBe("00:30");
    expect(toHHMM("12 PM", "x")).toBe("12:00");
    expect(toHHMM("9:05", "x")).toBe("09:05");
    expect(toHHMM("14:00:00", "x")).toBe("14:00");
    for (const bad of ["", null, "25:00", "13 PM", "noon", "10:75"]) expect(toHHMM(bad, "14:00")).toBe("14:00");
  });
});
