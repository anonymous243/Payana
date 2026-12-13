import { describe, it, expect } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { GET as listGet } from "@/app/api/properties/route";
import { GET as detailGet } from "@/app/api/properties/[id]/route";
import { POST as blocksPost } from "@/app/api/properties/[id]/blocks/route";
import { sql } from "@/lib/db";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import { viewListing, canViewListing, PRIVATE_PROPERTY_COLUMNS } from "@/lib/properties/publicView";

const ROOT = path.resolve(__dirname, "..");

function cookieFor(role: string, id: string, phone?: string) {
  const payload: any = { id, email: `${role}-${id.slice(0, 6)}@example.com`, full_name: role, role, phone, verified: true, mfa_enrolled: true };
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
const hdr = (cookie?: string) => ({
  "Content-Type": "application/json",
  Host: "localhost:3000",
  Origin: "http://localhost:3000",
  ...(cookie ? { cookie } : {}),
});

describe("viewListing rules", () => {
  const row = {
    id: "p1",
    status: "Active",
    host_id: "h1",
    title: "Stay",
    host_phone: "+919800000000",
    street_address: "12 Temple Road",
    other_listing_urls: ["https://airbnb.co.in/rooms/1"],
    other_listings_checked_by: "ops@payana.in",
  };
  it("strangers never get private columns", () => {
    const v = viewListing(null, row);
    for (const c of PRIVATE_PROPERTY_COLUMNS) expect(v).not.toHaveProperty(c);
    expect(v.title).toBe("Stay");
  });
  it("the owner gets their own data but not admin names", () => {
    const v = viewListing({ id: "h1", role: "host" }, row);
    expect(v.street_address).toBe("12 Temple Road");
    expect(v).not.toHaveProperty("other_listings_checked_by");
  });
  it("a matching phone number is not ownership", () => {
    expect(canViewListing({ id: "someone-else", role: "host" }, { ...row, status: "PENDING_REVIEW" })).toBe(false);
  });
  it("no route treats a matching phone as the owner", () => {
    for (const f of [
      "src/app/api/properties/route.ts",
      "src/app/api/properties/[id]/route.ts",
      "src/app/api/properties/[id]/blocks/route.ts",
      "src/app/api/properties/[id]/room-types/route.ts",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, f), "utf8");
      expect(src).not.toMatch(/host_phone === user\.phone|p\.host_phone = \$\{hostId\}/);
    }
  });
});

