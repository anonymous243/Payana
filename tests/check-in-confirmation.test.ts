import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { POST as checkInRoute } from "@/app/api/host/bookings/[id]/check-in/route";
import { PATCH as patchBookings } from "@/app/api/bookings/route";
import { schedulePayoutsForCompletedBookings } from "@/lib/finance/payouts";

/**
 * Check-in confirmation: only the owning host (or an admin with step-up) records arrival, only on
 * a Confirmed booking during the stay; the payout becomes eligible 24h after check-in unless the
 * guest disputes; a no-show goes to cancellation review and never cancels anything. Real PostgreSQL.
 */
const run = pool ? describe : describe.skip;

run("Check-in confirmation (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids = {
    host: crypto.randomUUID(),
    otherHost: crypto.randomUUID(),
    guest: crypto.randomUUID(),
    admin: crypto.randomUUID(),
  };
  const tokens: Record<string, string> = {};
  let propertyId = "";
  let client: any;
  let ip = 0;

  const TODAY_IST = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

  async function insertBooking(opts: { status?: string; startOffset?: number; nights?: number } = {}) {
    const ref = `PYN-CI-${tag}-${crypto.randomBytes(3).toString("hex")}`;
    const start = opts.startOffset ?? 0;
    const nights = opts.nights ?? 2;
    const breakdown = { host_payout: { net_payout_paise: 950000 } };
    const res = await client.query(
      `INSERT INTO bookings (booking_ref, guest_name, guest_id, guest_email, property_id, status,
                             check_in, check_out, total_amount, total_paid, payment_id, price_breakdown)
       VALUES ($1, 'Guest', $2, $3, $4, $5, ${TODAY_IST} + $6::int, ${TODAY_IST} + $6::int + $7::int,
               12000, 12000, $8, $9)
       RETURNING id, booking_ref;`,
      [ref, ids.guest, `guest-${tag}@example.com`, propertyId, opts.status ?? "Confirmed", start, nights,
       `pay_ci_${tag}_${ref.slice(-6)}`, JSON.stringify(breakdown)]
    );
    return res.rows[0] as { id: string; booking_ref: string };
  }

  async function row(id: string) {
    return (
      await client.query(
        `SELECT status, checked_in_at, checked_in_by, check_in_source, cancellation_status, no_show_reported_at
         FROM bookings WHERE id = $1;`,
        [id]
      )
    ).rows[0];
  }

  async function payoutsFor(id: string) {
    return (await client.query(`SELECT status, amount_paise FROM payouts WHERE booking_id = $1;`, [id])).rows;
  }

  function call(who: string, bookingRef: string, body: unknown, extraHeaders: Record<string, string> = {}) {
    return checkInRoute(
      new Request(`http://localhost:3000/api/host/bookings/${bookingRef}/check-in`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${tokens[who]}`,
          "cf-connecting-ip": `10.66.0.${++ip % 250}`,
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: bookingRef }) }
    );
  }

  beforeAll(async () => {
    client = await pool.connect();
    const users: Array<[string, string, string]> = [
      [ids.host, "Owner Host", "host"],
      [ids.otherHost, "Other Host", "host"],
      [ids.guest, "Guest", "guest"],
      [ids.admin, "Ops Admin", "super_admin"],
    ];
    for (const [id, name, role] of users) {
      await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, $3, $4, true);`, [
        id,
        `${role}-${id.slice(0, 8)}-${tag}@example.com`,
        name,
        role,
      ]);
    }
    propertyId = (
      await client.query(
        `INSERT INTO properties (owner_id, host_id, title, city, state) VALUES ($1, $1, 'Check-in Villa', 'Hampi', 'Karnataka') RETURNING id;`,
        [ids.host]
      )
    ).rows[0].id;

    tokens.host = await createPersistentSession({ id: ids.host, full_name: "Owner Host", email: `h-${tag}@example.com`, role: "host", verified: true } as any);
    tokens.otherHost = await createPersistentSession({ id: ids.otherHost, full_name: "Other", email: `o-${tag}@example.com`, role: "host", verified: true } as any);
    tokens.guest = await createPersistentSession({ id: ids.guest, full_name: "Guest", email: `guest-${tag}@example.com`, role: "guest", verified: true } as any);
    tokens.admin = await createPersistentSession({
      id: ids.admin,
      full_name: "Ops Admin",
      email: `a-${tag}@example.com`,
      role: "super_admin",
      verified: true,
      mfa_enrolled: true,
    } as any);
  });

  afterAll(() => client?.release());

  it("the owning host checks the guest in on the check-in date", async () => {
    const b = await insertBooking();
    const res = await call("host", b.booking_ref, { action: "check_in" });
    expect(res.status).toBe(200);
    const data = await res.json();
    const r = await row(b.id);
    expect(r.status).toBe("Checked-in");
    expect(r.check_in_source).toBe("HOST");
    expect(r.checked_in_by).toBe(ids.host);
    const delayMs = new Date(data.payoutEligibleAt).getTime() - new Date(r.checked_in_at).getTime();
    expect(delayMs).toBe(24 * 3600 * 1000);
    const ev = await client.query(`SELECT count(*)::int AS n FROM booking_events WHERE booking_id = $1 AND event_type = 'GUEST_CHECKED_IN';`, [b.id]);
    expect(ev.rows[0].n).toBe(1);
  });

  it("a second check-in is refused", async () => {
    const b = await insertBooking();
    expect((await call("host", b.booking_ref, { action: "check_in" })).status).toBe(200);
    expect((await call("host", b.booking_ref, { action: "check_in" })).status).toBe(409);
  });

  it("another host, a guest and unauthenticated callers cannot check in", async () => {
    const b = await insertBooking();
    expect((await call("otherHost", b.booking_ref, { action: "check_in" })).status).toBe(404);
    expect((await call("guest", b.booking_ref, { action: "check_in" })).status).toBe(403);
    tokens.none = "invalid-token";
    expect([401, 403]).toContain((await call("none", b.booking_ref, { action: "check_in" })).status);
    expect((await row(b.id)).status).toBe("Confirmed");
  });

  it("check-in is refused before the check-in date, after the stay, and for unpaid or cancelled bookings", async () => {
    const early = await insertBooking({ startOffset: 1 });
    expect((await call("host", early.booking_ref, { action: "check_in" })).status).toBe(409);
    const ended = await insertBooking({ startOffset: -3, nights: 2 });
    expect((await call("host", ended.booking_ref, { action: "check_in" })).status).toBe(409);
    const unpaid = await insertBooking({ status: "Pending Payment" });
    expect((await call("host", unpaid.booking_ref, { action: "check_in" })).status).toBe(409);
    const review = await insertBooking();
    await client.query(`UPDATE bookings SET cancellation_status = 'CANCELLATION_REVIEW' WHERE id = $1;`, [review.id]);
    expect((await call("host", review.booking_ref, { action: "check_in" })).status).toBe(409);
    for (const b of [early, ended, unpaid, review]) expect((await row(b.id)).checked_in_at).toBeNull();
  });

  it("an admin needs step-up, and is recorded as ADMIN", async () => {
    const b = await insertBooking();
    const noStepUp = await call("admin", b.booking_ref, { action: "check_in" }, { "x-require-stepup": "1" });
    expect(noStepUp.status).toBe(403);
    expect((await row(b.id)).status).toBe("Confirmed");
    expect((await call("admin", b.booking_ref, { action: "check_in" })).status).toBe(200);
    expect((await row(b.id)).check_in_source).toBe("ADMIN");
  });

  it("the payout is scheduled only after 24h from check-in", async () => {
    const recent = await insertBooking();
    const old = await insertBooking({ startOffset: -1, nights: 3 });
    expect((await call("host", recent.booking_ref, { action: "check_in" })).status).toBe(200);
    expect((await call("host", old.booking_ref, { action: "check_in" })).status).toBe(200);
    await client.query(`UPDATE bookings SET checked_in_at = now() - interval '25 hours' WHERE id = $1;`, [old.id]);

    await schedulePayoutsForCompletedBookings();
    expect(await payoutsFor(recent.id)).toHaveLength(0);
    const p = await payoutsFor(old.id);
    expect(p).toHaveLength(1);
    expect(p[0].status).toBe("SCHEDULED");
    expect(Number(p[0].amount_paise)).toBe(950000);
  });

  it("a guest dispute after check-in blocks the payout", async () => {
    const b = await insertBooking({ startOffset: -1, nights: 3 });
    expect((await call("host", b.booking_ref, { action: "check_in" })).status).toBe(200);
    const dispute = await patchBookings(
      new Request("http://localhost:3000/api/bookings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: `payana_session=${tokens.guest}` },
        body: JSON.stringify({ bookingRef: b.booking_ref, status: "Escrow Frozen / Dispute Raised", disputeReason: "Room not as described" }),
      })
    );
    expect(dispute.status).toBe(200);
    await client.query(`UPDATE bookings SET checked_in_at = now() - interval '25 hours' WHERE id = $1;`, [b.id]);
    await schedulePayoutsForCompletedBookings();
    expect(await payoutsFor(b.id)).toHaveLength(0);
  });

  it("a no-show goes to cancellation review without cancelling, and blocks a later check-in", async () => {
    const b = await insertBooking();
    const res = await call("host", b.booking_ref, { action: "no_show", note: "Guest unreachable" });
    expect(res.status).toBe(200);
    const r = await row(b.id);
    expect(r.status).toBe("Confirmed");
    expect(r.cancellation_status).toBe("CANCELLATION_REVIEW");
    expect(r.no_show_reported_at).not.toBeNull();
    expect((await call("host", b.booking_ref, { action: "check_in" })).status).toBe(409);
    const refunds = await client.query(`SELECT count(*)::int AS n FROM refunds WHERE booking_id = $1;`, [b.id]);
    expect(refunds.rows[0].n).toBe(0);
  });

  it("a no-show cannot be reported before the check-in date or by another host", async () => {
    const early = await insertBooking({ startOffset: 2 });
    expect((await call("host", early.booking_ref, { action: "no_show" })).status).toBe(409);
    const b = await insertBooking();
    expect((await call("otherHost", b.booking_ref, { action: "no_show" })).status).toBe(404);
    expect((await row(b.id)).cancellation_status).toBeNull();
  });

  it("unknown actions are rejected", async () => {
    const b = await insertBooking();
    expect((await call("host", b.booking_ref, { action: "complete" })).status).toBe(400);
  });
});
