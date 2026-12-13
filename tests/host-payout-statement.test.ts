import { describe, it, expect, beforeAll } from "vitest";
import crypto from "crypto";
import { GET as getStatement } from "@/app/api/host/payouts/route";
import { sql } from "@/lib/db";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * Host payout statement: the host's own payouts only, grouped by the month paid (or scheduled),
 * amounts from the stored price snapshot, safe CSV download.
 */
function cookieFor(id: string, role: string) {
  const payload: any = { id, email: `${role}-${id.slice(0, 6)}@example.com`, full_name: role, role, verified: true };
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: id,
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at: null,
    revoked: false,
    user: payload,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const get = (cookie: string, query = "") =>
  getStatement(new Request(`http://localhost:3000/api/host/payouts${query}`, { headers: { cookie } }));

const breakdown = (netPaise: number) =>
  JSON.stringify({
    nights: 2,
    room_tariff_paise: 1000000,
    discount_paise: 50000,
    cleaning_fee_paise: 50000,
    host_payout: {
      host_fee_paise: 40000,
      host_fee_gst_paise: 7200,
      tds_194o_paise: 0,
      gst_tcs_paise: 0,
      net_payout_paise: netPaise,
    },
  });

describe.skipIf(!sql)("Host payout statement (real PostgreSQL)", () => {
  const hostId = crypto.randomUUID();
  const otherHostId = crypto.randomUUID();
  const guestId = crypto.randomUUID();
  const propertyId = crypto.randomUUID();
  const otherPropertyId = crypto.randomUUID();
  let host: string;
  let otherHost: string;

  beforeAll(async () => {
    await sql`
      INSERT INTO users (id, full_name, email, role) VALUES
        (${hostId}, 'Statement Host', ${`sh-${hostId}@example.com`}, 'host'),
        (${otherHostId}, 'Other Host', ${`oh-${otherHostId}@example.com`}, 'host'),
        (${guestId}, 'Statement Guest', ${`sg-${guestId}@example.com`}, 'guest');
    `;
    await sql`
      INSERT INTO properties (id, title, nightly_price, status, host_id) VALUES
        (${propertyId}, '=HYPERLINK("http://evil")', 5000, 'Active', ${hostId}),
        (${otherPropertyId}, 'Other Stay', 5000, 'Active', ${otherHostId});
    `;
    await sql`
      INSERT INTO host_profiles (host_id, bank_name, bank_account_last4, bank_verified)
      VALUES (${hostId}, 'Canara Bank', '7788', true)
      ON CONFLICT (host_id) DO UPDATE SET bank_name = 'Canara Bank', bank_account_last4 = '7788', bank_verified = true;
    `;

    const mk = async (ref: string, prop: string, net: number) => {
      const [b] = await sql`
        INSERT INTO bookings (booking_ref, guest_name, guest_id, property_id, status, check_in, check_out,
                              total_amount, total_paid, price_breakdown)
        VALUES (${ref}, 'Guest', ${guestId}, ${prop}, 'Completed', '2026-11-03', '2026-11-05', 11000, 11000, ${breakdown(net)}::jsonb)
        RETURNING id;
      `;
      return b.id;
    };
    const tag = hostId.slice(0, 6).toUpperCase();
    const bPaid = await mk(`ST-${tag}-1`, propertyId, 952800);
    const bSched = await mk(`ST-${tag}-2`, propertyId, 400000);
    const bHold = await mk(`ST-${tag}-3`, propertyId, 300000);
    const bOther = await mk(`ST-${tag}-4`, otherPropertyId, 999900);

    await sql`
      INSERT INTO payouts (payout_batch_id, host_id, booking_id, amount_paise, amount_inr, status, utr, paid_at, created_at)
      VALUES ('B1', ${hostId}, ${bPaid}, 952800, 9528, 'PAID', ${"UTR" + tag + "000001"}, '2026-11-20T10:00:00+05:30', '2026-11-10T10:00:00+05:30');
    `;
    await sql`
      INSERT INTO payouts (payout_batch_id, host_id, booking_id, amount_paise, amount_inr, status, hold_reason, created_at) VALUES
        ('PENDING_BATCH', ${hostId}, ${bSched}, 400000, 4000, 'SCHEDULED', NULL, '2026-12-02T10:00:00+05:30'),
        ('PENDING_BATCH', ${hostId}, ${bHold}, 300000, 3000, 'ON_HOLD', 'internal note: suspected fraud', '2026-12-03T10:00:00+05:30'),
        ('PENDING_BATCH', ${otherHostId}, ${bOther}, 999900, 9999, 'SCHEDULED', NULL, '2026-12-02T10:00:00+05:30');
    `;
    host = cookieFor(hostId, "host");
    otherHost = cookieFor(otherHostId, "host");
  });

  it("shows only the month's payouts with amounts from the price snapshot", async () => {
    const res = await get(host, "?month=2026-11");
    expect(res.status).toBe(200);
    const s = await res.json();
    expect(s.rows).toHaveLength(1);
    const r = s.rows[0];
    expect(r.status).toBe("PAID");
    expect(r.netPayoutPaise).toBe(952800);
    expect(r.stayEarningsPaise).toBe(1000000 - 50000 + 50000);
    expect(r.payanaFeePaise).toBe(40000);
    expect(r.utr).toMatch(/^UTR/);
    expect(s.totals.paidPaise).toBe(952800);
    expect(s.bank).toEqual({ bankName: "Canara Bank", accountLast4: "7788", verified: true });
    expect(s.months).toEqual(expect.arrayContaining(["2026-11", "2026-12"]));
    // Outstanding is across all months, own payouts only.
    expect(s.outstanding.scheduledPaise).toBe(400000);
    expect(s.outstanding.onHoldPaise).toBe(300000);
  });

  it("never shows another host's payouts or internal hold notes", async () => {
    const s = await (await get(host, "?month=2026-12")).json();
    expect(s.rows.map((r: any) => r.netPayoutPaise).sort()).toEqual([300000, 400000]);
    expect(JSON.stringify(s)).not.toContain("suspected fraud");
    expect(JSON.stringify(s)).not.toContain("999900");

    const other = await (await get(otherHost, "?month=2026-12")).json();
    expect(other.rows).toHaveLength(1);
    expect(other.rows[0].netPayoutPaise).toBe(999900);
  });

  it("CSV download is no-store and neutralises spreadsheet formulas", async () => {
    const res = await get(host, "?month=2026-11&format=csv");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const csv = await res.text();
    expect(csv).toContain("9528.00");
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(csv).toContain("'=HYPERLINK");
  });

  it("guests get 403 and bad months get 400", async () => {
    expect((await get(cookieFor(guestId, "guest"), "?month=2026-11")).status).toBe(403);
    expect((await get(host, "?month=2026-13")).status).toBe(400);
    expect((await get(host, "?month=nov")).status).toBe(400);
  });
});