describe.skipIf(!sql)("Listing visibility on the public API (real PostgreSQL)", () => {
  async function seed(status: string, hostPhone: string | null = null) {
    const hostId = crypto.randomUUID();
    await sql`INSERT INTO users (id, full_name, email, role, verified) VALUES (${hostId}::uuid, 'Vis Host', ${`vis-${hostId.slice(0, 8)}@example.com`}, 'host', true)`;
    const [p] = await sql`
      INSERT INTO properties (title, status, host_id, owner_id, city, state, nightly_price, street_address, host_phone)
      VALUES (${"Vis " + hostId.slice(0, 6)}, ${status}, ${hostId}::uuid, ${hostId}::uuid, 'Hampi', 'Karnataka', 3000, '12 Temple Road', ${hostPhone})
      RETURNING id::text AS id;
    `;
    return { hostId, id: p.id as string };
  }

  it("?hostId= needs that host's session (was public: anyone could list any host's unapproved stays)", async () => {
    const { hostId } = await seed("PENDING_REVIEW");
    const anon = await listGet(new Request(`http://localhost:3000/api/properties?hostId=${hostId}`, { headers: hdr() }));
    expect(anon.status).toBe(401);
    const other = await listGet(
      new Request(`http://localhost:3000/api/properties?hostId=${hostId}`, { headers: hdr(cookieFor("host", crypto.randomUUID())) })
    );
    expect(other.status).toBe(403);
    const own = await listGet(new Request(`http://localhost:3000/api/properties?hostId=${hostId}`, { headers: hdr(cookieFor("host", hostId)) }));
    expect(own.status).toBe(200);
    const body = await own.json();
    expect(body.properties).toHaveLength(1);
    expect(body.properties[0].street_address).toBe("12 Temple Road");
  });

  it("?id=X&hostId=anything no longer reveals an unapproved listing", async () => {
    const { id } = await seed("PENDING_REVIEW");
    const res = await listGet(new Request(`http://localhost:3000/api/properties?id=${id}&hostId=x`, { headers: hdr() }));
    expect([401, 404]).toContain(res.status);
  });

  it("/api/properties/[id]: unapproved = 404 for strangers; public rows carry no private columns", async () => {
    const pending = await seed("PENDING_REVIEW");
    const r1 = await detailGet(new Request(`http://localhost:3000/api/properties/${pending.id}`, { headers: hdr() }), {
      params: Promise.resolve({ id: pending.id }),
    });
    expect(r1.status).toBe(404);

    const live = await seed("Active", "+919811111111");
    const r2 = await detailGet(new Request(`http://localhost:3000/api/properties/${live.id}`, { headers: hdr() }), {
      params: Promise.resolve({ id: live.id }),
    });
    expect(r2.status).toBe(200);
    const { property } = await r2.json();
    expect(property).not.toHaveProperty("host_phone");
    expect(property).not.toHaveProperty("street_address");

    const list = await listGet(new Request("http://localhost:3000/api/properties", { headers: hdr() }));
    const { properties } = await list.json();
    for (const p of properties) for (const c of PRIVATE_PROPERTY_COLUMNS) expect(p).not.toHaveProperty(c);
  });

  it("a different account with the listing's phone number cannot block its calendar", async () => {
    const { id } = await seed("Active", "+919822222222");
    const intruder = cookieFor("host", crypto.randomUUID(), "+919822222222");
    const res = await blocksPost(
      new Request(`http://localhost:3000/api/properties/${id}/blocks`, {
        method: "POST",
        headers: hdr(intruder),
        body: JSON.stringify({ dates: ["2027-01-10"], isBlocked: true, reason: "x" }),
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(403);
  });

  it("the real owner (by account) can block their calendar", async () => {
    const { id, hostId } = await seed("Active");
    const res = await blocksPost(
      new Request(`http://localhost:3000/api/properties/${id}/blocks`, {
        method: "POST",
        headers: hdr(cookieFor("host", hostId)),
        body: JSON.stringify({ dates: ["2027-01-11"], isBlocked: true, reason: "Family visit" }),
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBeLessThan(300);
    const [alloc] = await sql`
      SELECT notes FROM inventory_allocations
      WHERE property_id = ${id}::uuid AND allocation_date = '2027-01-11' AND status = 'MAINTENANCE_BLOCKED'
    `;
    expect(alloc.notes).toBe("Family visit");
  });

  it("changing a date's price twice keeps one row with the latest price (no NULL-room duplicates)", async () => {
    const { id, hostId } = await seed("Active");
    const save = (price: number) =>
      blocksPost(
        new Request(`http://localhost:3000/api/properties/${id}/blocks`, {
          method: "POST",
          headers: hdr(cookieFor("host", hostId)),
          body: JSON.stringify({ dates: ["2027-02-14"], isBlocked: false, priceOverride: price }),
        }),
        { params: Promise.resolve({ id }) }
      );
    expect((await save(5000)).status).toBeLessThan(300);
    expect((await save(6200)).status).toBeLessThan(300);
    const rows = await sql`
      SELECT price_override_paise FROM property_calendar_overrides WHERE property_id = ${id}::uuid AND date = '2027-02-14'
    `;
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].price_override_paise)).toBe(620000);
  });

  it("refuses huge date lists", async () => {
    const { id, hostId } = await seed("Active");
    const dates = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
    const res = await blocksPost(
      new Request(`http://localhost:3000/api/properties/${id}/blocks`, {
        method: "POST",
        headers: hdr(cookieFor("host", hostId)),
        body: JSON.stringify({ dates, isBlocked: true }),
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(400);
  });
});
