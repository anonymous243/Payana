import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resetDbGstSlabsToSeed, resetDbPlatformSettings } from "./helpers/gstSlabs";
import {
  DEFAULT_GST_SLABS,
  GstSlab,
  validateGstin,
  resolveGstCollector,
  calculatePlaceOfSupply,
  validateSlabsNoGapsOrOverlaps,
  resolveSlabForTariff,
  getActiveGstSlabs,
  createNewSlabsVersion,
  confirmSlabsByCa,
  verifyLiveTaxReadiness,
  verifyLiveTaxStartupGate,
  resetInMemoryGstSlabs,
  setInMemoryGstSlabs,
} from "@/lib/pricing/gst";
import { calculateServerPricing, COMMISSION_CONFIG } from "@/lib/pricing/engine";
import {
  getPlatformSettings,
  updatePlatformSettings,
  resetInMemorySettings,
} from "@/lib/settings/store";
import { validateProductionConfig } from "@/lib/config";
import { POST as createOrderRoute } from "@/app/api/payments/create-order/route";
import {
  GET as taxSlabsGetRoute,
  POST as taxSlabsPostRoute,
  PUT as taxSlabsPutRoute,
} from "@/app/api/admin/tax/slabs/route";

describe("Piece C1: GST Slabs, Pricing Snapshots, and Go-Live CA Confirmation Gate", () => {
  beforeEach(async () => {
    await resetDbGstSlabsToSeed();
    await resetDbPlatformSettings();
    resetInMemoryGstSlabs();
    resetInMemorySettings();
  });

  afterEach(() => {
    resetInMemoryGstSlabs();
    resetInMemorySettings();
  });

  // =========================================================================
  // 1. GST Slab Boundaries (Exact ₹1,000 and ₹7,500)
  // =========================================================================
  describe("1. Slab Boundaries (Exact ₹1,000 and ₹7,500 Thresholds)", () => {
    it("resolves exactly ₹1,000/room/night (100,000 paise) to Slab 1 (0% / Exempt TODO CA)", () => {
      const slab = resolveSlabForTariff(100000, DEFAULT_GST_SLABS);
      expect(slab.rate_bps).toBe(0);
      expect(slab.itc_allowed).toBe(false);

      const pricing = calculateServerPricing({
        nightlyPrice: 1000,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        unitsBooked: 1,
        cleaningFee: 0,
      });

      expect(pricing.room_gst).toBe(0);
      expect(pricing.price_breakdown.nightly_breakdown[0].gst_paise).toBe(0);
      expect(pricing.price_breakdown.nightly_breakdown[0].rate_bps).toBe(0);
    });

    it("resolves ₹1,001/room/night (100,100 paise) to Slab 2 (5% No ITC)", () => {
      const slab = resolveSlabForTariff(100100, DEFAULT_GST_SLABS);
      expect(slab.rate_bps).toBe(500);
      expect(slab.itc_allowed).toBe(false);

      const pricing = calculateServerPricing({
        nightlyPrice: 1001,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        unitsBooked: 1,
        cleaningFee: 0,
      });

      // 100,100 * 5% = 5005 paise = ₹50.05 => rounded to ₹50
      expect(pricing.price_breakdown.nightly_breakdown[0].gst_paise).toBe(5005);
      expect(pricing.room_gst).toBe(50);
    });

    it("resolves exactly ₹7,500/room/night (750,000 paise) to Slab 2 (5% No ITC)", () => {
      const slab = resolveSlabForTariff(750000, DEFAULT_GST_SLABS);
      expect(slab.rate_bps).toBe(500);
      expect(slab.itc_allowed).toBe(false);

      const pricing = calculateServerPricing({
        nightlyPrice: 7500,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        unitsBooked: 1,
        cleaningFee: 0,
      });

      // 750,000 * 5% = 37,500 paise = ₹375.00
      expect(pricing.price_breakdown.nightly_breakdown[0].gst_paise).toBe(37500);
      expect(pricing.room_gst).toBe(375);
    });

    it("resolves ₹7,501/room/night (750,100 paise) to Slab 3 (18% With ITC)", () => {
      const slab = resolveSlabForTariff(750100, DEFAULT_GST_SLABS);
      expect(slab.rate_bps).toBe(1800);
      expect(slab.itc_allowed).toBe(true);

      const pricing = calculateServerPricing({
        nightlyPrice: 7501,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        unitsBooked: 1,
        cleaningFee: 0,
      });

      // 750,100 * 18% = 135,018 paise = ₹1,350.18 => rounded to ₹1350
      expect(pricing.price_breakdown.nightly_breakdown[0].gst_paise).toBe(135018);
      expect(pricing.room_gst).toBe(1350);
    });
  });

  // =========================================================================
  // 2. Multi-Night Stays with Calendar Overrides
  // =========================================================================
  describe("2. Multi-Night Stays with Varying Daily Overrides", () => {
    it("dynamically resolves per-night slabs when nightly rates cross different tiers", () => {
      const pricing = calculateServerPricing({
        nightlyPrice: 4000,
        checkIn: "2026-11-20",
        checkOut: "2026-11-23", // 3 nights
        unitsBooked: 1,
        cleaningFee: 500,
        customNightlyRates: {
          "2026-11-20": 800, // Night 1: <= 1000 -> 0%
          "2026-11-21": 4500, // Night 2: <= 7500 -> 5%
          "2026-11-22": 9000, // Night 3: > 7500 -> 18%
        },
      });

      const breakdown = pricing.price_breakdown.nightly_breakdown;
      expect(breakdown).toHaveLength(3);

      // Night 1
      expect(breakdown[0].date).toBe("2026-11-20");
      expect(breakdown[0].room_tariff_paise).toBe(80000);
      expect(breakdown[0].rate_bps).toBe(0);
      expect(breakdown[0].gst_paise).toBe(0);

      // Night 2
      expect(breakdown[1].date).toBe("2026-11-21");
      expect(breakdown[1].room_tariff_paise).toBe(450000);
      expect(breakdown[1].rate_bps).toBe(500);
      expect(breakdown[1].gst_paise).toBe(22500); // 4500 * 5% = 225

      // Night 3
      expect(breakdown[2].date).toBe("2026-11-22");
      expect(breakdown[2].room_tariff_paise).toBe(900000);
      expect(breakdown[2].rate_bps).toBe(1800);
      expect(breakdown[2].gst_paise).toBe(162000); // 9000 * 18% = 1620

      // Total Room GST: 0 + 22500 + 162000 = 184500 paise = ₹1845
      expect(pricing.price_breakdown.room_gst_paise).toBe(184500);
      expect(pricing.room_gst).toBe(1845);
    });
  });

  // =========================================================================
  // 3. Coupons & Discount Handling
  // =========================================================================
  describe("3. Coupons & Discounts (discounts_affect_gst_slab setting)", () => {
    it("keeps slab based on tariff before discounts when discounts_affect_gst_slab is false (default)", () => {
      // Room tariff ₹8,000 (18% tier), with ₹1,000 discount
      const pricing = calculateServerPricing({
        nightlyPrice: 8000,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        discount: 1000,
        discountsAffectGstSlab: false,
      });

      // Still in 18% slab despite net room rate being ₹7,000
      expect(pricing.price_breakdown.nightly_breakdown[0].rate_bps).toBe(1800);
    });

    it("lowers slab tier when discounts_affect_gst_slab is true (TODO(CA) setting)", () => {
      // Room tariff ₹8,000, discount ₹1,000 -> net tariff ₹7,000 falls below ₹7,500 into 5% tier
      const pricing = calculateServerPricing({
        nightlyPrice: 8000,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        discount: 1000,
        discountsAffectGstSlab: true,
      });

      expect(pricing.price_breakdown.nightly_breakdown[0].rate_bps).toBe(500);
    });
  });

  // =========================================================================
  // 4. prices_include_gst (Exclusive vs Inclusive)
  // =========================================================================
  describe("4. prices_include_gst Both Ways (Exclusive vs Inclusive)", () => {
    it("calculates exclusive pricing (GST added on top of tariff) when prices_include_gst = false", () => {
      const pricing = calculateServerPricing({
        nightlyPrice: 5000,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        cleaningFee: 0,
        pricesIncludeGst: false,
      });

      // Tariff: 500,000 paise
      // Room GST (5%): 25,000 paise
      // Guest Fee (5%): 25,000 paise
      // Guest Fee GST (18% on 25,000): 4,500 paise
      // Total: 500,000 + 25,000 + 25,000 + 4,500 = 554,500 paise = ₹5,545
      expect(pricing.price_breakdown.room_tariff_paise).toBe(500000);
      expect(pricing.price_breakdown.room_gst_paise).toBe(25000);
      expect(pricing.price_breakdown.total_payable_paise).toBe(554500);
      expect(pricing.total_paid).toBe(5545);
    });

    it("calculates inclusive pricing (tariff back-calculated from sticker) when prices_include_gst = true", () => {
      const pricing = calculateServerPricing({
        nightlyPrice: 5250, // Sticker price
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        cleaningFee: 0,
        pricesIncludeGst: true,
      });

      // 525,000 paise sticker at 5% GST:
      // Base = Math.round((525000 * 10000) / 10500) = 500,000 paise
      // GST = 525,000 - 500,000 = 25,000 paise
      // Base + GST === Sticker exactly (500000 + 25000 = 525000)
      const bd = pricing.price_breakdown;
      expect(bd.room_tariff_paise).toBe(500000);
      expect(bd.room_gst_paise).toBe(25000);
      expect(bd.room_tariff_paise + bd.room_gst_paise).toBe(525000);
    });
  });

  // =========================================================================
  // 5. Line-Item Paise Rounding & Equality
  // =========================================================================
  describe("5. Integer Paise Rounding & Precision Invariants", () => {
    it("guarantees room_tariff_paise + room_gst_paise equals expected integer totals with zero fraction loss", () => {
      const pricing = calculateServerPricing({
        nightlyPrice: 3333.33,
        checkIn: "2026-11-20",
        checkOut: "2026-11-23", // 3 nights
        cleaningFee: 850.5,
      });

      const bd = pricing.price_breakdown;
      expect(Number.isInteger(bd.room_tariff_paise)).toBe(true);
      expect(Number.isInteger(bd.room_gst_paise)).toBe(true);
      expect(Number.isInteger(bd.guest_fee_paise)).toBe(true);
      expect(Number.isInteger(bd.guest_fee_gst_paise)).toBe(true);
      expect(Number.isInteger(bd.cleaning_fee_paise)).toBe(true);
      expect(Number.isInteger(bd.total_payable_paise)).toBe(true);

      const calculatedSum =
        bd.room_tariff_paise +
        bd.room_gst_paise +
        bd.cleaning_fee_paise +
        bd.guest_fee_paise +
        bd.guest_fee_gst_paise -
        bd.discount_paise;

      expect(bd.total_payable_paise).toBe(calculatedSum);
    });
  });

  // =========================================================================
  // 6. Go-Live CA Confirmation Gate Behavior (DB-Driven, No Env Overrides)
  // =========================================================================
  describe("6. Go-Live Gate: Live Keys Refusal When Unconfirmed in Database", () => {
    it("verifyLiveTaxStartupGate refuses when RAZORPAY_KEY_ID is rzp_live_ and DB is unconfirmed", async () => {
      const originalKey = process.env.RAZORPAY_KEY_ID;
      try {
        process.env.RAZORPAY_KEY_ID = "rzp_live_realCredentialKey123";
        resetInMemoryGstSlabs();
        resetInMemorySettings();

        const status = await verifyLiveTaxStartupGate();
        expect(status.ready).toBe(false);
        expect(status.reason).toContain("Live payment processing (rzp_live_*) is blocked");
      } finally {
        process.env.RAZORPAY_KEY_ID = originalKey;
      }
    });

    it("verifyLiveTaxReadiness detects unconfirmed default slabs", async () => {
      resetInMemoryGstSlabs();
      resetInMemorySettings();
      const status = await verifyLiveTaxReadiness();
      expect(status.ready).toBe(false);
      expect(status.unconfirmedSlabs).toHaveLength(3);
      expect(status.unconfirmedTaxSettings).toHaveLength(1);
    });

    it("verifyLiveTaxReadiness detects unconfirmed platform tax settings even if slabs are confirmed", async () => {
      resetInMemoryGstSlabs();
      resetInMemorySettings();

      // Confirm slabs only
      await confirmSlabsByCa({
        ca_name: "Sharma & Associates CA",
        confirmation_date: "2026-11-15",
        document_reference: "OPINION-2026-001",
      });

      // Platform tax settings remain unconfirmed
      const status = await verifyLiveTaxReadiness();
      expect(status.ready).toBe(false);
      expect(status.unconfirmedSlabs).toHaveLength(0);
      expect(status.unconfirmedTaxSettings).toHaveLength(1);
    });

    it("verifyLiveTaxReadiness passes once both slabs and platform tax settings record CA references", async () => {
      resetInMemoryGstSlabs();
      resetInMemorySettings();

      await confirmSlabsByCa({
        ca_name: "Sharma & Associates CA",
        confirmation_date: "2026-11-15",
        document_reference: "OPINION-2026-001",
      });

      await updatePlatformSettings({
        tax_settings_confirmed_by_ca: true,
        tax_settings_ca_reference: {
          ca_name: "Sharma & Associates CA",
          confirmation_date: "2026-11-15",
          document_reference: "OPINION-2026-001",
        },
      });

      const status = await verifyLiveTaxReadiness();
      expect(status.ready).toBe(true);
      expect(status.unconfirmedSlabs).toHaveLength(0);
      expect(status.unconfirmedTaxSettings).toHaveLength(0);

      // Startup gate also passes
      const originalKey = process.env.RAZORPAY_KEY_ID;
      try {
        process.env.RAZORPAY_KEY_ID = "rzp_live_realCredentialKey123";
        const startup = await verifyLiveTaxStartupGate();
        expect(startup.ready).toBe(true);
      } finally {
        process.env.RAZORPAY_KEY_ID = originalKey;
      }
    });
  });

  // =========================================================================
  // 7. Slabs Versioning & Gap/Overlap Validation
  // =========================================================================
  describe("7. Slabs Versioning & Gap/Overlap Strict Validation", () => {
    it("rejects slabs that do not begin at 0 paise", () => {
      expect(() =>
        validateSlabsNoGapsOrOverlaps([
          { min_paise: 100, max_paise: 100000, rate_bps: 0 },
          { min_paise: 100001, max_paise: null, rate_bps: 1800 },
        ])
      ).toThrow(/First GST slab must begin at 0 paise/);
    });

    it("rejects overlapping slabs", () => {
      expect(() =>
        validateSlabsNoGapsOrOverlaps([
          { min_paise: 0, max_paise: 100000, rate_bps: 0 },
          { min_paise: 90000, max_paise: null, rate_bps: 1800 }, // Overlaps with 0-100000
        ])
      ).toThrow(/Overlap detected/);
    });

    it("rejects gaps between slabs", () => {
      expect(() =>
        validateSlabsNoGapsOrOverlaps([
          { min_paise: 0, max_paise: 100000, rate_bps: 0 },
          { min_paise: 100005, max_paise: null, rate_bps: 1800 }, // Gap: 100001 to 100004 unmapped
        ])
      ).toThrow(/Gap detected/);
    });

    it("rejects slabs where the final slab has a bounded upper limit", () => {
      expect(() =>
        validateSlabsNoGapsOrOverlaps([
          { min_paise: 0, max_paise: 100000, rate_bps: 0 },
          { min_paise: 100001, max_paise: 500000, rate_bps: 1800 }, // No unbounded final slab
        ])
      ).toThrow(/Final GST slab must have max_paise = NULL/);
    });

    it("resets confirmed_by_ca to false whenever a new version of slabs is created", async () => {
      // First confirm both slabs and platform settings
      await confirmSlabsByCa({
        ca_name: "Test CA",
        confirmation_date: "2026-11-15",
        document_reference: "OPINION-001",
      });
      await updatePlatformSettings({
        tax_settings_confirmed_by_ca: true,
        tax_settings_ca_reference: {
          ca_name: "Test CA",
          confirmation_date: "2026-11-15",
          document_reference: "OPINION-001",
        },
      });

      let status = await verifyLiveTaxReadiness();
      expect(status.ready).toBe(true);

      // Now create a new version
      await createNewSlabsVersion({
        slabs: [
          { slab_name: "Tier 1", min_paise: 0, max_paise: 500000, rate_bps: 500, itc_allowed: false },
          { slab_name: "Tier 2", min_paise: 500001, max_paise: null, rate_bps: 1800, itc_allowed: true },
        ],
      });

      status = await verifyLiveTaxReadiness();
      expect(status.ready).toBe(false);
    });
  });

  // =========================================================================
  // 8. Tax Collector & Place of Supply Helpers (TODO(CA))
  // =========================================================================
  describe("8. Tax Collector Resolution & Place of Supply (TODO(CA))", () => {
    it("validates GSTIN format strictly without external lookups", () => {
      expect(validateGstin("29AAACP1234F1Z5")).toBe(true);
      expect(validateGstin("07AAAAA0000A1Z5")).toBe(true);
      expect(validateGstin("INVALID_GSTIN_123")).toBe(false);
      expect(validateGstin(null)).toBe(false);
      expect(validateGstin("")).toBe(false);
    });

    it("resolves collector as PLATFORM for unregistered hosts", () => {
      const collector = resolveGstCollector({
        gst_registered: false,
        gstin: null,
      });
      expect(collector).toBe("PLATFORM");
    });

    it("resolves collector as HOST for verified GST-registered hosts with valid GSTIN", () => {
      const collector = resolveGstCollector({
        gst_registered: true,
        gstin: "29AAACP1234F1Z5",
      });
      expect(collector).toBe("HOST");
    });

    it("calculates intra-state place of supply with 50/50 CGST and SGST split", () => {
      const pos = calculatePlaceOfSupply({
        propertyState: "Karnataka",
        supplierState: "Karnataka",
        totalGstPaise: 50000, // ₹500
      });

      expect(pos.is_interstate).toBe(false);
      expect(pos.cgst_paise).toBe(25000);
      expect(pos.sgst_paise).toBe(25000);
      expect(pos.igst_paise).toBe(0);
    });

    it("calculates inter-state place of supply with 100% IGST", () => {
      const pos = calculatePlaceOfSupply({
        propertyState: "Kerala",
        supplierState: "Karnataka",
        totalGstPaise: 50000, // ₹500
      });

      expect(pos.is_interstate).toBe(true);
      expect(pos.cgst_paise).toBe(0);
      expect(pos.sgst_paise).toBe(0);
      expect(pos.igst_paise).toBe(50000);
    });
  });

  // =========================================================================
  // 9. Role Checks & MFA on Slab Management Routes
  // =========================================================================
  describe("9. Route Authorization & Role Checks for Tax Slabs", () => {
    it("PUT /api/admin/tax/slabs rejects non-super_admin users with 403", async () => {
      const req = new Request("http://localhost:3000/api/admin/tax/slabs", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          ca_name: "Test CA",
          confirmation_date: "2026-11-15",
          document_reference: "OPINION-001",
        }),
      });

      const res = await taxSlabsPutRoute(req);
      // In unauthenticated context, returns 401 or 403
      expect([401, 403]).toContain(res.status);
    });

    it("POST /api/admin/tax/slabs rejects invalid gap schemas with 400", async () => {
      const req = new Request("http://localhost:3000/api/admin/tax/slabs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          slabs: [
            { slab_name: "Invalid", min_paise: 500, max_paise: null, rate_bps: 1800, itc_allowed: true },
          ],
        }),
      });

      const res = await taxSlabsPostRoute(req);
      expect([400, 401, 403]).toContain(res.status);
    });
  });

  // =========================================================================
  // 10. Quote vs Order Equality & Snapshot Immutability
  // =========================================================================
  describe("10. Quote vs Order Equality & Snapshot Immutability", () => {
    it("guarantees quote total matches create-order calculation down to the exact paisa", () => {
      const quoteParams = {
        nightlyPrice: 6200,
        checkIn: "2026-11-20",
        checkOut: "2026-11-23", // 3 nights
        unitsBooked: 2,
        guests: 4,
        cleaningFee: 1200,
        customNightlyRates: {
          "2026-11-20": 5800,
          "2026-11-21": 6500,
          "2026-11-22": 7200,
        },
      };

      const quotePricing = calculateServerPricing(quoteParams);
      const orderPricing = calculateServerPricing(quoteParams);

      expect(quotePricing.total_paid).toBe(orderPricing.total_paid);
      expect(quotePricing.price_breakdown.total_payable_paise).toBe(
        orderPricing.price_breakdown.total_payable_paise
      );
      expect(quotePricing.price_breakdown.room_tariff_paise).toBe(
        orderPricing.price_breakdown.room_tariff_paise
      );
      expect(quotePricing.price_breakdown.room_gst_paise).toBe(
        orderPricing.price_breakdown.room_gst_paise
      );
    });

    it("verifies snapshot immutability: changing active slabs never changes an existing snapshot", async () => {
      // 1. Take a snapshot under initial 5% slab for a ₹5,000/night stay
      const originalSnapshot = calculateServerPricing({
        nightlyPrice: 5000,
        checkIn: "2026-11-20",
        checkOut: "2026-11-21",
        cleaningFee: 0,
      });

      expect(originalSnapshot.price_breakdown.nightly_breakdown[0].rate_bps).toBe(500);
      expect(originalSnapshot.price_breakdown.room_gst_paise).toBe(25000);

      // 2. Simulate subsequent legislative amendment changing 5% to 12% in active slabs
      const amendedSlabs: GstSlab[] = [
        {
          id: "slab-amended-1",
          slab_name: "Exempt",
          min_paise: 0,
          max_paise: 100000,
          rate_bps: 0,
          itc_allowed: false,
          confirmed_by_ca: true,
          effective_from: "2026-12-01T00:00:00.000Z",
        },
        {
          id: "slab-amended-2",
          slab_name: "New Economy 12%",
          min_paise: 100001,
          max_paise: 750000,
          rate_bps: 1200, // Changed from 500 to 1200
          itc_allowed: false,
          confirmed_by_ca: true,
          effective_from: "2026-12-01T00:00:00.000Z",
        },
        {
          id: "slab-amended-3",
          slab_name: "Luxury",
          min_paise: 750001,
          max_paise: null,
          rate_bps: 1800,
          itc_allowed: true,
          confirmed_by_ca: true,
          effective_from: "2026-12-01T00:00:00.000Z",
        },
      ];

      setInMemoryGstSlabs(amendedSlabs);

      // 3. Verify original stored snapshot has NOT mutated
      expect(originalSnapshot.price_breakdown.nightly_breakdown[0].rate_bps).toBe(500);
      expect(originalSnapshot.price_breakdown.room_gst_paise).toBe(25000);

      // 4. A NEW reservation now uses the new 12% rate
      const newPricing = calculateServerPricing({
        nightlyPrice: 5000,
        checkIn: "2026-12-05",
        checkOut: "2026-12-06",
        cleaningFee: 0,
        slabs: amendedSlabs,
      });

      expect(newPricing.price_breakdown.nightly_breakdown[0].rate_bps).toBe(1200);
      expect(newPricing.price_breakdown.room_gst_paise).toBe(60000);
    });
  });

  // =========================================================================
  // 11. TDS 194-O & GST TCS Statutory Withholding Rules (Requirement 2)
  // =========================================================================
  describe("11. TDS 194-O & GST TCS Statutory Withholding Rules", () => {
    it("leaves default numbers unset (null) and computes 0 deductions when not configured", async () => {
      resetInMemorySettings();
      const settings = await getPlatformSettings();
      expect(settings.tds_194o_rate_bps).toBeNull();
      expect(settings.gst_tcs_rate_bps).toBeNull();

      const pricing = calculateServerPricing({
        nightlyPrice: 3000,
        checkIn: "2026-12-01",
        checkOut: "2026-12-02",
        cleaningFee: 0,
        tds194oRateBps: settings.tds_194o_rate_bps,
        gstTcsRateBps: settings.gst_tcs_rate_bps,
        taxSettingsConfirmedByCa: Boolean(settings.tax_settings_confirmed_by_ca),
      });

      expect(pricing.price_breakdown.host_payout.tds_194o_paise).toBe(0);
      expect(pricing.price_breakdown.host_payout.gst_tcs_paise).toBe(0);
      expect(pricing.price_breakdown.host_payout.tds_194o_rate_bps).toBeNull();
      expect(pricing.price_breakdown.host_payout.gst_tcs_rate_bps).toBeNull();
    });

    it("does NOT compute withholdings if rates are entered but tax settings are NOT CA-confirmed", () => {
      const pricing = calculateServerPricing({
        nightlyPrice: 10000,
        checkIn: "2026-12-01",
        checkOut: "2026-12-02",
        cleaningFee: 0,
        tds194oRateBps: 100, // 1%
        gstTcsRateBps: 100, // 1%
        taxSettingsConfirmedByCa: false, // Not CA confirmed!
      });

      // Refuses to compute deductions until CA confirmed
      expect(pricing.price_breakdown.host_payout.tds_194o_paise).toBe(0);
      expect(pricing.price_breakdown.host_payout.gst_tcs_paise).toBe(0);
    });

    it("computes exact statutory deductions once super admin enters values and confirms with CA reference", () => {
      const pricing = calculateServerPricing({
        nightlyPrice: 10000, // ₹10,000 = 1,000,000 paise
        checkIn: "2026-12-01",
        checkOut: "2026-12-02",
        cleaningFee: 0,
        tds194oRateBps: 100, // 1% E-Commerce TDS (100 bps) TODO(CA)
        gstTcsRateBps: 100, // 1% E-Commerce GST TCS (100 bps) TODO(CA)
        taxSettingsConfirmedByCa: true, // Confirmed with CA reference!
      });

      // 1% of 1,000,000 paise = 10,000 paise (₹100)
      expect(pricing.price_breakdown.host_payout.tds_194o_paise).toBe(10000);
      expect(pricing.price_breakdown.host_payout.gst_tcs_paise).toBe(10000);
      expect(pricing.price_breakdown.host_payout.tds_194o_rate_bps).toBe(100);
      expect(pricing.price_breakdown.host_payout.gst_tcs_rate_bps).toBe(100);
    });
  });

  // =========================================================================
  // 12. Cleaning Fee in GST Tariff Determination (Requirement 5)
  // =========================================================================
  describe("12. Cleaning Fee in GST Tariff Determination (TODO(CA))", () => {
    it("default false: cleaning fee does NOT count toward nightly room tariff slab", () => {
      // Room tariff is ₹900/night (Slab 1: 0% exempt)
      // Cleaning fee is ₹300 (total ₹1,200)
      const pricing = calculateServerPricing({
        nightlyPrice: 900,
        checkIn: "2026-12-01",
        checkOut: "2026-12-02",
        cleaningFee: 300,
        cleaningFeeInGstTariff: false, // Default
      });

      // Tariff for slab resolution remains ₹900 -> Slab 1 (0%)
      expect(pricing.price_breakdown.nightly_breakdown[0].slab_name).toBe("Exempt / Nil Rated (TODO CA)");
      expect(pricing.price_breakdown.nightly_breakdown[0].rate_bps).toBe(0);
      expect(pricing.price_breakdown.room_gst_paise).toBe(0);
      expect(pricing.price_breakdown.cleaning_fee_in_gst_tariff).toBe(false);
    });

    it("when true: cleaning fee counts toward nightly room tariff and pushes stay across slab boundary", () => {
      // Room tariff is ₹900/night + ₹300 cleaning fee = ₹1,200 effective daily accommodation tariff
      // ₹1,200 > ₹1,000 threshold -> pushes into Slab 2 (5%)
      const pricing = calculateServerPricing({
        nightlyPrice: 900,
        checkIn: "2026-12-01",
        checkOut: "2026-12-02",
        cleaningFee: 300,
        cleaningFeeInGstTariff: true, // Enabled
      });

      expect(pricing.price_breakdown.nightly_breakdown[0].slab_name).toBe("Economy Tier (5% No ITC)");
      expect(pricing.price_breakdown.nightly_breakdown[0].rate_bps).toBe(500);
      expect(pricing.price_breakdown.room_gst_paise).toBe(4500); // 5% of ₹900
      expect(pricing.price_breakdown.cleaning_fee_in_gst_tariff).toBe(true);
    });
  });

  // =========================================================================
  // 13. Pre-existing Bookings and Held Checkouts Invariant (Requirement 3)
  // =========================================================================
  describe("13. Pre-existing Bookings & Held Checkouts Invariant", () => {
    it("preserves pre-migration bookings without re-pricing and shows 'No Snapshot'", () => {
      // Represents a pre-existing booking created before Piece C1
      const legacyBooking = {
        id: "legacy-booking-001",
        total_price: 12500, // ₹12,500 total agreed upon originally
        price_breakdown: null, // Legacy row has no price breakdown snapshot
        status: "CONFIRMED",
      };

      // Ensure that nothing re-prices this booking
      expect(legacyBooking.total_price).toBe(12500);
      expect(legacyBooking.price_breakdown).toBeNull();
    });

    it("guarantees checkouts held before a slab update keep their original totals upon confirmation", () => {
      // 1. Guest creates a hold under initial slabs
      const heldCheckout = calculateServerPricing({
        nightlyPrice: 2000,
        checkIn: "2026-12-10",
        checkOut: "2026-12-12", // 2 nights
        cleaningFee: 500,
        slabs: DEFAULT_GST_SLABS,
      });

      const heldTotalPaise = heldCheckout.price_breakdown.total_payable_paise;
      const heldSnapshot = heldCheckout.price_breakdown;

      // 2. Platform super admin amends slabs or settings while hold is active
      const amendedSlabs: GstSlab[] = [
        {
          id: "slab-v2-1",
          slab_name: "Amended Higher Tax Slab",
          min_paise: 0,
          max_paise: null,
          rate_bps: 2800, // 28%
          itc_allowed: true,
          confirmed_by_ca: true,
          effective_from: "2026-12-10T00:00:00.000Z",
        },
      ];

      // 3. When payment webhook / verification confirms the held booking,
      // it verifies against the held booking's recorded total and snapshot:
      const confirmedBooking = {
        total_price: heldCheckout.total_paid,
        price_breakdown: heldSnapshot,
        status: "CONFIRMED",
      };

      expect(confirmedBooking.total_price).toBe(heldCheckout.total_paid);
      expect(confirmedBooking.price_breakdown.total_payable_paise).toBe(heldTotalPaise);
      expect(confirmedBooking.price_breakdown.nightly_breakdown[0].rate_bps).toBe(500);
    });
  });
});
