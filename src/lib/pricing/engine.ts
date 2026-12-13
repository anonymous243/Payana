import { PriceSnapshot } from "../inventory/types";
import {
  GstSlab,
  DEFAULT_GST_SLABS,
  resolveSlabForTariff,
  resolveGstCollector,
  calculatePlaceOfSupply,
  NightlyPriceBreakdown,
  PriceBreakdownSnapshot,
} from "./gst";

export const COMMISSION_CONFIG = {
  HOST_FEE_RATE: 0.04, // 4% charged to property host
  GUEST_FEE_RATE: 0.05, // 5% charged to guest at checkout
  GST_RATE: 0.18, // 18% GST on platform intermediary fees (1800 bps)
  DEFAULT_CLEANING_FEE: 0,
  AIRBNB_BENCHMARK_GUEST_RATE: 0.15,
} as const;

export interface CalculateServerPriceParams {
  nightlyPrice: number;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  unitsBooked?: number;
  guests?: number;
  cleaningFee?: number;
  discount?: number;
  customNightlyRates?: Record<string, number>; // date -> custom price in INR
  slabs?: GstSlab[];
  pricesIncludeGst?: boolean; // default false (GST added on top)
  cleaningFeeInGstTariff?: boolean; // default false (TODO(CA): cleaning fee does not count toward tariff slab)
  discountsAffectGstSlab?: boolean; // default false (TODO(CA): slab from tariff before discounts)
  hostProfile?: { gst_registered?: boolean; gstin?: string } | null;
  propertyState?: string;
  platformFeeGstRateBps?: number; // default 1800 (18%)
  tds194oRateBps?: number | null; // default null ("not configured, ask CA", TODO(CA))
  gstTcsRateBps?: number | null; // default null ("not configured, ask CA", TODO(CA))
  taxSettingsConfirmedByCa?: boolean; // whether tax settings are CA-confirmed with reference
}

/**
 * Parses YYYY-MM-DD strings and generates an array of YYYY-MM-DD night dates
 * Check-in inclusive, check-out exclusive.
 */
export function getReservationNights(checkIn: string, checkOut: string): string[] {
  const [ciY, ciM, ciD] = checkIn.split("-").map((v) => parseInt(v, 10));
  const [coY, coM, coD] = checkOut.split("-").map((v) => parseInt(v, 10));

  const start = new Date(Date.UTC(ciY, ciM - 1, ciD));
  const end = new Date(Date.UTC(coY, coM - 1, coD));

  const diffMs = end.getTime() - start.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) {
    throw new Error(`Invalid date range: check-out (${checkOut}) must be strictly after check-in (${checkIn}).`);
  }

  const nights: string[] = [];
  const current = new Date(start);

  for (let i = 0; i < diffDays; i++) {
    const y = current.getUTCFullYear();
    const m = String(current.getUTCMonth() + 1).padStart(2, "0");
    const d = String(current.getUTCDate()).padStart(2, "0");
    nights.push(`${y}-${m}-${d}`);
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return nights;
}

/**
 * Server-Authoritative Pricing Engine (Piece C1 Hardened)
 *
 * Line-Item Rounding Rules (Integer Paise Everywhere):
 * 1. Nightly room rate in paise: Math.round(inr * 100) * units.
 * 2. Room GST (Exclusive): Math.round((tariffPaise * rateBps) / 10000) (Half-Up).
 * 3. Room GST (Inclusive): Base = Math.round((stickerPaise * 10000) / (10000 + rateBps)); GST = stickerPaise - Base.
 * 4. Cleaning fee: Math.round(inr * 100).
 * 5. Guest fee: Math.round((roomTariffPaise * guestFeeRateBps) / 10000).
 * 6. Guest fee GST: Math.round((guestFeePaise * platformFeeGstRateBps) / 10000).
 * 7. Host fee: Math.round((roomTariffPaise * hostFeeRateBps) / 10000).
 * 8. Host fee GST: Math.round((hostFeePaise * platformFeeGstRateBps) / 10000).
 * 9. TDS 194-O (1% TODO(CA)): Math.round((roomTariffPaise * 100) / 10000).
 * 10. GST TCS (1% TODO(CA)): Math.round((roomTariffPaise * 100) / 10000).
 */
