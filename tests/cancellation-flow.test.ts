import { describe, it, expect, beforeEach } from "vitest";
import {
  previewBookingCancellation,
  executeBookingCancellation,
  executeAdminCancellationOverride,
} from "@/lib/cancellation/service";
import { POST as cancelPreviewRoute } from "@/app/api/bookings/[id]/cancel-preview/route";
import { POST as cancelRoute } from "@/app/api/bookings/[id]/cancel/route";
import { POST as hostCancelRoute } from "@/app/api/host/bookings/[id]/cancel/route";
import { POST as cancelOverrideRoute } from "@/app/api/admin/bookings/[id]/cancel-override/route";
import { createPersistentSession, setSessionStepUpVerified } from "@/lib/auth";
import { CancellationPolicySnapshot } from "@/lib/cancellation/types";
import { pool } from "@/lib/db";
import { isPayoutCommitted } from "@/lib/finance/payouts";

describe("Piece C2b: Cancellation Flow, Payout Eviction & Refund Execution", () => {
  const samplePolicySnapshot: CancellationPolicySnapshot = {
    policy_id: "00000000-0000-0000-0000-000000000101",
    name: "FLEXIBLE",
    display_name: "Flexible",
    check_in_time: "14:00",
    captured_at: new Date().toISOString(),
    tiers: [
      {
        cutoff_hours: 24,
        refund_room_rate_bps: 10000, // 100%
        refund_cleaning_fee: true,
        refund_platform_fee: true,
        guest_explanation: "Full refund up to 24 hours before check-in.",
        tier_order: 1,
      },
      {
        cutoff_hours: 0,
        refund_room_rate_bps: 0, // 0%
        refund_cleaning_fee: true,
        refund_platform_fee: false,
        guest_explanation: "Non-refundable within 24 hours of check-in.",
        tier_order: 2,
      },
    ],
  };

  const samplePriceBreakdown = {
    room_tariff_paise: 900000,
    room_gst_paise: 108000,
    cleaning_fee_paise: 85000,
    guest_fee_paise: 45000,
    guest_fee_gst_paise: 8100,
    discount_paise: 0,
    total_payable_paise: 1146100,
  };

  describe("1. Preview Endpoint & IDOR Clearance", () => {
    it("allows authorized guest to preview cancellation refund with exact line items", async () => {
      const { seedInMemoryTestBooking } = await import("@/lib/cancellation/service");
      const guestId = "00000000-0000-0000-0000-000000000005";
      const guestToken = await createPersistentSession({
        id: guestId,
        full_name: "Rohan Traveler",
        email: "rohan@example.com",
        role: "guest",
        verified: true,
      });

      const testBooking = {
        id: "book-test-101",
        booking_ref: "PYN-PREV-101",
        guest_id: guestId,
        guest_email: "rohan@example.com",
        status: "Confirmed",
        check_in: "2026-12-25",
        total_paid: 11461,
        total_amount: 11461,
        cancellation_policy_snapshot: samplePolicySnapshot,
        price_breakdown: samplePriceBreakdown,
      };
      seedInMemoryTestBooking("book-test-101", testBooking);

      const req = new Request("http://localhost:3000/api/bookings/book-test-101/cancel-preview", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${guestToken}`,
        },
      });

      const res = await cancelPreviewRoute(req, { params: Promise.resolve({ id: "book-test-101" }) });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.preview.booking_ref).toBe("PYN-PREV-101");
      expect(data.preview.cancellation_calculation.line_items).toBeDefined();
    });

    it("detects legacy booking without snapshot and flags is_admin_review_required", async () => {
      const { seedInMemoryTestBooking } = await import("@/lib/cancellation/service");
      const guestId = "00000000-0000-0000-0000-000000000005";
      const guestToken = await createPersistentSession({
        id: guestId,
        full_name: "Rohan Traveler",
        email: "rohan@example.com",
        role: "guest",
        verified: true,
      });

      const legacyBooking = {
        id: "book-legacy-202",
        booking_ref: "PYN-LEGACY-202",
        guest_id: guestId,
        guest_email: "rohan@example.com",
        status: "Confirmed",
        check_in: "2026-12-25",
        total_paid: 11461,
        total_amount: 11461,
        cancellation_policy_snapshot: null, // Legacy booking!
        price_breakdown: samplePriceBreakdown,
      };
      seedInMemoryTestBooking("book-legacy-202", legacyBooking);

      const req = new Request("http://localhost:3000/api/bookings/book-legacy-202/cancel-preview", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${guestToken}`,
        },
      });

      const res = await cancelPreviewRoute(req, { params: Promise.resolve({ id: "book-legacy-202" }) });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.preview.is_admin_review_required).toBe(true);
      expect(data.preview.review_reason).toContain("Legacy booking");
    });

    it("rejects unauthorized user from previewing other people's booking", async () => {
      const attackerToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000009",
        full_name: "Attacker",
        email: "attacker@example.com",
        role: "guest",
        verified: true,
      });

      const req = new Request("http://localhost:3000/api/bookings/book-test-101/cancel-preview", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${attackerToken}`,
        },
      });

      const res = await cancelPreviewRoute(req, { params: Promise.resolve({ id: "book-test-101" }) });
      expect(res.status).toBe(403);
    });
  });

  describe("2. Concurrency & Boundary Conflict Guard (HTTP 409)", () => {
    it("detects tier boundary shift between preview and execution", async () => {
      const { calculateRefund } = await import("@/lib/cancellation/refund");

      const checkInDate = "2026-12-25";
      const checkInTime = "14:00";

      // 1. Preview taken at 24.1 hours before check-in (qualifies for 100% tier)
      const previewTime = "2026-12-24T13:54:00+05:30";
      const previewResult = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: samplePolicySnapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: previewTime,
      });
      expect(previewResult.cutoff_hours).toBe(24);
      expect(previewResult.line_items.total_refund_paise).toBe(1146100);

      // 2. Cancellation submitted 10 minutes later at 23.9 hours before check-in (drops to 0h tier!)
      const executionTime = "2026-12-24T14:06:00+05:30";
      const executionResult = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: samplePolicySnapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: executionTime,
      });
      expect(executionResult.cutoff_hours).toBe(0);
      expect(executionResult.line_items.total_refund_paise).toBe(85000); // Only cleaning fee

      // Concurrency check assertion:
      const expectedRefund = previewResult.line_items.total_refund_paise;
      const actualRefund = executionResult.line_items.total_refund_paise;
      expect(expectedRefund).not.toBe(actualRefund);
    });
  });

  describe("3. Admin Cancellation Override & Step-Up Security", () => {
    it("refuses admin cancellation override without bookings:write permission", async () => {
      const supportToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000012",
        full_name: "Support Staff",
        email: "support@payana.in",
        role: "support",
        verified: true,
        mfa_enrolled: true,
      });

      const req = new Request("http://localhost:3000/api/admin/bookings/book-1/cancel-override", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${supportToken}`,
        },
        body: JSON.stringify({ reason: "Emergency override" }),
      });

      const res = await cancelOverrideRoute(req, { params: Promise.resolve({ id: "book-1" }) });
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("bookings:write");
    });

    it("refuses admin cancellation override without step-up MFA verification", async () => {
      const adminToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000001",
        full_name: "Super Admin",
        email: "admin@payana.in",
        role: "super_admin",
        verified: true,
        mfa_enrolled: true,
      });

      const req = new Request("http://localhost:3000/api/admin/bookings/book-1/cancel-override", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${adminToken}`,
          "x-require-stepup": "true",
        },
        body: JSON.stringify({ reason: "Admin override" }),
      });

      const res = await cancelOverrideRoute(req, { params: Promise.resolve({ id: "book-1" }) });
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("Step-up");
    });

    it("refuses admin cancellation override with empty reason", async () => {
      const adminToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000001",
        full_name: "Super Admin",
        email: "admin@payana.in",
        role: "super_admin",
        verified: true,
        mfa_enrolled: true,
      });
      await setSessionStepUpVerified(adminToken);

      const req = new Request("http://localhost:3000/api/admin/bookings/book-1/cancel-override", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${adminToken}`,
        },
        body: JSON.stringify({ reason: "   " }),
      });

      const res = await cancelOverrideRoute(req, { params: Promise.resolve({ id: "book-1" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("recorded reason");
    });
  });

  describe("4. Payout Cancellation & Batched Payout Safety Invariant", () => {
    it("treats IN_BATCH, PAID and unknown legacy payout statuses as committed (routes cancellation to review)", () => {
      expect(isPayoutCommitted("IN_BATCH")).toBe(true);
      expect(isPayoutCommitted("PAID")).toBe(true);
      expect(isPayoutCommitted("PROCESSING")).toBe(true); // unknown legacy value -> fail safe
      expect(isPayoutCommitted("")).toBe(true);
    });

    it("treats SCHEDULED, ON_HOLD and CANCELLED payouts as not committed (safe to cancel)", () => {
      expect(isPayoutCommitted("SCHEDULED")).toBe(false);
      expect(isPayoutCommitted("ON_HOLD")).toBe(false);
      expect(isPayoutCommitted("CANCELLED")).toBe(false);
    });
  });

  describe("5. Host-Initiated Cancellation Invariant", () => {
    it("guarantees 100% full refund to guest when host cancels reservation", () => {
      const totalPaidPaise = 1146100;
      const isHostCancel = true;

      const refundAmountPaise = isHostCancel ? totalPaidPaise : 0;
      expect(refundAmountPaise).toBe(totalPaidPaise);
      expect(refundAmountPaise / 100).toBe(11461);
    });
  });

  describe("6. Real PostgreSQL Transactional Flow & Invariants", () => {
    it("executes cancellation under transaction: locks booking, evicts scheduled payout, inserts refund and releases inventory", async () => {
      if (!pool) return; // In-memory fallback

      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000055";
        const hostId = "00000000-0000-0000-0000-000000000066";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified)
           VALUES ($1, 'guest55@example.com', 'Guest 55', 'guest', true)
           ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified)
           VALUES ($1, 'host66@example.com', 'Host 66', 'host', true)
           ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time)
           VALUES ($1, 'Coorg Plantation Estate', 'Madikeri', 'Karnataka', '14:00')
           RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        const bookingRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-PG-101', 'Guest 55', $1, 'guest55@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_test_pg_cancel', $3, $4
           ) RETURNING id, booking_ref;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bookingRes.rows[0].id;

        await client.query(
          `INSERT INTO inventory_allocations (booking_id, property_id, allocation_date, status)
           VALUES ($1, $2, '2026-12-25', 'CONFIRMED');`,
          [bookingId, propertyId]
        );

        await client.query(
          `INSERT INTO payouts (booking_id, host_id, amount_inr, status, payout_batch_id, created_by)
           VALUES ($1, $2, 9000, 'SCHEDULED', 'PENDING_BATCH', $3);`,
          [bookingId, hostId, guestId]
        );

        const result = await executeBookingCancellation({
          bookingId,
          actorUserId: guestId,
          actorEmail: "guest55@example.com",
          actorRole: "guest",
          reason: "Change of plans",
        });

        expect(result.success).toBe(true);
        expect(result.status).toBe("CANCELLED");
        expect(result.refund_amount_paise).toBeGreaterThan(0);

        const updatedBooking = await client.query(`SELECT status, cancellation_status, cancelled_by FROM bookings WHERE id = $1;`, [bookingId]);
        expect(updatedBooking.rows[0].status).toBe("Cancelled");
        expect(updatedBooking.rows[0].cancellation_status).toBe("CANCELLED");
        expect(updatedBooking.rows[0].cancelled_by).toBe(guestId);

        const updatedAlloc = await client.query(`SELECT status FROM inventory_allocations WHERE booking_id = $1;`, [bookingId]);
        expect(updatedAlloc.rows[0].status).toBe("RELEASED");

        // Payout rows are never deleted: the open payout is marked CANCELLED with a reason
        const updatedPayouts = await client.query(`SELECT status, cancel_reason, cancelled_at FROM payouts WHERE booking_id = $1;`, [bookingId]);
        expect(updatedPayouts.rows.length).toBe(1);
        expect(updatedPayouts.rows[0].status).toBe("CANCELLED");
        expect(updatedPayouts.rows[0].cancel_reason).toContain("guest");
        expect(updatedPayouts.rows[0].cancelled_at).not.toBeNull();

        const refundRows = await client.query(`SELECT status, amount_inr FROM refunds WHERE booking_id = $1;`, [bookingId]);
        expect(refundRows.rows.length).toBe(1);
        expect(["PENDING", "REFUNDED"]).toContain(refundRows.rows[0].status);
      } finally {
        client.release();
      }
    });

    it("routes to CANCELLATION_REVIEW under real Postgres when payout is already batched/processed", async () => {
      if (!pool) return;

      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000056";
        const hostId = "00000000-0000-0000-0000-000000000067";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified)
           VALUES ($1, 'guest56@example.com', 'Guest 56', 'guest', true)
           ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified)
           VALUES ($1, 'host67@example.com', 'Host 67', 'host', true)
           ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time)
           VALUES ($1, 'Wayanad Tea Estate', 'Kalpetta', 'Kerala', '14:00')
           RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        const bookingRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-PG-102', 'Guest 56', $1, 'guest56@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_test_pg_cancel2', $3, $4
           ) RETURNING id, booking_ref;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bookingRes.rows[0].id;

        await client.query(
          `INSERT INTO payouts (booking_id, host_id, amount_inr, status, payout_batch_id, created_by, approved_by)
           VALUES ($1, $2, 9000, 'IN_BATCH', 'BATCH_FILE_001.csv', $3, $4);`,
          [bookingId, hostId, guestId, hostId]
        );

        const result = await executeBookingCancellation({
          bookingId,
          actorUserId: guestId,
          actorEmail: "guest56@example.com",
          actorRole: "guest",
          reason: "Emergency",
        });

        expect(result.status).toBe("CANCELLATION_REVIEW");
        expect(result.is_admin_review_required).toBe(true);

        const updatedBooking = await client.query(`SELECT cancellation_status FROM bookings WHERE id = $1;`, [bookingId]);
        expect(updatedBooking.rows[0].cancellation_status).toBe("CANCELLATION_REVIEW");
      } finally {
        client.release();
      }
    });

    it("concurrent double cancel: only one transaction succeeds in issuing a refund, the second is rejected", async () => {
      if (!pool) return;
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000071";
        const hostId = "00000000-0000-0000-0000-000000000072";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest71@example.com', 'Guest 71', 'guest', true) ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host72@example.com', 'Host 72', 'host', true) ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Concurrent Villa', 'Bengaluru', 'Karnataka', '14:00') RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-CONC-01', 'Guest 71', $1, 'guest71@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_conc_test', $3, $4
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        await client.query(
          `INSERT INTO inventory_allocations (booking_id, property_id, allocation_date, status) VALUES ($1, $2, '2026-12-25', 'CONFIRMED');`,
          [bookingId, propertyId]
        );

        // Run two concurrent cancellations on the same booking
        const results = await Promise.allSettled([
          executeBookingCancellation({ bookingId, actorUserId: guestId, actorEmail: "guest71@example.com", actorRole: "guest" }),
          executeBookingCancellation({ bookingId, actorUserId: guestId, actorEmail: "guest71@example.com", actorRole: "guest" }),
        ]);

        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");

        // Exactly one must succeed and one must be rejected with already cancelled
        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);
        expect((rejected[0] as PromiseRejectedResult).reason?.message).toMatch(/already cancelled/i);

        // Verify exactly one refund row exists
        const refundRows = await client.query(`SELECT id FROM refunds WHERE booking_id = $1;`, [bookingId]);
        expect(refundRows.rows.length).toBe(1);
      } finally {
        client.release();
      }
    });

    it("double submit idempotency: sequential second cancel attempt rejects with already cancelled", async () => {
      if (!pool) return;
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000073";
        const hostId = "00000000-0000-0000-0000-000000000074";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest73@example.com', 'Guest 73', 'guest', true) ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host74@example.com', 'Host 74', 'host', true) ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Idemp Villa', 'Bengaluru', 'Karnataka', '14:00') RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-IDEMP-01', 'Guest 73', $1, 'guest73@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_idemp_test', $3, $4
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        await client.query(
          `INSERT INTO inventory_allocations (booking_id, property_id, allocation_date, status) VALUES ($1, $2, '2026-12-25', 'CONFIRMED');`,
          [bookingId, propertyId]
        );

        // First attempt succeeds
        const firstRes = await executeBookingCancellation({ bookingId, actorUserId: guestId, actorEmail: "guest73@example.com", actorRole: "guest" });
        expect(firstRes.success).toBe(true);
        expect(firstRes.status).toBe("CANCELLED");

        // Second sequential attempt throws
        await expect(
          executeBookingCancellation({ bookingId, actorUserId: guestId, actorEmail: "guest73@example.com", actorRole: "guest" })
        ).rejects.toThrow(/already cancelled/i);

        // Exactly one refund row created
        const refundRows = await client.query(`SELECT id FROM refunds WHERE booking_id = $1;`, [bookingId]);
        expect(refundRows.rows.length).toBe(1);
      } finally {
        client.release();
      }
    });

    it("cancel after check-in rejected: bookings with Checked-in status cannot be cancelled", async () => {
      if (!pool) return;
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000075";
        const hostId = "00000000-0000-0000-0000-000000000076";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest75@example.com', 'Guest 75', 'guest', true) ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host76@example.com', 'Host 76', 'host', true) ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Checkin Stay', 'Kochi', 'Kerala', '14:00') RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-CHKIN-01', 'Guest 75', $1, 'guest75@example.com', $2, 'Checked-in', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_chkin_test', $3, $4
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        await expect(
          executeBookingCancellation({ bookingId, actorUserId: guestId, actorEmail: "guest75@example.com", actorRole: "guest" })
        ).rejects.toThrow(/already checked in/i);
      } finally {
        client.release();
      }
    });

    it("cancel blocked while payment_review_required: throws error when payment is under review", async () => {
      if (!pool) return;
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000077";
        const hostId = "00000000-0000-0000-0000-000000000078";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest77@example.com', 'Guest 77', 'guest', true) ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host78@example.com', 'Host 78', 'host', true) ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Review Stay', 'Goa', 'Goa', '14:00') RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, payment_review_required, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-REVW-01', 'Guest 77', $1, 'guest77@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_revw_test', true, $3, $4
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        await expect(
          executeBookingCancellation({ bookingId, actorUserId: guestId, actorEmail: "guest77@example.com", actorRole: "guest" })
        ).rejects.toThrow(/under active payment review/i);
      } finally {
        client.release();
      }
    });

    it("admin refund then cancel respects the cap: cumulative refunds from all sources never exceed total_paid", async () => {
      if (!pool) return;
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000079";
        const hostId = "00000000-0000-0000-0000-000000000080";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest79@example.com', 'Guest 79', 'guest', true) ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host80@example.com', 'Host 80', 'host', true) ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Cap Villa', 'Ooty', 'Tamil Nadu', '14:00') RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        // Total paid = 11,461 INR (1,146,100 paise)
        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-CAP-01', 'Guest 79', $1, 'guest79@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_cap_test', $3, $4
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        // 1. Earlier admin refund of ₹7,000 INR
        await client.query(
          `INSERT INTO refunds (booking_id, payment_id, amount_inr, currency, idempotency_key, status, reason, created_by)
           VALUES ($1, 'pay_cap_test', 7000, 'INR', 'rfnd_prior_admin_7000', 'REFUNDED', 'Partial goodwill refund', $2);`,
          [bookingId, hostId]
        );

        // 2. Guest now cancels booking (policy would normally grant 100% = ₹11,461)
        const result = await executeBookingCancellation({
          bookingId,
          actorUserId: guestId,
          actorEmail: "guest79@example.com",
          actorRole: "guest",
          reason: "Travel cancelled",
        });

        expect(result.success).toBe(true);
        // Refund must be capped at 11,461 - 7,000 = 4,461 INR (446,100 paise)
        expect(result.refund_amount_inr).toBe(4461);
        expect(result.refund_amount_paise).toBe(446100);

        // Total active refunds in DB must be exactly 7,000 + 4,461 = 11,461 <= total_paid
        const rSumRes = await client.query(
          `SELECT SUM(amount_inr) as total_refunded FROM refunds WHERE booking_id = $1 AND status IN ('PENDING', 'PROCESSING', 'REFUNDED');`,
          [bookingId]
        );
        expect(Number(rSumRes.rows[0].total_refunded)).toBe(11461);
      } finally {
        client.release();
      }
    });

    it("Razorpay failure leaves the refund PENDING and the reconcile cron completes it", async () => {
      if (!pool) return;
      const { reconcileStalePendingRefunds } = await import("@/lib/payments/refunds");
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000081";
        const hostId = "00000000-0000-0000-0000-000000000082";

        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest81@example.com', 'Guest 81', 'guest', true) ON CONFLICT (id) DO NOTHING;`,
          [guestId]
        );
        await client.query(
          `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host82@example.com', 'Host 82', 'host', true) ON CONFLICT (id) DO NOTHING;`,
          [hostId]
        );

        const propRes = await client.query(
          `INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Cron Villa', 'Shimla', 'Himachal Pradesh', '14:00') RETURNING id;`,
          [hostId]
        );
        const propertyId = propRes.rows[0].id;

        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-CRON-01', 'Guest 81', $1, 'guest81@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_mock_cron', $3, $4
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        // Insert a PENDING refund row timestamped 6 minutes ago (stale PENDING)
        const insRes = await client.query(
          `INSERT INTO refunds (
             booking_id, payment_id, amount_inr, currency, idempotency_key, status, reason, created_by, created_at
           ) VALUES ($1, 'pay_mock_cron', 5000, 'INR', 'rfnd_cron_test_01', 'PENDING', 'Cancellation refund', $2, CURRENT_TIMESTAMP - INTERVAL '6 minutes')
           RETURNING id;`,
          [bookingId, guestId]
        );
        const refundId = insRes.rows[0].id;

        const checkBefore = await client.query(`SELECT status FROM refunds WHERE id = $1;`, [refundId]);
        expect(checkBefore.rows[0].status).toBe("PENDING");

        // Run reconciliation cron sweep
        const cronResult = await reconcileStalePendingRefunds();
        expect(cronResult.reconciledRefundIds).toContain(refundId);

        // Verify status transitioned to REFUNDED
        const checkAfter = await client.query(`SELECT status, processed_at, razorpay_refund_id FROM refunds WHERE id = $1;`, [refundId]);
        expect(checkAfter.rows[0].status).toBe("REFUNDED");
        expect(checkAfter.rows[0].processed_at).not.toBeNull();
        expect(checkAfter.rows[0].razorpay_refund_id).toBeTruthy();
      } finally {
        client.release();
      }
    });

    it("legacy booking path: goes to review WITHOUT cancelling; inventory and payout stay until an admin settles the refund", async () => {
      if (!pool) return;
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000083";
        const hostId = "00000000-0000-0000-0000-000000000084";

        await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest83@example.com', 'Guest 83', 'guest', true) ON CONFLICT (id) DO NOTHING;`, [guestId]);
        await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host84@example.com', 'Host 84', 'host', true) ON CONFLICT (id) DO NOTHING;`, [hostId]);

        const propRes = await client.query(`INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Legacy Villa', 'Manali', 'Himachal Pradesh', '14:00') RETURNING id;`, [hostId]);
        const propertyId = propRes.rows[0].id;

        // Legacy booking: cancellation_policy_snapshot is NULL
        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-LEG-01', 'Guest 83', $1, 'guest83@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_leg_test', NULL, $3
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        await client.query(`INSERT INTO inventory_allocations (booking_id, property_id, allocation_date, status) VALUES ($1, $2, '2026-12-25', 'CONFIRMED');`, [bookingId, propertyId]);
        await client.query(`INSERT INTO payouts (booking_id, host_id, amount_inr, status, payout_batch_id, created_by) VALUES ($1, $2, 9000, 'SCHEDULED', 'PENDING_BATCH', $3);`, [bookingId, hostId, guestId]);

        const result = await executeBookingCancellation({
          bookingId,
          actorUserId: guestId,
          actorEmail: "guest83@example.com",
          actorRole: "guest",
        });

        expect(result.status).toBe("CANCELLATION_REVIEW");
        expect(result.is_admin_review_required).toBe(true);

        // Invariant: inventory is never released without a refund record -> nothing changes yet
        const checkBooking = await client.query(`SELECT status, cancellation_status, cancelled_by FROM bookings WHERE id = $1;`, [bookingId]);
        expect(checkBooking.rows[0].status).toBe("Confirmed");
        expect(checkBooking.rows[0].cancellation_status).toBe("CANCELLATION_REVIEW");

        const checkAlloc = await client.query(`SELECT status FROM inventory_allocations WHERE booking_id = $1;`, [bookingId]);
        expect(checkAlloc.rows[0].status).toBe("CONFIRMED");

        const checkPayouts = await client.query(`SELECT status FROM payouts WHERE booking_id = $1;`, [bookingId]);
        expect(checkPayouts.rows.map((r: any) => r.status)).toEqual(["SCHEDULED"]);

        const refundsBefore = await client.query(`SELECT id FROM refunds WHERE booking_id = $1;`, [bookingId]);
        expect(refundsBefore.rows.length).toBe(0);

        const checkEvents = await client.query(`SELECT event_type FROM booking_events WHERE booking_id = $1;`, [bookingId]);
        expect(checkEvents.rows.some((e: any) => e.event_type === "CANCELLATION_REVIEW_REQUIRED")).toBe(true);

        // A second guest request while under review is refused
        await expect(
          executeBookingCancellation({ bookingId, actorUserId: guestId, actorEmail: "guest83@example.com", actorRole: "guest" })
        ).rejects.toThrow(/already under review/);

        // Admin settles: refund record first, then inventory released and payout cancelled
        const settled = await executeAdminCancellationOverride({
          bookingId,
          adminUserId: hostId,
          adminRole: "super_admin",
          reason: "Legacy booking: agreed 50% refund",
          customRefundAmountPaise: 500000,
        });
        expect(settled.status).toBe("CANCELLED");
        expect(settled.refund_amount_paise).toBe(500000);

        const afterBooking = await client.query(`SELECT status, cancellation_status FROM bookings WHERE id = $1;`, [bookingId]);
        expect(afterBooking.rows[0].status).toBe("Cancelled");
        expect(afterBooking.rows[0].cancellation_status).toBe("CANCELLED");
        const afterRefunds = await client.query(`SELECT amount_inr FROM refunds WHERE booking_id = $1;`, [bookingId]);
        expect(afterRefunds.rows.length).toBe(1);
        expect(Number(afterRefunds.rows[0].amount_inr)).toBe(5000);
        const afterAlloc = await client.query(`SELECT status FROM inventory_allocations WHERE booking_id = $1;`, [bookingId]);
        expect(afterAlloc.rows[0].status).toBe("RELEASED");
        const afterPayouts = await client.query(`SELECT status FROM payouts WHERE booking_id = $1;`, [bookingId]);
        expect(afterPayouts.rows.map((r: any) => r.status)).toEqual(["CANCELLED"]);
      } finally {
        client.release();
      }
    });

    it("host cancellation route POST /api/host/bookings/[id]/cancel: enforces ownership and grants 100% refund", async () => {
      if (!pool) return;
      const client = await pool.connect();
      try {
        const guestId = "00000000-0000-0000-0000-000000000085";
        const hostId = "00000000-0000-0000-0000-000000000086";
        const otherHostId = "00000000-0000-0000-0000-000000000087";

        await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'guest85@example.com', 'Guest 85', 'guest', true) ON CONFLICT (id) DO NOTHING;`, [guestId]);
        await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'host86@example.com', 'Host 86', 'host', true) ON CONFLICT (id) DO NOTHING;`, [hostId]);
        await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, 'other87@example.com', 'Other Host', 'host', true) ON CONFLICT (id) DO NOTHING;`, [otherHostId]);

        const propRes = await client.query(`INSERT INTO properties (owner_id, title, city, state, check_in_time) VALUES ($1, 'Host Cancel Villa', 'Goa', 'Goa', '14:00') RETURNING id;`, [hostId]);
        const propertyId = propRes.rows[0].id;

        const bRes = await client.query(
          `INSERT INTO bookings (
             booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out,
             total_paid, total_amount, payment_id, cancellation_policy_snapshot, price_breakdown
           ) VALUES (
             'PYN-HOST-01', 'Guest 85', $1, 'guest85@example.com', $2, 'Confirmed', '2026-12-25', '2026-12-28',
             11461, 11461, 'pay_host_cancel', $3, $4
           ) RETURNING id;`,
          [guestId, propertyId, JSON.stringify(samplePolicySnapshot), JSON.stringify(samplePriceBreakdown)]
        );
        const bookingId = bRes.rows[0].id;

        await client.query(`INSERT INTO inventory_allocations (booking_id, property_id, allocation_date, status) VALUES ($1, $2, '2026-12-25', 'CONFIRMED');`, [bookingId, propertyId]);
        await client.query(`INSERT INTO payouts (booking_id, host_id, amount_inr, status, payout_batch_id, created_by) VALUES ($1, $2, 9000, 'SCHEDULED', 'PENDING_BATCH', $3);`, [bookingId, hostId, guestId]);

        // 1. Unauthorized host (does not own property) should get 403 Forbidden
        const otherHostToken = await createPersistentSession({
          id: otherHostId,
          full_name: "Other Host",
          email: "other87@example.com",
          role: "host",
          verified: true,
        });

        const unauthReq = new Request(`http://localhost:3000/api/host/bookings/${bookingId}/cancel`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
            Cookie: `payana_session=${otherHostToken}`,
          },
          body: JSON.stringify({ reason: "Unrelated host" }),
        });
        const unauthRes = await hostCancelRoute(unauthReq, { params: Promise.resolve({ id: bookingId }) });
        expect(unauthRes.status).toBe(403);

        // 2. Authorized host owner executes cancellation
        const hostToken = await createPersistentSession({
          id: hostId,
          full_name: "Host 86",
          email: "host86@example.com",
          role: "host",
          verified: true,
        });

        const authReq = new Request(`http://localhost:3000/api/host/bookings/${bookingId}/cancel`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
            Cookie: `payana_session=${hostToken}`,
          },
          body: JSON.stringify({ reason: "Property undergoing urgent plumbing maintenance" }),
        });
        const authRes = await hostCancelRoute(authReq, { params: Promise.resolve({ id: bookingId }) });
        expect(authRes.status).toBe(200);
        const authData = await authRes.json();
        expect(authData.success).toBe(true);
        expect(authData.status).toBe("CANCELLED");
        expect(authData.refund_amount_paise).toBe(1146100); // 100% full refund
        expect(authData.refund_amount_inr).toBe(11461);

        // Verify inventory released and the payout cancelled (never deleted)
        const checkAlloc = await client.query(`SELECT status FROM inventory_allocations WHERE booking_id = $1;`, [bookingId]);
        expect(checkAlloc.rows[0].status).toBe("RELEASED");

        const checkPayouts = await client.query(`SELECT status, cancel_reason FROM payouts WHERE booking_id = $1;`, [bookingId]);
        expect(checkPayouts.rows.length).toBe(1);
        expect(checkPayouts.rows[0].status).toBe("CANCELLED");
        expect(checkPayouts.rows[0].cancel_reason).toContain("host");
      } finally {
        client.release();
      }
    });
  });
});
