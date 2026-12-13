import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { PATCH as patchBookings } from "@/app/api/bookings/route";
import { PATCH as patchBookingById } from "@/app/api/bookings/[id]/route";

/**
 * Regression: PATCH /api/bookings and PATCH /api/bookings/[id] used to let a guest confirm an
 * unpaid booking or un-cancel a refunded one, let a host change any booking whose host name
 * matched theirs, and let any staff role set any status. Real PostgreSQL.
 */
const run = pool ? describe : describe.skip;

run("Booking status PATCH lockdown (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids = { guest: crypto.randomUUID(), other: crypto.randomUUID(), host: crypto.randomUUID(), staff: crypto.randomUUID() };
  const emails = {
    guest: `guest-${tag}@example.com`,
    other: `other-${tag}@example.com`,
    host: `host-${tag}@example.com`,
    staff: `staff-${tag}@example.com`,
  };
  const tokens: Record<string, string> = {};
  let propertyId = "";
  let client: any;

  async function insertBooking(status: string, opts: { paid?: boolean } = {}) {
    const ref = `PYN-SP-${tag}-${crypto.randomBytes(3).toString("hex")}`;
    const res = await client.query(
      `INSERT INTO bookings (booking_ref, guest_name, guest_id, guest_email, property_id, status,
                             check_in, check_out, total_amount, total_paid, payment_id)
       VALUES ($1, 'Guest', $2, $3, $4, $5, CURRENT_DATE + 5, CURRENT_DATE + 7, 12000, $6, $7)
       RETURNING id, booking_ref;`,
      [ref, ids.guest, emails.guest, propertyId, status, opts.paid ? 12000 : 0, opts.paid ? `pay_sp_${tag}_${ref.slice(-6)}` : null]
    );
    return res.rows[0] as { id: string; booking_ref: string };
  }

  async function statusOf(id: string) {
    return (await client.query(`SELECT status FROM bookings WHERE id = $1;`, [id])).rows[0].status;
  }

  function req(url: string, token: string, body: unknown) {
    return new Request(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: `payana_session=${token}` },
      body: JSON.stringify(body),
    });
  }
  const patch = (who: string, body: unknown) => patchBookings(req("http://localhost:3000/api/bookings", tokens[who], body));
  const patchById = (who: string, id: string, body: unknown) =>
    patchBookingById(req(`http://localhost:3000/api/bookings/${id}`, tokens[who], body), { params: Promise.resolve({ id }) });

  beforeAll(async () => {
    client = await pool.connect();
    const users: Array<[string, string, string, string]> = [
      [ids.guest, emails.guest, "Guest", "guest"],
      [ids.other, emails.other, "Other Guest", "guest"],
      [ids.host, emails.host, "Same Name Host", "host"],
      [ids.staff, emails.staff, "Support Agent", "support"],
    ];
    for (const [id, email, name, role] of users) {
      await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, $3, $4, true);`, [id, email, name, role]);
    }
    // The host does NOT own this property; their name matches the booking's host_name only.
    const owner = crypto.randomUUID();
    await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, 'Real Owner', 'host', true);`, [
      owner,
      `owner-${tag}@example.com`,
    ]);
    propertyId = (
      await client.query(`INSERT INTO properties (owner_id, title, city, state) VALUES ($1, 'Status Villa', 'Hampi', 'Karnataka') RETURNING id;`, [owner])
    ).rows[0].id;

    tokens.guest = await createPersistentSession({ id: ids.guest, full_name: "Guest", email: emails.guest, role: "guest", verified: true } as any);
    tokens.other = await createPersistentSession({ id: ids.other, full_name: "Other", email: emails.other, role: "guest", verified: true } as any);
    tokens.host = await createPersistentSession({ id: ids.host, full_name: "Same Name Host", email: emails.host, role: "host", verified: true } as any);
    tokens.staff = await createPersistentSession({
      id: ids.staff,
      full_name: "Staff",
      email: emails.staff,
      role: "support",
      verified: true,
      mfa_enrolled: true,
    } as any);
  });

  afterAll(() => client?.release());

  it("a guest cannot confirm their own unpaid booking", async () => {
    const b = await insertBooking("Pending Payment");
    expect((await patch("guest", { bookingRef: b.booking_ref, status: "Confirmed" })).status).toBe(409);
    expect((await patchById("guest", b.id, { status: "Confirmed" })).status).toBe(403);
    expect(await statusOf(b.id)).toBe("Pending Payment");
  });

  it("a guest cannot un-cancel or complete a booking", async () => {
    const cancelled = await insertBooking("Cancelled", { paid: true });
    expect((await patch("guest", { bookingRef: cancelled.booking_ref, status: "Confirmed" })).status).toBe(409);
    expect(await statusOf(cancelled.id)).toBe("Cancelled");

    const confirmed = await insertBooking("Confirmed", { paid: true });
    for (const status of ["Completed", "Checked-in", "Refund Pending"]) {
      expect((await patch("guest", { bookingRef: confirmed.booking_ref, status })).status).toBe(403);
      expect((await patchById("guest", confirmed.id, { status })).status).toBe(403);
    }
    expect(await statusOf(confirmed.id)).toBe("Confirmed");
  });

  it("another guest, a host matching only by name, and staff all get 403", async () => {
    const b = await insertBooking("Confirmed", { paid: true });
    expect((await patch("other", { bookingRef: b.booking_ref, status: "Escrow Frozen / Dispute Raised" })).status).toBe(403);
    expect((await patch("host", { bookingRef: b.booking_ref, status: "Completed" })).status).toBe(403);
    expect((await patch("staff", { bookingRef: b.booking_ref, status: "Completed" })).status).toBe(403);
    expect((await patchById("staff", b.id, { status: "Completed" })).status).toBe(403);
    expect((await patchById("staff", b.id, { action: "cancel" })).status).toBe(403);
    expect(await statusOf(b.id)).toBe("Confirmed");
  });

  it("a guest can drop their own unpaid hold, but not a paid booking", async () => {
    const unpaid = await insertBooking("Pending Payment");
    expect((await patch("guest", { bookingRef: unpaid.booking_ref, status: "Cancelled" })).status).toBe(200);
    expect(await statusOf(unpaid.id)).toBe("Cancelled");

    const unpaid2 = await insertBooking("Pending Payment");
    expect((await patchById("guest", unpaid2.id, { action: "cancel" })).status).toBe(200);
    expect(await statusOf(unpaid2.id)).toBe("Cancelled");

    const paid = await insertBooking("Confirmed", { paid: true });
    const res = await patch("guest", { bookingRef: paid.booking_ref, status: "Cancelled" });
    expect(res.status).toBe(409);
    expect((await res.json()).action_required).toBe("USE_CANCELLATION_API");
    expect((await patchById("guest", paid.id, { action: "cancel" })).status).toBe(409);
    expect(await statusOf(paid.id)).toBe("Confirmed");
  });

  it("a guest can raise and withdraw their own dispute", async () => {
    const b = await insertBooking("Confirmed", { paid: true });
    const raise = await patch("guest", { bookingRef: b.booking_ref, status: "Escrow Frozen / Dispute Raised", disputeReason: "AC broken" });
    expect(raise.status).toBe(200);
    expect(await statusOf(b.id)).toBe("Escrow Frozen / Dispute Raised");

    // Raising twice is refused (already frozen)
    expect((await patch("guest", { bookingRef: b.booking_ref, status: "Escrow Frozen / Dispute Raised" })).status).toBe(409);

    expect((await patch("guest", { bookingRef: b.booking_ref, status: "Confirmed" })).status).toBe(200);
    expect(await statusOf(b.id)).toBe("Confirmed");
  });

  it("a guest cannot dispute an unpaid booking or lift a freeze they did not raise", async () => {
    const unpaid = await insertBooking("Pending Payment");
    expect((await patch("guest", { bookingRef: unpaid.booking_ref, status: "Escrow Frozen / Dispute Raised" })).status).toBe(409);

    // Guest disputes and withdraws; later an admin freezes the booking.
    const b = await insertBooking("Confirmed", { paid: true });
    await patch("guest", { bookingRef: b.booking_ref, status: "Escrow Frozen / Dispute Raised" });
    await patch("guest", { bookingRef: b.booking_ref, status: "Confirmed" });
    await client.query(
      `UPDATE bookings SET status = 'Escrow Frozen / Dispute Raised', dispute_opened_at = CURRENT_TIMESTAMP + interval '1 second' WHERE id = $1;`,
      [b.id]
    );
    expect((await patch("guest", { bookingRef: b.booking_ref, status: "Confirmed" })).status).toBe(409);
    expect(await statusOf(b.id)).toBe("Escrow Frozen / Dispute Raised");

    // A freeze with no guest dispute at all
    const frozen = await insertBooking("Escrow Frozen / Dispute Raised", { paid: true });
    expect((await patch("guest", { bookingRef: frozen.booking_ref, status: "Confirmed" })).status).toBe(409);
    expect(await statusOf(frozen.id)).toBe("Escrow Frozen / Dispute Raised");
  });
});
