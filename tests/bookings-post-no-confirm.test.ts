import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs";
import path from "path";
import { POST as postBooking } from "@/app/api/bookings/route";
import { createTransactionalBooking } from "@/lib/bookings/service";
import { sql } from "@/lib/db";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * A booking may be Confirmed only by a verified payment (verify route or signed webhook).
 * POST /api/bookings used to confirm with no payment at all; it must now refuse.
 */
const GUEST_ID = "7b000000-0000-4000-8000-0000000000a1";
const PROPERTY_ID = "7b000000-0000-4000-8000-0000000000c1";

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
  id: GUEST_ID,
  email: "no-confirm-guest@example.com",
  full_name: "No Confirm Guest",
  role: "guest",
  verified: true,
});

function bookingRequest(body: Record<string, unknown>) {
  return new Request("http://localhost:3000/api/bookings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "localhost:3000",
      Origin: "http://localhost:3000",
      cookie: guestCookie,
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/bookings never confirms without payment", () => {
  it("refuses with 410 and points to checkout", async () => {
    const res = await postBooking(
      bookingRequest({
        propertyId: PROPERTY_ID,
        checkIn: "2027-09-01",
        checkOut: "2027-09-03",
        instant_confirm: true,
        status: "Confirmed",
      })
    );
    expect(res.status).toBe(410);
    const data = await res.json();
    expect(data.code).toBe("USE_CHECKOUT");
    expect(data.booking).toBeUndefined();
  });

  it("no API route asks the booking engine to confirm instantly", () => {
    const apiDir = path.join(process.cwd(), "src", "app", "api");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && /instant_confirm\s*:\s*true/.test(fs.readFileSync(full, "utf8"))) {
          offenders.push(path.relative(process.cwd(), full));
        }
      }
    };
    walk(apiDir);
    expect(offenders).toEqual([]);
  });
});

describe.skipIf(!sql)("Booking engine defaults to an unpaid hold (real PostgreSQL)", () => {
  beforeAll(async () => {
    await sql`
      INSERT INTO users (id, full_name, email)
      VALUES (${GUEST_ID}, 'No Confirm Guest', 'no-confirm-guest@example.com')
      ON CONFLICT (id) DO NOTHING;
    `;
    await sql`
      INSERT INTO properties (id, title, nightly_price, cleaning_fee, status)
      VALUES (${PROPERTY_ID}, 'No Confirm Test Stay', 4000, 0, 'Active')
      ON CONFLICT (id) DO UPDATE SET status = 'Active';
    `;
  });

  it("the rejected POST created no booking row", async () => {
    await postBooking(bookingRequest({ propertyId: PROPERTY_ID, checkIn: "2027-10-01", checkOut: "2027-10-03" }));
    const rows = await sql`SELECT count(*)::int AS n FROM bookings WHERE guest_id = ${GUEST_ID}`;
    expect(rows[0].n).toBe(0);
  });

  it("createTransactionalBooking without instant_confirm creates Pending Payment + HELD", async () => {
    const result = await createTransactionalBooking({
      property_id: PROPERTY_ID,
      guest_id: GUEST_ID,
      guest_name: "No Confirm Guest",
      check_in: "2027-11-01",
      check_out: "2027-11-03",
      guests: 1,
      price_breakdown: null as any,
    } as any);
    expect(result.booking.status).toBe("Pending Payment");
    const held = await sql`
      SELECT DISTINCT status FROM inventory_allocations WHERE booking_id = ${result.booking.id}
    `;
    expect(held.map((r: any) => r.status)).toEqual(["HELD"]);
  });
});
