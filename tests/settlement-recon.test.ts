import { describe, it, expect, vi } from "vitest";
import crypto from "crypto";

// Razorpay is mocked: the settlement report returns whatever `reportItems` holds.
let reportItems: any[] = [];
vi.mock("@/lib/payments/razorpay", async (orig) => {
  const actual: any = await orig();
  return {
    ...actual,
    isRazorpayLive: true,
    getRazorpayClient: () => ({ settlements: { reports: async () => ({ entity: "collection", count: reportItems.length, items: reportItems }) } }),
  };
});

import { reconcile, normaliseReconItem, isValidReconDate, runSettlementRecon } from "@/lib/finance/settlementRecon";
import { GET } from "@/app/api/admin/finance/settlements/route";
import { sql } from "@/lib/db";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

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

const get = (date: string, cookie?: string) =>
  GET(
    new Request(`http://localhost:3000/api/admin/finance/settlements?date=${date}`, {
      headers: { Host: "localhost:3000", ...(cookie ? { cookie } : {}) },
    })
  );

const pay = (id: string, amount: number, extra: any = {}) =>
  normaliseReconItem({ entity_id: id, type: "payment", amount, credit: amount - 236, debit: 0, fee: 200, tax: 36, settlement_id: "setl_1", settlement_utr: "UTR1", ...extra });
const refund = (id: string, amount: number, paymentId: string) =>
  normaliseReconItem({ entity_id: id, type: "refund", amount, credit: 0, debit: amount, fee: 0, tax: 0, payment_id: paymentId, settlement_id: "setl_1" });

describe("settlement reconcile (pure)", () => {
  const bookings = [
    { id: "b1", bookingRef: "PYN-A", status: "Confirmed", paidPaise: 945000, paymentId: "pay_1", orderId: "order_1" },
    { id: "b2", bookingRef: "PYN-B", status: "Pending Payment", paidPaise: 500000, paymentId: null, orderId: "order_2" },
    { id: "b3", bookingRef: "PYN-C", status: "Cancelled", paidPaise: 300000, paymentId: "pay_3", orderId: "order_3" },
  ];
  const refunds = [
    { id: "r1", bookingId: "b3", razorpayRefundId: "rfnd_1", amountPaise: 300000, status: "REFUNDED" },
    { id: "r2", bookingId: "b3", razorpayRefundId: "rfnd_2", amountPaise: 1000, status: "PROCESSING" },
  ];

  const summary = reconcile(
    "2027-01-10",
    [
      pay("pay_1", 945000),
      pay("pay_9", 100000), // unknown
      pay("pay_2", 500000, { order_id: "order_2" }), // matched by order, booking not confirmed
      pay("pay_3", 299900), // amount differs
      refund("rfnd_1", 300000, "pay_3"),
      refund("rfnd_2", 1000, "pay_3"),
      refund("rfnd_9", 500, "pay_1"),
      normaliseReconItem({ entity_id: "adj_1", type: "adjustment", amount: 100, credit: 100, debit: 0 }),
    ],
    bookings,
    refunds
  );
  const byId = Object.fromEntries(summary.rows.map((r) => [r.entityId, r]));

  it("matches each entry to the right status", () => {
    expect(byId.pay_1.status).toBe("OK");
    expect(byId.pay_1.bookingRef).toBe("PYN-A");
    expect(byId.pay_9.status).toBe("NO_BOOKING");
    expect(byId.pay_2.status).toBe("BOOKING_NOT_CONFIRMED");
    expect(byId.pay_2.bookingRef).toBe("PYN-B");
    expect(byId.pay_3.status).toBe("AMOUNT_MISMATCH");
    expect(byId.pay_3.ourAmountPaise).toBe(300000);
    expect(byId.rfnd_1.status).toBe("OK");
    expect(byId.rfnd_1.bookingRef).toBe("PYN-C");
    expect(byId.rfnd_2.status).toBe("REFUND_NOT_MARKED_DONE");
    expect(byId.rfnd_9.status).toBe("NO_REFUND_RECORD");
    expect(byId.adj_1.status).toBe("OTHER");
  });

  it("totals come straight from Razorpay's figures", () => {
    expect(summary.totals.paymentsPaise).toBe(945000 + 100000 + 500000 + 299900);
    expect(summary.totals.refundsPaise).toBe(300000 + 1000 + 500);
    expect(summary.totals.feesPaise).toBe(800);
    expect(summary.totals.taxPaise).toBe(144);
    expect(summary.totals.netPaise).toBe(summary.totals.creditPaise - summary.totals.debitPaise);
    expect(summary.settlements).toEqual([{ settlementId: "setl_1", utr: "UTR1", entries: 7 }]);
  });

  it("lists problems before matches", () => {
    const firstOk = summary.rows.findIndex((r) => r.status === "OK");
    expect(summary.rows.slice(firstOk).every((r) => r.status === "OK")).toBe(true);
    expect(summary.counts.OK).toBe(2);
  });

  it("validates dates strictly", () => {
    expect(isValidReconDate("2027-01-10")).toBe(true);
    expect(isValidReconDate("2027-02-30")).toBe(false);
    expect(isValidReconDate("2027-1-10")).toBe(false);
    expect(isValidReconDate("x")).toBe(false);
  });
});

