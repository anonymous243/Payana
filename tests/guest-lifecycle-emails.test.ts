import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { sendGuestLifecycleEmails, preArrivalEmail, reviewRequestEmail } from "@/lib/guestLifecycleEmails";
import { GET as cronGet, POST as cronPost } from "@/app/api/cron/guest-emails/route";
import { POST as reviewPost } from "@/app/api/reviews/route";
import { GET as bookingsGet } from "@/app/api/bookings/route";

/**
 * Pre-arrival reminder + review request: right bookings only, once each, retried on failure;
 * guests can write a review from My Trips (by booking ref) and see their own rating.
 */
const run = pool ? describe : describe.skip;

run("Guest lifecycle emails and reviews (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const guest = crypto.randomUUID();
  const host = crypto.randomUUID();
  const email = `life-${tag}@example.com`;
  let token = "";
  let client: any;
  let prop = "";
  const ref = (k: string) => `PYN-LC-${tag}-${k}`;

  async function booking(k: string, status: string, ciOffset: number, coOffset: number) {
    await client.query(
      `INSERT INTO bookings (booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out, total_amount, total_paid)
       VALUES ($1, 'Asha <b>', $2, $3, $4, $5,
               (now() AT TIME ZONE 'Asia/Kolkata')::date + $6::int, (now() AT TIME ZONE 'Asia/Kolkata')::date + $7::int, 5000, 5000);`,
      [ref(k), guest, email, prop, status, ciOffset, coOffset]
    );
  }
  const marker = async (k: string) =>
    (await client.query(`SELECT pre_arrival_email_at, review_request_email_at FROM bookings WHERE booking_ref = $1`, [ref(k)])).rows[0];

  beforeAll(async () => {
    client = await pool.connect();
    await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, 'Asha', 'guest', true), ($3, $4, 'Host', 'host', true);`, [
      guest,
      email,
      host,
      `life-host-${tag}@example.com`,
    ]);
    token = await createPersistentSession({ id: guest, full_name: "Asha", email, role: "guest", verified: true } as any);
    prop = (
      await client.query(
        `INSERT INTO properties (owner_id, host_id, title, city, state, status) VALUES ($1, $1, 'Lifecycle Villa', 'Coorg', 'Karnataka', 'Active') RETURNING id;`,
        [host]
      )
    ).rows[0].id;
    await booking("soon", "Confirmed", 2, 4);
    await booking("tomorrow", "Confirmed", 1, 3);
    await booking("later", "Confirmed", 6, 8);
    await booking("cancelled", "Cancelled", 2, 4);
    await booking("done", "Completed", -4, -2);
    await booking("reviewed", "Completed", -4, -2);
    await booking("old", "Completed", -20, -18);
    const reviewedId = (await client.query(`SELECT id FROM bookings WHERE booking_ref = $1`, [ref("reviewed")])).rows[0].id;
    await client.query(`INSERT INTO reviews (booking_id, property_id, user_id, rating, comment, status) VALUES ($1, $2, $3, 5, 'Lovely stay overall', 'APPROVED');`, [
      reviewedId,
      prop,
      guest,
    ]);
  });

  afterAll(async () => {
    client.release();
  });

  it("sends each email to the right bookings, once", async () => {
    await sendGuestLifecycleEmails();
    expect((await marker("soon")).pre_arrival_email_at).not.toBeNull();
    expect((await marker("tomorrow")).pre_arrival_email_at).not.toBeNull();
    expect((await marker("later")).pre_arrival_email_at).toBeNull();
    expect((await marker("cancelled")).pre_arrival_email_at).toBeNull();
    expect((await marker("done")).review_request_email_at).not.toBeNull();
    expect((await marker("reviewed")).review_request_email_at).toBeNull();
    expect((await marker("old")).review_request_email_at).toBeNull();

    const first = (await marker("soon")).pre_arrival_email_at;
    await sendGuestLifecycleEmails();
    expect((await marker("soon")).pre_arrival_email_at).toEqual(first); // not sent again
  });

  it("emails escape names, link to Payana messages and never carry a phone number", () => {
    const b = { booking_ref: "PYN-1", guest_name: "<script>x</script>", guests: 2, title: "Villa <i>", city: "Coorg", check_in: "2026-12-20", check_out: "2026-12-22", check_in_time: "14:00" };
    const pre = preArrivalEmail(b).html;
    expect(pre).not.toContain("<script>");
    expect(pre).toContain("&lt;script&gt;");
    expect(pre).toContain("https://payana.in/messages/PYN-1");
    expect(pre).toContain("2:00 PM");
    expect(pre).not.toMatch(/tel:|wa\.me/);
    expect(reviewRequestEmail(b).html).toContain("https://payana.in/trips?review=PYN-1");
  });

  it("cron route: POST with CRON_SECRET only", async () => {
    expect((await cronGet()).status).toBe(405);
    expect((await cronPost(new Request("http://localhost:3000/api/cron/guest-emails", { method: "POST" }))).status).toBe(401);
    const ok = await cronPost(
      new Request("http://localhost:3000/api/cron/guest-emails", { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET || "" } })
    );
    expect(ok.status).toBe(process.env.CRON_SECRET ? 200 : 401);
  });

  it("guest writes a review by booking ref; My Trips shows their rating; only once", async () => {
    const post = (bookingId: string) =>
      reviewPost(
        new Request("http://localhost:3000/api/reviews", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: `payana_session=${token}` },
          body: JSON.stringify({ bookingId, rating: 4, cleanliness: 5, comment: "Great hosts and a quiet place." }),
        })
      );
    expect((await post(ref("done"))).status).toBe(201);
    expect((await post(ref("done"))).status).toBe(400);
    expect((await post("not-a-real-id")).status).toBe(404);
    expect((await post(ref("later"))).status).toBe(400); // not completed

    const res = await bookingsGet(new Request("http://localhost:3000/api/bookings", { headers: { Cookie: `payana_session=${token}` } }));
    const rows = (await res.json()).bookings as any[];
    expect(Number(rows.find((b) => b.booking_ref === ref("done")).my_review_rating)).toBe(4);
    expect(rows.find((b) => b.booking_ref === ref("later")).my_review_rating).toBeNull();
  });
});
