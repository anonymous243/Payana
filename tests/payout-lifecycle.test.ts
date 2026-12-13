import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { encryptSensitiveData } from "@/lib/encryption";
import { createPersistentSession } from "@/lib/auth";
import { getMemoryAuditLogs } from "@/lib/auditLog";
import {
  schedulePayoutsForCompletedBookings,
  createPayoutBatch,
  approvePayoutBatch,
  rejectPayoutBatch,
  regenerateApprovedBatchFile,
  markPayoutPaid,
  holdPayout,
  releasePayoutHold,
  PayoutError,
} from "@/lib/finance/payouts";
import { executeAdminCancellationOverride } from "@/lib/cancellation/service";
import { POST as approveRoute } from "@/app/api/admin/finance/payouts/batches/[id]/approve/route";

/**
 * Host payout lifecycle on real PostgreSQL:
 * SCHEDULED -> IN_BATCH (maker) -> APPROVED batch (different checker) -> PAID (unique UTR),
 * plus ON_HOLD / CANCELLED and the cancellation invariants.
 */
const run = pool ? describe : describe.skip;

run("Payout lifecycle (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids = {
    maker: crypto.randomUUID(),
    checker: crypto.randomUUID(),
    host: crypto.randomUUID(),
    unverifiedHost: crypto.randomUUID(),
    property: "",
    unverifiedProperty: "",
  };
  const HOST_ACCOUNT = "50100099887766";
  const DEBIT_ACCOUNT = "912020012345678";
  let client: any;

  async function expectPayoutError(p: Promise<unknown>, code: string) {
    try {
      await p;
    } catch (err) {
      expect(err).toBeInstanceOf(PayoutError);
      expect((err as PayoutError).code).toBe(code);
      return err as PayoutError;
    }
    throw new Error(`expected PayoutError ${code}`);
  }

  async function insertBooking(opts: {
    property: string;
    status: string;
    netPayoutPaise?: number | null;
    cancellationStatus?: string | null;
  }) {
    const ref = `PYN-PO-${tag}-${crypto.randomBytes(3).toString("hex")}`;
    const breakdown =
      opts.netPayoutPaise === null
        ? { total_payable_paise: 1200000 }
        : { total_payable_paise: 1200000, host_payout: { net_payout_paise: opts.netPayoutPaise ?? 1000000 } };
    const res = await client.query(
      `INSERT INTO bookings (booking_ref, guest_name, property_id, status, check_in, check_out,
                             total_amount, total_paid, payment_id, price_breakdown, cancellation_status)
       VALUES ($1, 'Payout Guest', $2, $3, CURRENT_DATE - 3, CURRENT_DATE - 1, 12000, 12000, $4, $5, $6)
       RETURNING id, booking_ref;`,
      [ref, opts.property, opts.status, `pay_po_${tag}_${ref.slice(-6)}`, JSON.stringify(breakdown), opts.cancellationStatus ?? null]
    );
    return res.rows[0] as { id: string; booking_ref: string };
  }

  async function payoutFor(bookingId: string) {
    const res = await client.query(`SELECT * FROM payouts WHERE booking_id = $1 ORDER BY created_at;`, [bookingId]);
    return res.rows;
  }

  beforeAll(async () => {
    client = await pool.connect();
    for (const [id, role, email] of [
      [ids.maker, "finance", `maker-${tag}@payana.in`],
      [ids.checker, "finance", `checker-${tag}@payana.in`],
      [ids.host, "host", `host-${tag}@example.com`],
      [ids.unverifiedHost, "host", `host2-${tag}@example.com`],
    ]) {
      await client.query(
        `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, $3, $4, true);`,
        [id, email, `User ${role}`, role]
      );
    }
    await client.query(
      `INSERT INTO host_profiles (host_id, bank_account_encrypted, bank_account_last4, ifsc, bank_name,
                                  account_holder_name, bank_verified, admin_approved)
       VALUES ($1, $2, '7766', 'HDFC0001824', 'HDFC Bank', 'Verified Host', true, true),
              ($3, $4, '1111', 'SBIN0001234', 'SBI', 'Unverified Host', false, false);`,
      [ids.host, encryptSensitiveData(HOST_ACCOUNT), ids.unverifiedHost, encryptSensitiveData("50200011111111")]
    );
    const p1 = await client.query(
      `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Payout Villa', 'Hampi', 'Karnataka', '14:00') RETURNING id;`,
      [ids.host]
    );
    const p2 = await client.query(
      `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Unverified Villa', 'Hampi', 'Karnataka', '14:00') RETURNING id;`,
      [ids.unverifiedHost]
    );
    ids.property = p1.rows[0].id;
    ids.unverifiedProperty = p2.rows[0].id;
  });

  afterAll(async () => {
    client?.release();
  });

  it("schedules one payout per Completed booking from the price snapshot; holds, skips and never duplicates", async () => {
    const ok = await insertBooking({ property: ids.property, status: "Completed", netPayoutPaise: 987654 });
    const withRefund = await insertBooking({ property: ids.property, status: "Completed" });
    await client.query(
      `INSERT INTO refunds (booking_id, payment_id, amount_inr, currency, idempotency_key, status, reason, created_by)
       VALUES ($1, 'pay_x', 100, 'INR', $2, 'REFUNDED', 'test', 'SYSTEM');`,
      [withRefund.id, `idem_${tag}_refund`]
    );
    const noSnapshot = await insertBooking({ property: ids.property, status: "Completed", netPayoutPaise: null });
    const cancelled = await insertBooking({ property: ids.property, status: "Cancelled" });
    const confirmed = await insertBooking({ property: ids.property, status: "Confirmed" });

    const first = await schedulePayoutsForCompletedBookings();
    expect(first.skippedNoSnapshot).toContain(noSnapshot.booking_ref);

    const okPayouts = await payoutFor(ok.id);
    expect(okPayouts).toHaveLength(1);
    expect(okPayouts[0].status).toBe("SCHEDULED");
    expect(Number(okPayouts[0].amount_paise)).toBe(987654);
    expect(okPayouts[0].payout_batch_id).toBe("PENDING_BATCH");

    const heldPayouts = await payoutFor(withRefund.id);
    expect(heldPayouts.map((p: any) => p.status)).toEqual(["ON_HOLD"]);
    expect(heldPayouts[0].hold_reason).toMatch(/refund/i);

    expect(await payoutFor(noSnapshot.id)).toHaveLength(0);
    expect(await payoutFor(cancelled.id)).toHaveLength(0);
    expect(await payoutFor(confirmed.id)).toHaveLength(0);

    // Idempotent: a second run creates nothing new for these bookings
    await schedulePayoutsForCompletedBookings();
    expect(await payoutFor(ok.id)).toHaveLength(1);
    expect(await payoutFor(withRefund.id)).toHaveLength(1);

    // The database itself refuses a second active payout for the same booking
    await expect(
      client.query(
        `INSERT INTO payouts (payout_batch_id, host_id, booking_id, amount_inr, amount_paise, status)
         VALUES ('PENDING_BATCH', $1, $2, 1, 100, 'SCHEDULED');`,
        [ids.host, ok.id]
      )
    ).rejects.toThrow(/uq_payouts_active_booking/);
  });

  it("refuses to batch payouts for unverified hosts or non-Completed bookings", async () => {
    const unverified = await insertBooking({ property: ids.unverifiedProperty, status: "Completed" });
    await schedulePayoutsForCompletedBookings();
    const [p] = await payoutFor(unverified.id);
    expect(p.status).toBe("SCHEDULED");

    const err = await expectPayoutError(
      createPayoutBatch({ payoutIds: [p.id], format: "universal", mode: "NEFT", actorUserId: ids.maker }),
      "INELIGIBLE"
    );
    expect(JSON.stringify(err.details)).toMatch(/not verified/);

    // A Completed booking that is then frozen (dispute) can no longer be batched
    const frozen = await insertBooking({ property: ids.property, status: "Completed" });
    await schedulePayoutsForCompletedBookings();
    const [fp] = await payoutFor(frozen.id);
    await client.query(`UPDATE bookings SET status = 'Escrow Frozen / Dispute Raised' WHERE id = $1;`, [frozen.id]);
    await expectPayoutError(
      createPayoutBatch({ payoutIds: [fp.id], format: "universal", mode: "NEFT", actorUserId: ids.maker }),
      "INELIGIBLE"
    );
    expect((await payoutFor(frozen.id))[0].status).toBe("SCHEDULED");
  });

  it("maker-checker: the creator cannot approve; a different admin approves and gets a bank file built from the database", async () => {
    const b1 = await insertBooking({ property: ids.property, status: "Completed", netPayoutPaise: 1234500 });
    const b2 = await insertBooking({ property: ids.property, status: "Completed", netPayoutPaise: 500000 });
    await schedulePayoutsForCompletedBookings();
    const [p1] = await payoutFor(b1.id);
    const [p2] = await payoutFor(b2.id);

    const batch = await createPayoutBatch({ payoutIds: [p1.id, p2.id], format: "universal", mode: "NEFT", actorUserId: ids.maker });
    expect(batch.status).toBe("PENDING_APPROVAL");
    expect(Number(batch.total_paise)).toBe(1734500);
    expect((await payoutFor(b1.id))[0].status).toBe("IN_BATCH");

    // Same payouts cannot go into a second batch
    await expectPayoutError(
      createPayoutBatch({ payoutIds: [p1.id], format: "universal", mode: "NEFT", actorUserId: ids.checker }),
      "INELIGIBLE"
    );

    // Maker cannot approve their own batch (application check + database CHECK)
    await expectPayoutError(
      approvePayoutBatch({ batchId: batch.id, actorUserId: ids.maker, debitAccount: DEBIT_ACCOUNT }),
      "MAKER_CHECKER"
    );
    await expect(
      client.query(`UPDATE payout_batches SET approved_by = created_by WHERE id = $1;`, [batch.id])
    ).rejects.toThrow(/chk_batch_maker_checker/);

    // Debit account is validated; there is no default
    await expectPayoutError(
      approvePayoutBatch({ batchId: batch.id, actorUserId: ids.checker, debitAccount: "" }),
      "INVALID_DEBIT_ACCOUNT"
    );

    const approved = await approvePayoutBatch({ batchId: batch.id, actorUserId: ids.checker, debitAccount: DEBIT_ACCOUNT });
    expect(approved.batch.status).toBe("APPROVED");
    expect(approved.payoutCount).toBe(2);
    expect(approved.csv).toContain(HOST_ACCOUNT); // decrypted from host_profiles
    expect(approved.csv).toContain(DEBIT_ACCOUNT);
    expect(approved.csv).toContain("12345"); // ₹12,345.00 from the snapshot
    expect(approved.csv).not.toContain("50100491823901"); // old hardcoded fallback account
    expect(approved.batch.file_sha256).toMatch(/^[0-9a-f]{64}$/);

    const stored = await client.query(`SELECT status, approved_by, file_sha256 FROM payout_batches WHERE id = $1;`, [batch.id]);
    expect(stored.rows[0].status).toBe("APPROVED");
    expect(stored.rows[0].approved_by).toBe(ids.checker);

    // Cannot approve twice
    await expectPayoutError(
      approvePayoutBatch({ batchId: batch.id, actorUserId: ids.checker, debitAccount: DEBIT_ACCOUNT }),
      "INVALID_STATE"
    );

    // UTR: format-checked, unique, and only for payouts in an approved batch
    await expectPayoutError(markPayoutPaid({ payoutId: p1.id, utr: "bad utr", actorUserId: ids.checker }), "INVALID_UTR");
    const utr = `HDFCN${tag.toUpperCase()}00000001`.slice(0, 16);
    const paid = await markPayoutPaid({ payoutId: p1.id, utr: utr.toLowerCase(), actorUserId: ids.checker });
    expect(paid.after).toEqual({ status: "PAID", utr });
    await expectPayoutError(markPayoutPaid({ payoutId: p2.id, utr, actorUserId: ids.checker }), "UTR_DUPLICATE");
    await expectPayoutError(
      markPayoutPaid({ payoutId: p1.id, utr: `${utr.slice(0, 14)}99`, actorUserId: ids.checker }),
      "INVALID_STATE"
    );
    const p1Row = (await payoutFor(b1.id))[0];
    expect(p1Row.status).toBe("PAID");
    expect(p1Row.paid_by).toBe(ids.checker);
    expect(p2.status).toBe("SCHEDULED");
    expect((await payoutFor(b2.id))[0].status).toBe("IN_BATCH"); // duplicate UTR changed nothing

    // Re-downloading the bank file leaves out the paid payout
    const again = await regenerateApprovedBatchFile({ batchId: batch.id, debitAccount: DEBIT_ACCOUNT });
    expect(again.payoutCount).toBe(1);
    expect(again.csv).not.toContain(b1.booking_ref);
    expect(again.csv).toContain(b2.booking_ref);
  });

  it("rejecting a pending batch returns its payouts to SCHEDULED; approval refuses a batch whose booking changed", async () => {
    const b = await insertBooking({ property: ids.property, status: "Completed" });
    await schedulePayoutsForCompletedBookings();
    const [p] = await payoutFor(b.id);

    const batch = await createPayoutBatch({ payoutIds: [p.id], format: "hdfc", mode: "AUTO", actorUserId: ids.maker });
    // Booking frozen after batching -> checker cannot approve
    await client.query(`UPDATE bookings SET status = 'Escrow Frozen / Dispute Raised' WHERE id = $1;`, [b.id]);
    await expectPayoutError(
      approvePayoutBatch({ batchId: batch.id, actorUserId: ids.checker, debitAccount: DEBIT_ACCOUNT }),
      "BATCH_NOT_APPROVABLE"
    );

    await expectPayoutError(rejectPayoutBatch({ batchId: batch.id, actorUserId: ids.maker, reason: "" }), "REASON_REQUIRED");
    const rejected = await rejectPayoutBatch({ batchId: batch.id, actorUserId: ids.maker, reason: "Guest dispute" });
    expect(rejected.releasedCount).toBe(1);
    const after = (await payoutFor(b.id))[0];
    expect(after.status).toBe("SCHEDULED");
    expect(after.payout_batch_id).toBe("PENDING_BATCH");
  });

  it("cancellation: a payout in a bank batch blocks the admin override until held; rows are cancelled, never deleted", async () => {
    const b = await insertBooking({ property: ids.property, status: "Completed" });
    await schedulePayoutsForCompletedBookings();
    const [p] = await payoutFor(b.id);
    const batch = await createPayoutBatch({ payoutIds: [p.id], format: "universal", mode: "NEFT", actorUserId: ids.maker });
    await approvePayoutBatch({ batchId: batch.id, actorUserId: ids.checker, debitAccount: DEBIT_ACCOUNT });

    await expect(
      executeAdminCancellationOverride({
        bookingId: b.id,
        adminUserId: ids.checker,
        adminRole: "super_admin",
        reason: "Guest never arrived",
        customRefundAmountPaise: 0,
      })
    ).rejects.toMatchObject({ code: "PAYOUT_IN_BATCH" });
    expect((await client.query(`SELECT status FROM bookings WHERE id = $1;`, [b.id])).rows[0].status).toBe("Completed");

    // Bank did not pay it -> hold, then the override cancels the held payout
    await holdPayout({ payoutId: p.id, reason: "Bank returned transfer", actorUserId: ids.checker });
    const result = await executeAdminCancellationOverride({
      bookingId: b.id,
      adminUserId: ids.checker,
      adminRole: "super_admin",
      reason: "Guest never arrived",
      customRefundAmountPaise: 0,
    });
    expect(result.status).toBe("CANCELLED");
    const rows = await payoutFor(b.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("CANCELLED");
    expect(rows[0].cancelled_by).toBe(ids.checker);
    expect(rows[0].cancel_reason).toContain("Guest never arrived");

    // A cancelled booking never gets a new payout
    await schedulePayoutsForCompletedBookings();
    expect(await payoutFor(b.id)).toHaveLength(1);
  });

  it("cancellation after a PAID payout is allowed but flags host recovery", async () => {
    const b = await insertBooking({ property: ids.property, status: "Completed" });
    await schedulePayoutsForCompletedBookings();
    const [p] = await payoutFor(b.id);
    const batch = await createPayoutBatch({ payoutIds: [p.id], format: "universal", mode: "NEFT", actorUserId: ids.maker });
    await approvePayoutBatch({ batchId: batch.id, actorUserId: ids.checker, debitAccount: DEBIT_ACCOUNT });
    await markPayoutPaid({ payoutId: p.id, utr: `ICIC${tag.toUpperCase()}0000002`, actorUserId: ids.checker });

    const result = await executeAdminCancellationOverride({
      bookingId: b.id,
      adminUserId: ids.checker,
      adminRole: "super_admin",
      reason: "Fraud",
      customRefundAmountPaise: 0,
    });
    expect(result.message).toMatch(/recover it from the host/);
    const rows = await payoutFor(b.id);
    expect(rows.map((r: any) => r.status)).toEqual(["PAID"]); // record kept as-is
  });

  it("hold/release: only SCHEDULED or approved-batch payouts can be held; release returns to SCHEDULED", async () => {
    const b = await insertBooking({ property: ids.property, status: "Completed" });
    await schedulePayoutsForCompletedBookings();
    const [p] = await payoutFor(b.id);

    await expectPayoutError(holdPayout({ payoutId: p.id, reason: " ", actorUserId: ids.checker }), "REASON_REQUIRED");
    await holdPayout({ payoutId: p.id, reason: "Guest complaint", actorUserId: ids.checker });
    expect((await payoutFor(b.id))[0].status).toBe("ON_HOLD");
    await expectPayoutError(holdPayout({ payoutId: p.id, reason: "again", actorUserId: ids.checker }), "INVALID_STATE");

    await releasePayoutHold({ payoutId: p.id, reason: "Resolved", actorUserId: ids.checker });
    const after = (await payoutFor(b.id))[0];
    expect(after.status).toBe("SCHEDULED");
    expect(after.hold_reason).toBeNull();
  });

  it("approve route: requires payout:approve, enforces maker-checker over HTTP and audits the refusal", async () => {
    const b = await insertBooking({ property: ids.property, status: "Completed" });
    await schedulePayoutsForCompletedBookings();
    const [p] = await payoutFor(b.id);
    const batch = await createPayoutBatch({ payoutIds: [p.id], format: "universal", mode: "NEFT", actorUserId: ids.maker });

    const tokenFor = (id: string, email: string, role: string) =>
      createPersistentSession({ id, full_name: role, email, role, verified: true, mfa_enrolled: true } as any);
    const call = (token: string) =>
      approveRoute(
        new Request(`http://localhost:3000/api/admin/finance/payouts/batches/${batch.id}/approve`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
            Cookie: `payana_session=${token}`,
          },
          body: JSON.stringify({ debitAccount: DEBIT_ACCOUNT }),
        }),
        { params: Promise.resolve({ id: batch.id }) }
      );

    const hostRes = await call(await tokenFor(ids.host, `host-${tag}@example.com`, "host"));
    expect(hostRes.status).toBe(403);

    const makerRes = await call(await tokenFor(ids.maker, `maker-${tag}@payana.in`, "finance"));
    expect(makerRes.status).toBe(403);
    expect((await makerRes.json()).code).toBe("MAKER_CHECKER");
    expect(
      getMemoryAuditLogs().some((l) => l.eventType === "PAYOUT_BATCH_APPROVAL_REFUSED" && l.referenceId === batch.id)
    ).toBe(true);

    const checkerRes = await call(await tokenFor(ids.checker, `checker-${tag}@payana.in`, "finance"));
    expect(checkerRes.status).toBe(200);
    expect(checkerRes.headers.get("Cache-Control")).toContain("no-store");
    const data = await checkerRes.json();
    expect(data.csv).toContain(HOST_ACCOUNT);
    expect(
      getMemoryAuditLogs().some((l) => l.eventType === "PAYOUT_BATCH_APPROVED" && l.referenceId === batch.id)
    ).toBe(true);
  });
});