describe("settlements API access", () => {
  it("requires an admin with finance:read", async () => {
    expect((await get("2026-12-01")).status).toBe(401);
    expect((await get("2026-12-01", cookieFor("guest"))).status).toBe(403);
    expect((await get("2026-12-01", cookieFor("host"))).status).toBe(403);
  });

  it("rejects bad and future dates", async () => {
    const c = cookieFor("finance");
    expect((await get("2026-13-01", c)).status).toBe(400);
    expect((await get("2999-01-01", c)).status).toBe(400);
  });
});

describe.skipIf(!sql)("settlement recon against the database (real PostgreSQL)", () => {
  it("finds our bookings and refunds by Razorpay ids", async () => {
    const tag = crypto.randomUUID().slice(0, 8).toUpperCase();
    const [prop] = await sql`INSERT INTO properties (title, status) VALUES ('Recon stay', 'Active') RETURNING id`;
    const [b] = await sql`
      INSERT INTO bookings (booking_ref, guest_name, total_amount, total_paid, status, payment_id, razorpay_order_id,
                            property_id, check_in, check_out)
      VALUES (${"RC-" + tag}, 'Guest', 9450, 9450, 'Cancelled', ${"pay_" + tag}, ${"order_" + tag}, ${prop.id},
              '2027-01-10', '2027-01-12')
      RETURNING id::text AS id;
    `;
    await sql`
      INSERT INTO refunds (booking_id, payment_id, amount_inr, idempotency_key, razorpay_refund_id, status, created_by)
      VALUES (${b.id}::uuid, ${"pay_" + tag}, 9450, ${"k_" + tag}, ${"rfnd_" + tag}, 'REFUNDED', 'TEST');
    `;
    reportItems = [
      { entity_id: `pay_${tag}`, type: "payment", amount: 945000, credit: 940000, debit: 0, fee: 4237, tax: 763, order_id: `order_${tag}` },
      { entity_id: `rfnd_${tag}`, type: "refund", amount: 945000, credit: 0, debit: 945000, payment_id: `pay_${tag}` },
      { entity_id: `pay_unknown_${tag}`, type: "payment", amount: 100, credit: 100, debit: 0 },
    ];

    const s = await runSettlementRecon("2026-12-01");
    const byId = Object.fromEntries(s.rows.map((r) => [r.entityId, r]));
    expect(byId[`pay_${tag}`].status).toBe("OK");
    expect(byId[`pay_${tag}`].bookingId).toBe(b.id);
    expect(byId[`rfnd_${tag}`].status).toBe("OK");
    expect(byId[`pay_unknown_${tag}`].status).toBe("NO_BOOKING");

    const res = await get("2026-12-01", cookieFor("read_only"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});
