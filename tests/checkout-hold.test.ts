import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { POST as createOrder } from "@/app/api/payments/create-order/route";
import * as bookingService from "@/lib/bookings/service";
import { sql } from "@/lib/db";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * Checkout must never send a guest to Razorpay without a saved booking hold.
 * Runs on real PostgreSQL (DATABASE_URL, migrated with scripts/migrate.ts); skipped otherwise.
 */
const realDb = Boolean(sql);
const PROPERTY_ID = "7a000000-0000-4000-8000-0000000000c1";

function cookieFor(payload: Parameters<typeof signSessionToken>[0]) {
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: String(payload.id || ""),
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at: null,
    revoked: false,
    user: payload as any,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const guestCookie = cookieFor({
  id: "7a000000-0000-4000-8000-0000000000a1",
  email: "checkout-guest@example.com",
  full_name: "Checkout Guest",
  role: "guest",
  verified: true,
});

function orderRequest(body: Record<string, unknown>, cookie: string | null = guestCookie) {
  return new Request("http://localhost:3000/api/payments/create-order", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "localhost:3000",
      Origin: "http://localhost:3000",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!realDb)("Checkout creates a real hold before any payment (real PostgreSQL)", () => {
  beforeAll(async () => {
    await sql`
      INSERT INTO users (id, full_name, email)
      VALUES ('7a000000-0000-4000-8000-0000000000a1', 'Checkout Guest', 'checkout-guest@example.com')
      ON CONFLICT (id) DO NOTHING;
    `;
    await sql`
      INSERT INTO properties (id, title, nightly_price, cleaning_fee, status)
      VALUES (${PROPERTY_ID}, 'Checkout Hold Test Stay', 5000, 500, 'Active')
      ON CONFLICT (id) DO UPDATE SET status = 'Active', nightly_price = 5000, cleaning_fee = 500;
    `;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves a Pending Payment hold linked to the Razorpay order, charged amount = total_amount", async () => {
    const res = await createOrder(
      orderRequest({ propertyId: PROPERTY_ID, checkIn: "2027-05-10", checkOut: "2027-05-12", guests: 2 })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.orderId).toBeTruthy();

    const rows = await sql`
      SELECT status, total_amount, booking_ref FROM bookings WHERE razorpay_order_id = ${data.orderId}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("Pending Payment");
    expect(Math.round(Number(rows[0].total_amount) * 100)).toBe(data.amount);
    expect(rows[0].booking_ref).toBe(data.bookingRef);

    const held = await sql`
      SELECT count(*)::int AS n FROM inventory_allocations a
      JOIN bookings b ON b.id = a.booking_id
      WHERE b.razorpay_order_id = ${data.orderId} AND a.status = 'HELD'
    `;
    expect(held[0].n).toBe(2);
  });

  it("refuses overlapping dates with 409 and returns no order", async () => {
    const res = await createOrder(
      orderRequest({ propertyId: PROPERTY_ID, checkIn: "2027-05-11", checkOut: "2027-05-13" })
    );
    expect(res.status).toBe(409);
    expect((await res.json()).orderId).toBeUndefined();
  });

  it("returns 500 and no order when the hold cannot be saved", async () => {
    vi.spyOn(bookingService, "createTransactionalBooking").mockRejectedValue(new Error("db down"));
    const res = await createOrder(
      orderRequest({ propertyId: PROPERTY_ID, checkIn: "2027-06-01", checkOut: "2027-06-03" })
    );
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.orderId).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain("db down");
  });

  it("never falls back to another listing for an unknown or inactive stay", async () => {
    let res = await createOrder(orderRequest({ stayId: "1", checkIn: "2027-07-01", checkOut: "2027-07-03" }));
    expect(res.status).toBe(404);
    res = await createOrder(
      orderRequest({
        propertyId: "7a000000-0000-4000-8000-00000000ffff",
        checkIn: "2027-07-01",
        checkOut: "2027-07-03",
      })
    );
    expect(res.status).toBe(404);
  });

  it("requires a signed-in guest", async () => {
    const res = await createOrder(
      orderRequest({ propertyId: PROPERTY_ID, checkIn: "2027-08-01", checkOut: "2027-08-03" }, null)
    );
    expect(res.status).toBe(401);
  });
});
