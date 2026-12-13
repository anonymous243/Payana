import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  calculateRefund,
  parseCheckInMoment,
} from "@/lib/cancellation/refund";
import {
  SEED_CANCELLATION_PRESETS,
  validatePolicyTiers,
  buildCancellationPolicySnapshot,
} from "@/lib/cancellation/store";
import { CancellationPolicySnapshot } from "@/lib/cancellation/types";
import { getDbPool } from "@/lib/db";

describe("Piece C2a: Cancellation Policies & Refund Engine", () => {
  // Helper to extract preset snapshot
  function getPresetSnapshot(name: "FLEXIBLE" | "MODERATE" | "STRICT" | "NON_REFUNDABLE", checkInTime = "14:00"): CancellationPolicySnapshot {
    const policy = SEED_CANCELLATION_PRESETS.find((p) => p.name === name)!;
    return {
      policy_id: policy.id,
      name: policy.name,
      display_name: policy.display_name,
      description: policy.description,
      check_in_time: checkInTime,
      captured_at: new Date().toISOString(),
      tiers: policy.tiers.map((t, idx) => ({
        cutoff_hours: t.cutoff_hours,
        refund_room_rate_bps: t.refund_room_rate_bps,
        refund_cleaning_fee: t.refund_cleaning_fee,
        refund_platform_fee: t.refund_platform_fee,
        guest_explanation: t.guest_explanation,
        tier_order: idx + 1,
      })),
    };
  }

  // Standard sample price breakdown (in integer paise)
  // Room: ₹10,000 (1000000 paise) less ₹1,000 discount (100000 paise) = ₹9,000 net (900000 paise)
  // Room GST (12%): ₹1,080 (108000 paise)
  // Cleaning fee: ₹850 (85000 paise)
  // Platform fee (5%): ₹450 (45000 paise)
  // Platform fee GST (18%): ₹81 (8100 paise)
  // Total payable: 900000 + 108000 + 85000 + 45000 + 8100 = 1146100 paise (₹11,461)
  const samplePriceBreakdown = {
    room_tariff_paise: 1000000,
    discount_paise: 100000,
    room_gst_paise: 108000,
    cleaning_fee_paise: 85000,
    guest_fee_paise: 45000,
    guest_fee_gst_paise: 8100,
    total_payable_paise: 1146100,
  };

  describe("1. Asia/Kolkata Cut-Off & Boundary Invariants", () => {
    const checkInDate = "2026-12-01";
    const checkInTime = "14:00"; // 2:00 PM Asia/Kolkata
    const snapshot = getPresetSnapshot("FLEXIBLE", checkInTime);

    it("parses check-in moment to exact Asia/Kolkata (+05:30) timestamp", () => {
      const { checkInMomentMs, checkInMomentIso } = parseCheckInMoment(checkInDate, checkInTime);
      // 2026-12-01T14:00:00+05:30 = 2026-12-01T08:30:00.000Z
      expect(new Date(checkInMomentMs).toISOString()).toBe("2026-12-01T08:30:00.000Z");
      expect(checkInMomentIso).toBe("2026-12-01T08:30:00.000Z");
    });

    it("boundary at exactly 24.0 hours before check-in qualifies for 100% refund tier", () => {
      // Exactly 24 hours prior to 2026-12-01T14:00:00+05:30 is 2026-11-30T14:00:00+05:30 (08:30:00.000Z)
      const exactCutoff = "2026-11-30T14:00:00+05:30";

      const result = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: exactCutoff,
      });

      expect(result.cutoff_hours).toBe(24);
      expect(result.hours_before_checkin).toBe(24);
      expect(result.refund_room_rate_bps).toBe(10000);
      expect(result.refund_cleaning_fee).toBe(true);
      expect(result.refund_platform_fee).toBe(true);

      // 100% refund on all lines
      expect(result.line_items.room_tariff_paise).toBe(900000);
      expect(result.line_items.room_gst_paise).toBe(108000);
      expect(result.line_items.cleaning_fee_paise).toBe(85000);
      expect(result.line_items.platform_fee_paise).toBe(45000);
      expect(result.line_items.platform_fee_gst_paise).toBe(8100);
      expect(result.line_items.total_refund_paise).toBe(1146100);
      expect(result.line_items.total_refund_inr).toBe(11461);
    });

    it("boundary 1 second past cutoff falls to 0-hour tier (non-refundable room tariff)", () => {
      // 1 second after 24h cutoff: 23 hours, 59 minutes, 59 seconds before check-in
      const oneSecondLate = "2026-11-30T14:00:01+05:30";

      const result = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: oneSecondLate,
      });

      expect(result.cutoff_hours).toBe(0);
      expect(result.hours_before_checkin).toBeLessThan(24);
      expect(result.refund_room_rate_bps).toBe(0);
      expect(result.refund_cleaning_fee).toBe(true);
      expect(result.refund_platform_fee).toBe(false);

      // Room tariff & platform fee are NOT refunded; only cleaning fee is refunded
      expect(result.line_items.room_tariff_paise).toBe(0);
      expect(result.line_items.room_gst_paise).toBe(0);
      expect(result.line_items.cleaning_fee_paise).toBe(85000);
      expect(result.line_items.platform_fee_paise).toBe(0);
      expect(result.line_items.platform_fee_gst_paise).toBe(0);
      expect(result.line_items.total_refund_paise).toBe(85000);
      expect(result.line_items.total_refund_inr).toBe(850);
    });

    it("boundary 1 second before cutoff qualifies for 24h tier", () => {
      // 1 second before 24h cutoff: 24 hours, 0 minutes, 1 second before check-in
      const oneSecondEarly = "2026-11-30T13:59:59+05:30";

      const result = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: oneSecondEarly,
      });

      expect(result.cutoff_hours).toBe(24);
      expect(result.refund_room_rate_bps).toBe(10000);
      expect(result.line_items.total_refund_paise).toBe(1146100);
    });

    it("post-checkin cancellation returns zero refund across all line items", () => {
      // 1 hour after check-in has passed
      const postCheckIn = "2026-12-01T15:00:00+05:30";

      const result = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: postCheckIn,
      });

      expect(result.hours_before_checkin).toBeLessThan(0);
      expect(result.line_items.total_refund_paise).toBe(0);
      expect(result.line_items.room_tariff_paise).toBe(0);
      expect(result.line_items.cleaning_fee_paise).toBe(0);
      expect(result.line_items.platform_fee_paise).toBe(0);
    });
  });

  describe("2. All Four Presets Verification", () => {
    const checkInDate = "2026-12-15";
    const checkInTime = "14:00";

    it("verifies MODERATE preset (120h full refund, 24h 50% room refund, 0h non-refundable)", () => {
      const snapshot = getPresetSnapshot("MODERATE");

      // Test 1: At 6 days (144 hours) before check-in -> 100% refund
      const earlyCancel = "2026-12-09T14:00:00+05:30";
      const res1 = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: earlyCancel,
      });
      expect(res1.cutoff_hours).toBe(120);
      expect(res1.line_items.total_refund_paise).toBe(1146100);

      // Test 2: At 48 hours before check-in -> 50% room, 50% room GST, cleaning fee, NO platform fee
      const midCancel = "2026-12-13T14:00:00+05:30";
      const res2 = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: midCancel,
      });
      expect(res2.cutoff_hours).toBe(24);
      expect(res2.refund_room_rate_bps).toBe(5000);
      expect(res2.refund_platform_fee).toBe(false);

      // Room: 50% of 900,000 = 450,000
      expect(res2.line_items.room_tariff_paise).toBe(450000);
      // Room GST: 50% of 108,000 = 54,000
      expect(res2.line_items.room_gst_paise).toBe(54000);
      // Cleaning: 85,000
      expect(res2.line_items.cleaning_fee_paise).toBe(85000);
      // Platform fee & GST: 0
      expect(res2.line_items.platform_fee_paise).toBe(0);
      expect(res2.line_items.platform_fee_gst_paise).toBe(0);
      // Total: 450000 + 54000 + 85000 = 589000 paise (₹5,890)
      expect(res2.line_items.total_refund_paise).toBe(589000);
      expect(res2.line_items.total_refund_inr).toBe(5890);

      // Test 3: At 12 hours before check-in -> 0h tier (cleaning fee only)
      const lateCancel = "2026-12-15T02:00:00+05:30";
      const res3 = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: lateCancel,
      });
      expect(res3.cutoff_hours).toBe(0);
      expect(res3.line_items.total_refund_paise).toBe(85000);
    });

    it("verifies STRICT preset (336h full refund, 168h 50% room refund, 0h non-refundable)", () => {
      const snapshot = getPresetSnapshot("STRICT");

      // Test 1: At 15 days before check-in -> 100% refund
      const earlyCancel = "2026-11-30T14:00:00+05:30";
      const res1 = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: earlyCancel,
      });
      expect(res1.cutoff_hours).toBe(336);
      expect(res1.line_items.total_refund_paise).toBe(1146100);

      // Test 2: At 10 days (240h) before check-in -> 50% room, 50% room GST, cleaning fee
      const midCancel = "2026-12-05T14:00:00+05:30";
      const res2 = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: midCancel,
      });
      expect(res2.cutoff_hours).toBe(168);
      expect(res2.line_items.room_tariff_paise).toBe(450000);
      expect(res2.line_items.room_gst_paise).toBe(54000);
      expect(res2.line_items.cleaning_fee_paise).toBe(85000);
      expect(res2.line_items.total_refund_paise).toBe(589000);

      // Test 3: At 3 days (72h) before check-in -> 0h tier (cleaning fee only)
      const lateCancel = "2026-12-12T14:00:00+05:30";
      const res3 = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: lateCancel,
      });
      expect(res3.cutoff_hours).toBe(0);
      expect(res3.line_items.total_refund_paise).toBe(85000);
    });

    it("verifies NON_REFUNDABLE preset (always 0% room refund, cleaning fee non-refundable by default business decision)", () => {
      const snapshot = getPresetSnapshot("NON_REFUNDABLE");

      // Even cancelled 30 days ahead: non-refundable room tariff and fees
      const cancelDate = "2026-11-15T14:00:00+05:30";
      const res = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate,
        checkInTime,
        cancellationTimestamp: cancelDate,
      });

      expect(res.cutoff_hours).toBe(0);
      expect(res.refund_room_rate_bps).toBe(0);
      expect(res.refund_cleaning_fee).toBe(false);
      expect(res.line_items.room_tariff_paise).toBe(0);
      expect(res.line_items.room_gst_paise).toBe(0);
      expect(res.line_items.platform_fee_paise).toBe(0);
      expect(res.line_items.platform_fee_gst_paise).toBe(0);
      expect(res.line_items.cleaning_fee_paise).toBe(0);
      expect(res.line_items.total_refund_paise).toBe(0);
    });
  });

  describe("3. GST Proportions, Rounding & Integer Math", () => {
    it("maintains strict GST proportionality with odd paise rounding", () => {
      const snapshot = getPresetSnapshot("MODERATE");

      // Odd paise values to test rounding precision
      const oddBreakdown = {
        room_tariff_paise: 955555, // ₹9,555.55
        discount_paise: 0,
        room_gst_paise: 114667, // ₹1,146.67 (12%)
        cleaning_fee_paise: 75550, // ₹755.50
        guest_fee_paise: 47778, // ₹477.78
        guest_fee_gst_paise: 8600, // ₹86.00
        total_payable_paise: 1202150,
      };

      // 50% cancellation tier (48h before check-in)
      const res = calculateRefund({
        bookingPriceBreakdown: oddBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate: "2026-12-10",
        checkInTime: "14:00",
        cancellationTimestamp: "2026-12-08T14:00:00+05:30",
      });

      // 50% of 955,555 = 477,777.5 -> rounded to 477778
      expect(res.line_items.room_tariff_paise).toBe(477778);
      // 50% of 114,667 = 57,333.5 -> rounded to 57334
      expect(res.line_items.room_gst_paise).toBe(57334);
      // All amounts must be integers (no decimals)
      expect(Number.isInteger(res.line_items.room_tariff_paise)).toBe(true);
      expect(Number.isInteger(res.line_items.room_gst_paise)).toBe(true);
      expect(Number.isInteger(res.line_items.total_refund_paise)).toBe(true);
    });

    it("reports platform fee GST as its own distinct line item", () => {
      const snapshot = getPresetSnapshot("FLEXIBLE");

      const res = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate: "2026-12-10",
        checkInTime: "14:00",
        cancellationTimestamp: "2026-12-05T14:00:00+05:30",
      });

      expect(res.line_items).toHaveProperty("platform_fee_paise");
      expect(res.line_items).toHaveProperty("platform_fee_gst_paise");
      expect(res.line_items.platform_fee_paise).toBe(45000);
      expect(res.line_items.platform_fee_gst_paise).toBe(8100);
    });

    it("derives GST refund lines from stored price_breakdown amounts, and at 100% all lines equal original paid amounts exactly", () => {
      const snapshot = getPresetSnapshot("FLEXIBLE");

      // Complex price breakdown with non-trivial amounts, discount, and GST
      const complexBreakdown = {
        room_tariff_paise: 943725,
        discount_paise: 50000,
        room_gst_paise: 107247,
        cleaning_fee_paise: 74990,
        guest_fee_paise: 44686,
        guest_fee_gst_paise: 8043,
        total_payable_paise: 1128691,
      };

      const res = calculateRefund({
        bookingPriceBreakdown: complexBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate: "2026-12-10",
        checkInTime: "14:00",
        cancellationTimestamp: "2026-12-05T14:00:00+05:30", // >24h -> 100% refund tier
      });

      expect(res.refund_room_rate_bps).toBe(10000);
      expect(res.refund_cleaning_fee).toBe(true);
      expect(res.refund_platform_fee).toBe(true);

      // Line items derived directly from stored price_breakdown without recalculating tax rates
      expect(res.line_items.room_tariff_paise).toBe(complexBreakdown.room_tariff_paise - complexBreakdown.discount_paise);
      expect(res.line_items.room_gst_paise).toBe(complexBreakdown.room_gst_paise);
      expect(res.line_items.cleaning_fee_paise).toBe(complexBreakdown.cleaning_fee_paise);
      expect(res.line_items.platform_fee_paise).toBe(complexBreakdown.guest_fee_paise);
      expect(res.line_items.platform_fee_gst_paise).toBe(complexBreakdown.guest_fee_gst_paise);

      // Total equals sum of line items and equals total_payable_paise exactly with 0 rounding error
      const sumOfLines =
        res.line_items.room_tariff_paise +
        res.line_items.room_gst_paise +
        res.line_items.cleaning_fee_paise +
        res.line_items.platform_fee_paise +
        res.line_items.platform_fee_gst_paise;

      expect(sumOfLines).toBe(complexBreakdown.total_payable_paise);
      expect(res.line_items.total_refund_paise).toBe(complexBreakdown.total_payable_paise);
    });
  });

  describe("4. Invariant: Never Refund More Than Total Paid", () => {
    it("strictly clamps total refund to total_payable_paise", () => {
      const snapshot = getPresetSnapshot("FLEXIBLE");

      // Corrupt or anomalous breakdown where components sum higher than total paid
      const cappedBreakdown = {
        room_tariff_paise: 1000000,
        discount_paise: 0,
        room_gst_paise: 180000,
        cleaning_fee_paise: 100000,
        guest_fee_paise: 50000,
        guest_fee_gst_paise: 9000,
        total_payable_paise: 800000, // Capped lower (e.g. coupon or partial adjustment)
      };

      const res = calculateRefund({
        bookingPriceBreakdown: cappedBreakdown,
        cancellationPolicySnapshot: snapshot,
        checkInDate: "2026-12-10",
        checkInTime: "14:00",
        cancellationTimestamp: "2026-12-05T14:00:00+05:30",
      });

      // Total refund must NEVER exceed 800000
      expect(res.line_items.total_refund_paise).toBe(800000);
      expect(res.line_items.total_refund_inr).toBe(8000);
    });
  });

  describe("5. Legacy Booking Handling", () => {
    it("routes bookings without policy snapshot to admin review with 0 auto-refund", () => {
      const res = calculateRefund({
        bookingPriceBreakdown: samplePriceBreakdown,
        cancellationPolicySnapshot: null, // Legacy booking without snapshot
        checkInDate: "2026-12-10",
        checkInTime: "14:00",
        cancellationTimestamp: "2026-12-05T14:00:00+05:30",
      });

      expect(res.is_admin_review_required).toBe(true);
      expect(res.review_reason).toContain("Legacy booking without cancellation policy snapshot");
      expect(res.line_items.total_refund_paise).toBe(0);
    });
  });

  describe("6. Tier Validation & Presets Invariants", () => {
    it("rejects tiers with non-descending cutoff hours", () => {
      expect(() => {
        validatePolicyTiers([
          { cutoff_hours: 24, refund_room_rate_bps: 10000, refund_cleaning_fee: true, refund_platform_fee: true, guest_explanation: "ok", tier_order: 1 },
          { cutoff_hours: 48, refund_room_rate_bps: 5000, refund_cleaning_fee: true, refund_platform_fee: false, guest_explanation: "bad", tier_order: 2 },
          { cutoff_hours: 0, refund_room_rate_bps: 0, refund_cleaning_fee: true, refund_platform_fee: false, guest_explanation: "ok", tier_order: 3 },
        ]);
      }).toThrow(/unique, strictly descending cutoff hours/);
    });

    it("rejects policies where the last tier is not 0 hours", () => {
      expect(() => {
        validatePolicyTiers([
          { cutoff_hours: 48, refund_room_rate_bps: 10000, refund_cleaning_fee: true, refund_platform_fee: true, guest_explanation: "ok", tier_order: 1 },
          { cutoff_hours: 24, refund_room_rate_bps: 5000, refund_cleaning_fee: true, refund_platform_fee: false, guest_explanation: "ok", tier_order: 2 },
        ]);
      }).toThrow(/final policy tier must have exactly 0 cutoff hours/);
    });

    it("verifies all seed presets contain NO TODO text in guest explanations", () => {
      for (const preset of SEED_CANCELLATION_PRESETS) {
        expect(preset.description.toUpperCase()).not.toContain("TODO");
        for (const tier of preset.tiers) {
          expect(tier.guest_explanation.toUpperCase()).not.toContain("TODO");
        }
      }
    });
  });

  describe("7. Admin API Route & Step-Up Authorization", () => {
    it("GET /api/admin/cancellation-policies returns all seed preset policies", async () => {
      const { createPersistentSession } = await import("@/lib/auth");
      const adminToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000001",
        full_name: "Admin User",
        email: "admin@payana.in",
        role: "super_admin",
        verified: true,
        mfa_enrolled: true,
      });

      const { GET } = await import("@/app/api/admin/cancellation-policies/route");
      const req = new Request("http://localhost:3000/api/admin/cancellation-policies", {
        headers: {
          Cookie: `payana_session=${adminToken}`,
        },
      });
      const res = await GET(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(Array.isArray(data.policies)).toBe(true);
      expect(data.policies.length).toBeGreaterThanOrEqual(4);
      const names = data.policies.map((p: any) => p.name);
      expect(names).toContain("FLEXIBLE");
      expect(names).toContain("MODERATE");
      expect(names).toContain("STRICT");
      expect(names).toContain("NON_REFUNDABLE");
    });

    it("PUT /api/admin/cancellation-policies refuses modification without settings:manage permission", async () => {
      const { createPersistentSession, getMemorySessionStore } = await import("@/lib/auth");
      const supportToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000003",
        full_name: "Support User",
        email: "support@payana.in",
        role: "support",
        verified: true,
        mfa_enrolled: true,
      });

      const { PUT } = await import("@/app/api/admin/cancellation-policies/route");
      const req = new Request("http://localhost:3000/api/admin/cancellation-policies", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${supportToken}`,
        },
        body: JSON.stringify({
          name: "FLEXIBLE",
          displayName: "Flexible",
          description: "Attempted edit",
          tiers: [{ cutoff_hours: 0, refund_room_rate_bps: 0, refund_cleaning_fee: false, refund_platform_fee: false, guest_explanation: "ok", tier_order: 1 }],
        }),
      });

      const res = await PUT(req);
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("settings:manage");
    });

    it("PUT /api/admin/cancellation-policies refuses modification without step-up MFA verification", async () => {
      const { createPersistentSession } = await import("@/lib/auth");
      const adminToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000001",
        full_name: "Admin User",
        email: "admin@payana.in",
        role: "super_admin",
        verified: true,
        mfa_enrolled: true,
      });

      const { PUT } = await import("@/app/api/admin/cancellation-policies/route");
      const req = new Request("http://localhost:3000/api/admin/cancellation-policies", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${adminToken}`,
          "x-require-stepup": "true",
        },
        body: JSON.stringify({
          name: "FLEXIBLE",
          displayName: "Flexible",
          description: "Updated description",
          tiers: [
            { cutoff_hours: 24, refund_room_rate_bps: 10000, refund_cleaning_fee: true, refund_platform_fee: true, guest_explanation: "ok", tier_order: 1 },
            { cutoff_hours: 0, refund_room_rate_bps: 0, refund_cleaning_fee: true, refund_platform_fee: false, guest_explanation: "ok", tier_order: 2 },
          ],
        }),
      });

      const res = await PUT(req);
      // Fails closed because step-up re-authentication is required
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("Step-up");
    });

    it("PUT /api/admin/cancellation-policies rejects invalid tier structures (last tier != 0h)", async () => {
      const { createPersistentSession, setSessionStepUpVerified } = await import("@/lib/auth");
      const adminToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000001",
        full_name: "Admin User",
        email: "admin@payana.in",
        role: "super_admin",
        verified: true,
        mfa_enrolled: true,
      });
      // Mark step-up verified in both memory and PostgreSQL
      await setSessionStepUpVerified(adminToken);

      const { PUT } = await import("@/app/api/admin/cancellation-policies/route");
      const req = new Request("http://localhost:3000/api/admin/cancellation-policies", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${adminToken}`,
          "x-require-stepup": "true",
        },
        body: JSON.stringify({
          name: "INVALID_POLICY",
          displayName: "Invalid Policy",
          description: "Test description",
          tiers: [
            { cutoff_hours: 24, refund_room_rate_bps: 10000, refund_cleaning_fee: true, refund_platform_fee: true, guest_explanation: "ok", tier_order: 1 },
            { cutoff_hours: 12, refund_room_rate_bps: 5000, refund_cleaning_fee: true, refund_platform_fee: false, guest_explanation: "ok", tier_order: 2 },
          ],
        }),
      });

      const res = await PUT(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("final policy tier must have exactly 0 cutoff hours");
    });

    it("PUT /api/admin/cancellation-policies rejects invalid bps or overly long explanation", async () => {
      const { createPersistentSession, setSessionStepUpVerified } = await import("@/lib/auth");
      const adminToken = await createPersistentSession({
        id: "00000000-0000-0000-0000-000000000001",
        full_name: "Admin User",
        email: "admin@payana.in",
        role: "super_admin",
        verified: true,
        mfa_enrolled: true,
      });
      await setSessionStepUpVerified(adminToken);

      const { PUT } = await import("@/app/api/admin/cancellation-policies/route");
      
      // Test 1: bps > 10000
      const req1 = new Request("http://localhost:3000/api/admin/cancellation-policies", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${adminToken}`,
        },
        body: JSON.stringify({
          name: "INVALID_BPS",
          displayName: "Invalid Bps",
          description: "Test",
          tiers: [
            { cutoff_hours: 0, refund_room_rate_bps: 12000, refund_cleaning_fee: false, refund_platform_fee: false, guest_explanation: "ok", tier_order: 1 },
          ],
        }),
      });
      const res1 = await PUT(req1);
      expect(res1.status).toBe(400);
      expect((await res1.json()).error).toContain("refund_room_rate_bps must be an integer between 0 and 10000");

      // Test 2: explanation > 500 characters
      const req2 = new Request("http://localhost:3000/api/admin/cancellation-policies", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `payana_session=${adminToken}`,
        },
        body: JSON.stringify({
          name: "LONG_EXPL",
          displayName: "Long Expl",
          description: "Test",
          tiers: [
            { cutoff_hours: 0, refund_room_rate_bps: 5000, refund_cleaning_fee: false, refund_platform_fee: false, guest_explanation: "A".repeat(501), tier_order: 1 },
          ],
        }),
      });
      const res2 = await PUT(req2);
      expect(res2.status).toBe(400);
      expect((await res2.json()).error).toContain("cannot exceed 500 characters");
    });
  });

  describe("8. Snapshotting & Immutability", () => {
    it("buildCancellationPolicySnapshot captures full policy tiers and property check-in time", async () => {
      const snapshot = await buildCancellationPolicySnapshot("FLEXIBLE", "15:00");
      expect(snapshot).not.toBeNull();
      expect(snapshot?.name).toBe("FLEXIBLE");
      expect(snapshot?.check_in_time).toBe("15:00");
      expect(snapshot?.tiers.length).toBe(2);
      expect(snapshot?.tiers[0].cutoff_hours).toBe(24);
      expect(snapshot?.tiers[1].cutoff_hours).toBe(0);
      expect(snapshot?.captured_at).toBeDefined();
    });

    it("returns null snapshot when property has no policy assigned (legacy property)", async () => {
      const snapshot = await buildCancellationPolicySnapshot(null, "14:00");
      expect(snapshot).toBeNull();
    });
  });
});