export function calculateServerPricing({
  nightlyPrice,
  checkIn,
  checkOut,
  unitsBooked = 1,
  guests: _guests = 1,
  cleaningFee = COMMISSION_CONFIG.DEFAULT_CLEANING_FEE,
  discount = 0,
  customNightlyRates = {},
  slabs = DEFAULT_GST_SLABS,
  pricesIncludeGst = false,
  cleaningFeeInGstTariff = false,
  discountsAffectGstSlab = false,
  hostProfile,
  propertyState = "Karnataka",
  platformFeeGstRateBps = 1800,
  tds194oRateBps = null,
  gstTcsRateBps = null,
  taxSettingsConfirmedByCa = false,
}: CalculateServerPriceParams): PriceSnapshot {
  const nightsArray = getReservationNights(checkIn, checkOut);
  const totalNights = nightsArray.length;
  const safeUnits = Math.max(1, unitsBooked);
  const safeCleaningFeePaise = Math.max(0, Math.round(cleaningFee * 100));

  // 1. Compute nightly rates in INR for legacy backwards-compatibility
  const nightlyRatesINR: number[] = nightsArray.map((dateStr) => {
    return customNightlyRates[dateStr] ?? nightlyPrice;
  });

  const sumNightlyRatesINR = nightlyRatesINR.reduce((acc, r) => acc + r, 0);
  const basePriceINR = Math.round(sumNightlyRatesINR * safeUnits);
  const safeDiscountINR = Math.min(basePriceINR, Math.max(0, discount));
  const totalDiscountPaise = Math.round(safeDiscountINR * 100);

  // 2. Nightly GST Slab Resolution & Line-by-Line Integer Paise Ledger
  const nightlyBreakdown: NightlyPriceBreakdown[] = [];
  let totalRoomTariffPaise = 0;
  let totalRoomGstPaise = 0;

  for (let i = 0; i < totalNights; i++) {
    const dateStr = nightsArray[i];
    const rateINR = nightlyRatesINR[i];
    const perUnitNightlyPaise = Math.round(rateINR * 100);
    const nightTotalPaise = perUnitNightlyPaise * safeUnits;

    // Tariff used to resolve slab threshold (per room per night)
    let tariffForSlabResolution = perUnitNightlyPaise;

    // TODO(CA): Default false - declared room tariff per day alone determines the GST slab bracket.
    // If set to true by CA, cleaning fee is bundled into the daily room tariff.
    if (cleaningFeeInGstTariff && safeCleaningFeePaise > 0 && totalNights > 0) {
      const perNightPerUnitCleaning = Math.round(safeCleaningFeePaise / totalNights / safeUnits);
      tariffForSlabResolution += perNightPerUnitCleaning;
    }

    if (discountsAffectGstSlab && totalDiscountPaise > 0) {
      /* TODO(CA): Default false - verify whether discounts reduce the statutory accommodation slab bracket */
      const perNightPerUnitDiscount = Math.round(totalDiscountPaise / totalNights / safeUnits);
      tariffForSlabResolution = Math.max(0, tariffForSlabResolution - perNightPerUnitDiscount);
    }

    const slab = resolveSlabForTariff(tariffForSlabResolution, slabs);
    const rateBps = slab.rate_bps;

    let nightTariffPaise: number;
    let nightGstPaise: number;

    if (pricesIncludeGst) {
      // Inclusive pricing: The sticker rate includes GST
      // taxableBase = Math.round((sticker * 10000) / (10000 + rateBps))
      nightTariffPaise = Math.round((nightTotalPaise * 10000) / (10000 + rateBps));
      // Preserves exact equality: nightTariffPaise + nightGstPaise === nightTotalPaise
      nightGstPaise = nightTotalPaise - nightTariffPaise;
    } else {
      // Exclusive pricing: GST added on top of tariff
      nightTariffPaise = nightTotalPaise;
      // Round-half-up to nearest paisa
      nightGstPaise = Math.round((nightTariffPaise * rateBps) / 10000);
    }

    totalRoomTariffPaise += nightTariffPaise;
    totalRoomGstPaise += nightGstPaise;

    nightlyBreakdown.push({
      date: dateStr,
      room_tariff_paise: nightTariffPaise,
      slab_id: slab.id,
      slab_name: slab.slab_name,
      rate_bps: rateBps,
      gst_paise: nightGstPaise,
      itc_allowed: slab.itc_allowed,
    });
  }

  // 3. Platform Fee & Taxes on Platform Fee
  const guestFeeRateBps = Math.round(COMMISSION_CONFIG.GUEST_FEE_RATE * 10000); // 500 bps = 5%
  const hostFeeRateBps = Math.round(COMMISSION_CONFIG.HOST_FEE_RATE * 10000); // 400 bps = 4%

  const guestFeePaise = Math.round((totalRoomTariffPaise * guestFeeRateBps) / 10000);
  const guestFeeGstPaise = Math.round((guestFeePaise * platformFeeGstRateBps) / 10000);

  const hostFeePaise = Math.round((totalRoomTariffPaise * hostFeeRateBps) / 10000);
  const hostFeeGstPaise = Math.round((hostFeePaise * platformFeeGstRateBps) / 10000);

  // 4. Regulatory Withholdings (TODO(CA))
  // Requirement 2: TDS 194-O and GST TCS have NO default numbers.
  // Leave unset ("not configured, ask CA") and do NOT compute anything from them
  // until a super admin enters and confirms values with a CA reference.
  const isWithholdingActive = Boolean(taxSettingsConfirmedByCa);

  const effectiveTdsRateBps =
    isWithholdingActive && typeof tds194oRateBps === "number" && tds194oRateBps > 0
      ? tds194oRateBps
      : null;
  const effectiveTcsRateBps =
    isWithholdingActive && typeof gstTcsRateBps === "number" && gstTcsRateBps > 0
      ? gstTcsRateBps
      : null;

  const tds194oPaise = effectiveTdsRateBps
    ? Math.round((totalRoomTariffPaise * effectiveTdsRateBps) / 10000)
    : 0;
  const gstTcsPaise = effectiveTcsRateBps
    ? Math.round((totalRoomTariffPaise * effectiveTcsRateBps) / 10000)
    : 0;

  // 5. Total Payable Calculation (in Paise and INR)
  let totalPayablePaise: number;
  if (pricesIncludeGst) {
    // When prices include GST, base room charge is already sum of nightly tariffs + GST
    totalPayablePaise =
      totalRoomTariffPaise +
      totalRoomGstPaise -
      totalDiscountPaise +
      safeCleaningFeePaise +
      guestFeePaise +
      guestFeeGstPaise;
  } else {
    // When prices exclude GST, room GST is added on top
    totalPayablePaise =
      totalRoomTariffPaise +
      totalRoomGstPaise -
      totalDiscountPaise +
      safeCleaningFeePaise +
      guestFeePaise +
      guestFeeGstPaise;
  }

  const totalPaidINR = Math.round(totalPayablePaise / 100);

  // 6. Net Host Payout
  const netHostPayoutPaise =
    totalRoomTariffPaise -
    totalDiscountPaise +
    safeCleaningFeePaise -
    hostFeePaise -
    hostFeeGstPaise -
    tds194oPaise -
    gstTcsPaise;
  const netHostPayoutINR = Math.round(netHostPayoutPaise / 100);

  // 7. Place of Supply & GST Collector Resolution
  const gstCollector = resolveGstCollector(hostProfile);
  const totalGstPaise = totalRoomGstPaise + guestFeeGstPaise;
  const placeOfSupply = calculatePlaceOfSupply({
    propertyState,
    totalGstPaise,
  });

  // 8. Immutable Price Breakdown Snapshot (Version 3.0)
  const priceBreakdown: PriceBreakdownSnapshot = {
    pricing_version: "3.0",
    calculated_at: new Date().toISOString(),
    prices_include_gst: pricesIncludeGst,
    cleaning_fee_in_gst_tariff: cleaningFeeInGstTariff,
    discounts_affect_gst_slab: discountsAffectGstSlab,
    gst_collector: gstCollector,
    currency: "INR",
    units_booked: safeUnits,
    nights: totalNights,
    nightly_breakdown: nightlyBreakdown,
    room_tariff_paise: totalRoomTariffPaise,
    room_gst_paise: totalRoomGstPaise,
    cleaning_fee_paise: safeCleaningFeePaise,
    guest_fee_paise: guestFeePaise,
    guest_fee_gst_paise: guestFeeGstPaise,
    discount_paise: totalDiscountPaise,
    total_payable_paise: totalPayablePaise,
    total_payable_inr: totalPaidINR,
    host_payout: {
      host_fee_paise: hostFeePaise,
      host_fee_gst_paise: hostFeeGstPaise,
      tds_194o_paise: tds194oPaise,
      gst_tcs_paise: gstTcsPaise,
      tds_194o_rate_bps: effectiveTdsRateBps,
      gst_tcs_rate_bps: effectiveTcsRateBps,
      net_payout_paise: netHostPayoutPaise,
    },
    place_of_supply: placeOfSupply,
  };

  // 9. Competitor Benchmarking (Airbnb comparison)
  const airbnbGuestFeeINR = Math.round(basePriceINR * COMMISSION_CONFIG.AIRBNB_BENCHMARK_GUEST_RATE);
  const guestSavingsINR = Math.max(0, airbnbGuestFeeINR - Math.round(guestFeePaise / 100));

  return {
    pricing_version: "3.0",
    calculated_at: priceBreakdown.calculated_at,
    currency: "INR",
    nights: totalNights,
    units_booked: safeUnits,
    nightly_rates: nightlyRatesINR,
    base_price: Math.round(totalRoomTariffPaise / 100),
    cleaning_fee: Math.round(safeCleaningFeePaise / 100),
    discount: safeDiscountINR,
    guest_fee_rate: COMMISSION_CONFIG.GUEST_FEE_RATE,
    guest_fee: Math.round(guestFeePaise / 100),
    guest_fee_gst_rate: platformFeeGstRateBps / 10000,
    guest_fee_gst: Math.round(guestFeeGstPaise / 100),
    room_gst: Math.round(totalRoomGstPaise / 100),
    total_paid: totalPaidINR,
    host_fee_rate: COMMISSION_CONFIG.HOST_FEE_RATE,
    host_fee: Math.round(hostFeePaise / 100),
    host_fee_gst_rate: platformFeeGstRateBps / 10000,
    host_fee_gst: Math.round(hostFeeGstPaise / 100),
    net_host_payout: netHostPayoutINR,
    prices_include_gst: pricesIncludeGst,
    price_breakdown: priceBreakdown,
    competitor_comparison: {
      airbnb_guest_fee: airbnbGuestFeeINR,
      guest_savings: guestSavingsINR,
    },
  };
}
