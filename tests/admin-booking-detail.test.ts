import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { GET } from "@/app/api/admin/bookings/[id]/route";

const run = pool ? describe : describe.skip;

run("Admin booking detail (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids = { host: crypto.randomUUID(), guest: crypto.randomUUID(), sup: crypto.randomUUID(), ro: crypto.randomUUID(), g2: crypto.randomUUID() };
  const tokens: Record<string, string> = {};
  let client: any;
  let bookingId = "";
  const ref = `PYN-BD-${tag}`;
  const orderId = `order_bd_${tag}`;

  const get = (who: string, key: string) =>
    GET(new Request(`http://localhost:3000/api/admin/bookings/${key}`, { headers: { Cookie: `payana_session=${tokens[who]}` } }), {
      params: Promise.resolve({ id: key }),
    });

  beforeAll(async () => {
    client = await pool.connect();
    for (const [id, role] of [[ids.host, "host"], [ids.guest, "guest"], [ids.sup, "support"], [ids.ro, "read_only"], [ids.g2, "guest"]] as const) {
      await client.query(`INSERT INTO users (id, email, full_name, role, verified, phone) VALUES ($1, $2, $3, $4, true, $5);`, [
        id, `${role}-${id.slice(0, 6)}-${tag}@example.com`, `${role} user`, role, `+9199${String(crypto.randomInt(10_000_000, 99_999_999))}`,
      ]);
    }
    const prop = await client.query(
      `INSERT INTO properties (owner_id, host_id, title, city, state) VALUES ($1, $1, 'Detail Villa', 'Hampi', 'Karnataka') RETURNING id;`,
      [ids.host]
    );
    const breakdown = {
      pricing_version: "3.0", nights: 2, units_booked: 1, room_tariff_paise: 1000000, room_gst_paise: 50000, cleaning_fee_paise: 0,
      guest_fee_paise: 50000, guest_fee_gst_paise: 9000, discount_paise: 0, total_payable_paise: 1109000,
      host_payout: { host_fee_paise: 40000, host_fee_gst_paise: 7200, tds_194o_paise: 0, gst_tcs_paise: 0, net_payout_paise: 952800 },
    };
    const snapshot = { policy_id: "p1", name: "MODERATE", display_name: "Moderate", check_in_time: "14:00", tiers: [{ cutoff_hours: 120, refund_room_rate_bps: 10000, refund_cleaning_fee: true, refund_platform_fee: false, guest_explanation: "Full room refund", tier_order: 1 }] };
    bookingId = (
      await client.query(
        `INSERT INTO bookings (booking_ref, guest_name, guest_id, guest_email, guest_phone, property_id, status, check_in, check_out,
                               total_amount, total_paid, payment_id, razorpay_order_id, price_breakdown, cancellation_policy_snapshot)
         VALUES ($1, 'Asha Guest', $2, $3, '+919812345678', $4, 'Confirmed', current_date + 10, current_date + 12,
                 11090, 11090, $5, $6, $7, $8) RETURNING id;`,
        [ref, ids.guest, `asha-${tag}@example.com`, prop.rows[0].id, `pay_bd_${tag}`, orderId, JSON.stringify(breakdown), JSON.stringify(snapshot)]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO refunds (booking_id, payment_id, amount_inr, status, idempotency_key, reason) VALUES
         ($1, $2, 1000, 'REFUNDED', $3, 'Goodwill'), ($1, $2, 500, 'PENDING', $4, 'Partial'), ($1, $2, 300, 'FAILED', $5, 'Bad');`,
      [bookingId, `pay_bd_${tag}`, `rf1-${tag}`, `rf2-${tag}`, `rf3-${tag}`]
    );
    await client.query(`INSERT INTO payouts (payout_batch_id, host_id, booking_id, amount_paise, amount_inr, status) VALUES ('PENDING_BATCH', $1, $2, 952800, 9528, 'SCHEDULED');`, [ids.host, bookingId]);
    await client.query(
      `INSERT INTO processed_webhook_events (event_id, event_type, source, order_id, payment_id, amount_inr, signature_valid, status, payload)
       VALUES ($1, 'payment.captured', 'webhook', $2, $3, 11090, true, 'PROCESSED', '{"secret":"never-returned"}');`,
      [`evt_bd_${tag}`, orderId, `pay_bd_${tag}`]
    );
    await client.query(
      `INSERT INTO booking_events (booking_id, event_type, old_status, new_status, reason) VALUES ($1, 'PAYMENT_CONFIRMED', 'Pending Payment', 'Confirmed', 'Verified');`,
      [bookingId]
    );
    tokens.sup = await createPersistentSession({ id: ids.sup, full_name: "Sup", email: "s@example.com", role: "support", verified: true, mfa_enrolled: true } as any);
    tokens.ro = await createPersistentSession({ id: ids.ro, full_name: "RO", email: "r@example.com", role: "read_only", verified: true, mfa_enrolled: true } as any);
    tokens.host = await createPersistentSession({ id: ids.host, full_name: "Host", email: "h@example.com", role: "host", verified: true } as any);
    tokens.guest = await createPersistentSession({ id: ids.g2, full_name: "G", email: "g@example.com", role: "guest", verified: true } as any);
  });

  afterAll(() => client?.release());

  it("returns everything support needs, by ref or id", async () => {
    const res = await get("sup", ref);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const d = await res.json();
    expect(d.booking.bookingRef).toBe(ref);
    expect(d.booking.razorpayOrderId).toBe(orderId);
    expect(d.property.title).toBe("Detail Villa");
    expect(d.guest.email).toBe(`asha-${tag}@example.com`);
    expect(d.priceBreakdown.host_payout.net_payout_paise).toBe(952800);
    expect(d.cancellationSnapshot.display_name).toBe("Moderate");
    expect(d.money).toEqual({ totalPaise: 1109000, paidPaise: 1109000, refundedPaise: 100000, refundPendingPaise: 50000, refundableLeftPaise: 959000 });
    expect(d.refunds).toHaveLength(3);
    expect(d.payouts[0]).toMatchObject({ status: "SCHEDULED", amountPaise: 952800 });
    expect(d.payments).toHaveLength(1);
    expect(JSON.stringify(d)).not.toContain("never-returned");
    expect(d.timeline[0].type).toBe("PAYMENT_CONFIRMED");
    expect((await get("sup", bookingId)).status).toBe(200);
  });

  it("read-only admins see masked contact details", async () => {
    const d = await (await get("ro", ref)).json();
    expect(d.guest.email).not.toContain(`asha-${tag}`);
    expect(d.guest.phone).not.toContain("12345678");
    expect(d.host.email).not.toContain("host-");
  });

  it("hosts, guests and strangers are refused; unknown booking is 404", async () => {
    expect((await get("host", ref)).status).toBe(403);
    expect((await get("guest", ref)).status).toBe(403);
    tokens.none = "nope";
    expect([401, 403]).toContain((await get("none", ref)).status);
    expect((await get("sup", `PYN-NOPE-${tag}`)).status).toBe(404);
  });

  it("each view is written to the audit log", async () => {
    const r = await client.query(`SELECT count(*)::int AS n FROM audit_logs WHERE event_type = 'BOOKING_DETAIL_VIEWED' AND reference_id = $1;`, [ref]);
    expect(r.rows[0].n).toBeGreaterThanOrEqual(2);
  });
});
