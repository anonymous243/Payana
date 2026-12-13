import type { BookingPricingBreakdown } from "../types/index.ts";

/**
 * Payana Commercial & Financial Configuration
 * Formulated: 4% Host Fee, 5% Guest Fee, 18% GST on platform services
 */
export const COMMISSION_CONFIG = {
  HOST_FEE_RATE: 0.04, // 4% charged to property host
  GUEST_FEE_RATE: 0.05, // 5% charged to guest at checkout
  GST_RATE: 0.18, // 18% GST on platform intermediary fees
  PAYMENT_GATEWAY_ESTIMATE_RATE: 0.015, // ~1.5% blended average across UPI and Cards
  AIRBNB_BENCHMARK_GUEST_RATE: 0.15, // 15% average guest service fee on Airbnb India
  DEFAULT_CLEANING_FEE: 0,
} as const;

export interface CalculatePricingParams {
  pricePerNight: number;
  nights: number;
  guests?: number;
  discount?: number;
  cleaningFee?: number;
}

/**
 * Calculates complete booking financial ledger including guest checkout,
 * host net payout, tax liabilities, and net platform profit.
 */
export function calculateBookingPricing({
  pricePerNight,
  nights,
  discount = 0,
  cleaningFee = COMMISSION_CONFIG.DEFAULT_CLEANING_FEE,
}: CalculatePricingParams): BookingPricingBreakdown {
  const safeNights = Math.max(1, nights);
  const stayBasePrice = Math.round(pricePerNight * safeNights);
  const safeDiscount = Math.min(stayBasePrice, Math.max(0, discount));

  // 1. Guest Side Calculations
  // Guest Service fee is 5% of base stay
  const guestFee = Math.round(stayBasePrice * COMMISSION_CONFIG.GUEST_FEE_RATE);
  // 18% GST on the 5% guest platform fee
  const guestFeeGst = Math.round(guestFee * COMMISSION_CONFIG.GST_RATE);
  // Total Guest Amount Paid
  const totalGuestAmount = stayBasePrice - safeDiscount + cleaningFee + guestFee + guestFeeGst;

  // 2. Host Side Calculations
  // Host Platform fee is 4% of base stay
  const hostFee = Math.round(stayBasePrice * COMMISSION_CONFIG.HOST_FEE_RATE);
  // 18% GST on the 4% host fee
  const hostFeeGst = Math.round(hostFee * COMMISSION_CONFIG.GST_RATE);
  // Net payout transferred directly to Host's account
  const netHostPayout = stayBasePrice - hostFee - hostFeeGst;

  // 3. Platform Ledger & Profitability
  // Total gross revenue earned by Payana (5% + 4% = 9%)
  const platformGrossRevenue = guestFee + hostFee;
  // Total GST remitted to Government of India
  const totalGstRemitted = guestFeeGst + hostFeeGst;
  // Estimated Payment Gateway processing cost (~1.5% on total transaction)
  const estimatedGatewayFee = Math.round(totalGuestAmount * COMMISSION_CONFIG.PAYMENT_GATEWAY_ESTIMATE_RATE);
  // Net Cash Margin into Payana Treasury
  const platformNetProfit = platformGrossRevenue - estimatedGatewayFee;

  // 4. Competitor Savings Benchmark
  const airbnbGuestFee = Math.round(stayBasePrice * COMMISSION_CONFIG.AIRBNB_BENCHMARK_GUEST_RATE);
  const guestSavings = Math.max(0, airbnbGuestFee - guestFee);

  return {
    pricePerNight,
    nights: safeNights,
    stayBasePrice,
    discount: safeDiscount,
    cleaningFee,
    // Guest
    guestFeePercent: COMMISSION_CONFIG.GUEST_FEE_RATE,
    guestFee,
    guestFeeGstPercent: COMMISSION_CONFIG.GST_RATE,
    guestFeeGst,
    totalGuestAmount,
    // Host
    hostFeePercent: COMMISSION_CONFIG.HOST_FEE_RATE,
    hostFee,
    hostFeeGstPercent: COMMISSION_CONFIG.GST_RATE,
    hostFeeGst,
    netHostPayout,
    // Platform
    platformGrossRevenue,
    totalGstRemitted,
    estimatedGatewayFee,
    platformNetProfit,
    // Competitive
    competitorComparison: {
      airbnbGuestFee,
      guestSavings,
    },
  };
}

/**
 * Host Payout Calculator Helper
 * Useful for host onboarding and earnings simulator
 */
export function calculateHostEarnings(monthlyBookingVolume: number) {
  const hostFee = Math.round(monthlyBookingVolume * COMMISSION_CONFIG.HOST_FEE_RATE);
  const hostGst = Math.round(hostFee * COMMISSION_CONFIG.GST_RATE);
  const netHostEarnings = monthlyBookingVolume - hostFee - hostGst;
  
  // What competitors take (18% to 22% on standard OTA platforms)
  const competitorFee = Math.round(monthlyBookingVolume * 0.18);
  const competitorNetEarnings = monthlyBookingVolume - competitorFee;
  const extraEarningsWithPayana = netHostEarnings - competitorNetEarnings;

  return {
    monthlyBookingVolume,
    hostFeePercent: 4,
    hostFee,
    hostGst,
    netHostEarnings,
    competitorFee,
    extraEarningsWithPayana,
    hostRetentionRate: Number(((netHostEarnings / monthlyBookingVolume) * 100).toFixed(1)),
  };
}

/**
 * Calculates all-in nightly price including cleaning fee, platform guest fee, and GST.
 * Eliminates surprise price jumps and hidden fees.
 */
export function calculateAllInNightlyPrice(pricePerNight: number, nights = 1): number {
  const breakdown = calculateBookingPricing({ pricePerNight, nights });
  return Math.round(breakdown.totalGuestAmount / Math.max(1, nights));
}
