import { describe, it, expect, beforeEach } from "vitest";
import crypto from "crypto";
import { GET as listGet } from "@/app/api/admin/finance/payment-problems/route";
import { POST as actionPost } from "@/app/api/admin/finance/payment-problems/action/route";
import { sql } from "@/lib/db";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * Payment problems queue: lists every booking where money and booking disagree, never refunds
 * an overpayment twice, never confirms an underpaid booking, and only releases nights after
 * everything received is refunded. Real PostgreSQL.
 */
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

const headers = (cookie: string, extra: Record<string, string> = {}) => ({
  "Content-Type": "application/json",
  Host: "localhost:3000",
  Origin: "http://localhost:3000",
  cookie,
  ...extra,
});

describe.skipIf(!sql)("Payment problems queue (real PostgreSQL)", () => {
  const finance = cookieFor("finance");
  const readOnly = cookieFor("read_only");
  const support = cookieFor("support");

  beforeEach(() => clearMemoryAuditLogs());

  async function makeBooking(opts: {
    status: string;
    total: number;
    paid: number;
    review?: boolean;
    refundRequired?: boolean;
    excessPaise?: number;
    reason?: string;
  }) {
    const ref = `PP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const [prop] = await sql`INSERT INTO properties (title, status) VALUES ('PP stay', 'Active') RETURNING id`;
    const [b] = await sql`
      INSERT INTO bookings (booking_ref, guest_name, total_amount, total_paid, status, payment_review_required,
                            refund_required, excess_refund_paise, refund_reason, payment_id, razorpay_order_id,
                            property_id, check_in, check_out)
      VALUES (${ref}, 'Test Guest', ${opts.total}, ${opts.paid}, ${opts.status}, ${opts.review ?? true},
              ${opts.refundRequired ?? false}, ${opts.excessPaise ?? null}, ${opts.reason ?? null},
              ${"pay_" + ref}, ${"order_" + ref}, ${prop.id}, '2027-01-10', '2027-01-12')
      RETURNING id::text AS id;
    `;
    await sql`
      INSERT INTO inventory_allocations (property_id, allocation_date, allocated_units, status, booking_id)
      VALUES (${prop.id}, '2027-01-10', 1, 'HELD', ${b.id}::uuid), (${prop.id}, '2027-01-11', 1, 'HELD', ${b.id}::uuid);
    `;
    return { id: b.id as string, ref };
  }

  async function addRefund(bookingId: string, rupees: number, status: string, createdBy = "TEST") {
    await sql`
      INSERT INTO refunds (booking_id, payment_id, amount_inr, idempotency_key, status, created_by)
      VALUES (${bookingId}::uuid, 'pay_x', ${rupees}, ${"k_" + crypto.randomUUID()}, ${status}, ${createdBy});
    `;
  }

  const list = async (cookie = finance) => {
    const res = await listGet(new Request("http://localhost:3000/api/admin/finance/payment-problems", { headers: headers(cookie) }));
    return { status: res.status, data: res.status === 200 ? await res.json() : null };
  };
  const act = (body: Record<string, unknown>, cookie = finance, extra: Record<string, string> = {}) =>
    actionPost(
      new Request("http://localhost:3000/api/admin/finance/payment-problems/action", {
        method: "POST",
        headers: headers(cookie, extra),
        body: JSON.stringify(body),
      })
    );
  const find = (data: any, ref: string) => data.problems.find((p: any) => p.bookingRef === ref);

  it("lists underpaid, overpaid, late-no-room and failed-refund bookings, plus payments with no booking", async () => {
    const under = await makeBooking({ status: "NEEDS_REVIEW", total: 4200, paid: 4000, reason: "Underpayment detected" });
    const over = await makeBooking({ status: "Confirmed", total: 4200, paid: 4500, excessPaise: 30000 });
    const late = await makeBooking({ status: "Refund Pending", total: 4200, paid: 4200, refundRequired: true });
    const failed = await makeBooking({ status: "Cancelled", total: 4200, paid: 4200, review: false });
    await addRefund(failed.id, 4200, "FAILED");
    const fine = await makeBooking({ status: "Confirmed", total: 4200, paid: 4200, review: false });
    const orphanOrder = `order_orphan_${crypto.randomUUID().slice(0, 6)}`;
    await sql`
      INSERT INTO processed_webhook_events (event_id, event_type, payment_id, order_id, amount_inr, payload, status)
      VALUES (${"evt_" + crypto.randomUUID()}, 'payment.captured', 'pay_orphan', ${orphanOrder}, 999, '{}', 'PROCESSED');
    `;

    const { status, data } = await list();
    expect(status).toBe(200);
    expect(find(data, under.ref).kind).toBe("UNDERPAID");
    expect(find(data, over.ref).kind).toBe("OVERPAID");
    expect(find(data, late.ref).kind).toBe("LATE_NO_ROOM");
    expect(find(data, failed.ref).kind).toBe("REFUND_FAILED");
    expect(find(data, fine.ref)).toBeUndefined();
    expect(data.orphanPayments.some((o: any) => o.orderId === orphanOrder)).toBe(true);
  });

  it("overpaid: the auto-queued extra refund counts, so it cannot be refunded twice; then keep", async () => {
    const over = await makeBooking({ status: "Confirmed", total: 4200, paid: 4500, excessPaise: 30000 });
    // Without the excess refund, "keep" is refused.
    const early = await act({ bookingRef: over.ref, action: "keep", reason: "checked razorpay" });
    expect(early.status).toBe(409);

    await addRefund(over.id, 300, "PENDING", "SYSTEM_WEBHOOK_OVERPAYMENT");
    const p = find((await list()).data, over.ref);
    expect(p.activeRefundPaise).toBe(30000);
    expect(p.refundableLeftPaise).toBe(420000);
    expect(p.canKeep).toBe(true);
    expect(p.canCancel).toBe(false);

    const keep = await act({ bookingRef: over.ref, action: "keep", reason: "extra refund queued by webhook" });
    expect(keep.status).toBe(200);
    const [row] = await sql`SELECT status, payment_review_required FROM bookings WHERE id = ${over.id}::uuid`;
    expect(row.status).toBe("Confirmed");
    expect(row.payment_review_required).toBe(false);
    expect(getMemoryAuditLogs().some((l: any) => l.eventType === "PAYMENT_PROBLEM_RESOLVED")).toBe(true);
  });

  it("underpaid: cannot be kept; cancel only after a full refund; nights released", async () => {
    const under = await makeBooking({ status: "NEEDS_REVIEW", total: 4200, paid: 4000, reason: "Underpayment detected" });

    expect((await act({ bookingRef: under.ref, action: "keep", reason: "accept short pay" })).status).toBe(409);
    expect((await act({ bookingRef: under.ref, action: "cancel", reason: "close it" })).status).toBe(409);

    // More than was received is refused.
    expect((await act({ bookingRef: under.ref, action: "refund", amountPaise: 400001, reason: "refund all" })).status).toBe(409);

    const refund = await act({ bookingRef: under.ref, action: "refund", amountPaise: 400000, reason: "refund what we got" });
    expect(refund.status).toBe(200);
    const [r] = await sql`SELECT count(*)::int AS n, sum(amount_inr)::numeric AS s FROM refunds WHERE booking_id = ${under.id}::uuid`;
    expect(r.n).toBe(1);
    expect(Number(r.s)).toBe(4000);

    // Nothing left: a second refund is refused.
    expect((await act({ bookingRef: under.ref, action: "refund", amountPaise: 100, reason: "again" })).status).toBe(409);

    const cancel = await act({ bookingRef: under.ref, action: "cancel", reason: "refunded in full" });
    expect(cancel.status).toBe(200);
    const [b] = await sql`SELECT status, payment_review_required, refund_required FROM bookings WHERE id = ${under.id}::uuid`;
    expect(b.status).toBe("Cancelled");
    expect(b.payment_review_required).toBe(false);
    const allocs = await sql`SELECT DISTINCT status FROM inventory_allocations WHERE booking_id = ${under.id}::uuid`;
    expect(allocs.map((a: any) => a.status)).toEqual(["RELEASED"]);
  });

  it("refuses bookings with no open problem, missing reasons and unknown actions", async () => {
    const fine = await makeBooking({ status: "Confirmed", total: 4200, paid: 4200, review: false });
    expect((await act({ bookingRef: fine.ref, action: "refund", amountPaise: 100, reason: "just because" })).status).toBe(409);
    const under = await makeBooking({ status: "NEEDS_REVIEW", total: 4200, paid: 4000 });
    expect((await act({ bookingRef: under.ref, action: "refund", amountPaise: 100, reason: "" })).status).toBe(400);
    expect((await act({ bookingRef: under.ref, action: "delete", reason: "nope nope" })).status).toBe(400);
    expect((await act({ bookingRef: "PP-NOPE", action: "keep", reason: "nope nope" })).status).toBe(404);
  });

  it("permissions: finance:read to view, refund:create / finance:write to act; step-up enforced", async () => {
    expect((await list(support)).status).toBe(403);
    expect((await list(readOnly)).status).toBe(200);

    const under = await makeBooking({ status: "NEEDS_REVIEW", total: 4200, paid: 4000 });
    expect((await act({ bookingRef: under.ref, action: "refund", amountPaise: 100, reason: "read only try" }, readOnly)).status).toBe(403);
    expect((await act({ bookingRef: under.ref, action: "cancel", reason: "read only try" }, readOnly)).status).toBe(403);

    const res = await act(
      { bookingRef: under.ref, action: "refund", amountPaise: 100, reason: "needs a code" },
      finance,
      { "x-require-stepup": "1" }
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("STEP_UP_REQUIRED");
    const [r] = await sql`SELECT count(*)::int AS n FROM refunds WHERE booking_id = ${under.id}::uuid`;
    expect(r.n).toBe(0);
  });
});
