/**
 * calculateRefund (Piece C2a)
 * Strict, deterministic, integer-paise refund calculation with line items.
 * Enforces Asia/Kolkata timezone cutoffs and exact boundary matching.
 */

import {
  CalculateRefundParams,
  RefundCalculationResult,
  RefundLineItems,
} from "./types";

const ASIA_KOLKATA_OFFSET = "+05:30";

/**
 * Parses date ('YYYY-MM-DD') and time ('HH:MM') into an exact Asia/Kolkata timestamp.
 */
export function parseCheckInMoment(
  checkInDate: string,
  checkInTime: string = "14:00"
): { checkInMomentMs: number; checkInMomentIso: string } {
  const safeDate = (checkInDate || "").trim();
  const safeTime = (checkInTime || "14:00").trim();

  // Validate date format YYYY-MM-DD
  if (!/^\d{4}-\d{2}-\d{2}$/.test(safeDate)) {
    throw new Error(`Invalid check-in date format: '${checkInDate}'. Expected YYYY-MM-DD.`);
  }

  // Validate time format HH:MM
  if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(safeTime)) {
    throw new Error(`Invalid check-in time format: '${checkInTime}'. Expected HH:MM (24-hour).`);
  }

  const isoKolkataString = `${safeDate}T${safeTime}:00${ASIA_KOLKATA_OFFSET}`;
  const parsedDate = new Date(isoKolkataString);
  const checkInMomentMs = parsedDate.getTime();

  if (isNaN(checkInMomentMs)) {
    throw new Error(`Failed to parse check-in moment for '${isoKolkataString}'.`);
  }

  return {
    checkInMomentMs,
    checkInMomentIso: parsedDate.toISOString(),
  };
}

/**
 * Calculates refund line items in integer paise based on the cancellation policy snapshot
 * and the cancellation moment relative to check-in in Asia/Kolkata.
 */
export function calculateRefund(params: CalculateRefundParams): RefundCalculationResult {
  const {
    bookingPriceBreakdown,
    totalPaidINR,
    cancellationPolicySnapshot,
    checkInDate,
    checkInTime = cancellationPolicySnapshot?.check_in_time || "14:00",
    cancellationTimestamp = new Date(),
  } = params;

  const cancelDate =
    typeof cancellationTimestamp === "string"
      ? new Date(cancellationTimestamp)
      : cancellationTimestamp;
  const cancelMomentMs = cancelDate.getTime();
  const cancellationMomentIso = cancelDate.toISOString();

  // 1. Resolve Check-In Moment in Asia/Kolkata
  const { checkInMomentMs, checkInMomentIso } = parseCheckInMoment(checkInDate, checkInTime);

  // 2. Compute exact difference
  const diffMs = checkInMomentMs - cancelMomentMs;
  const hoursBeforeCheckIn = Number((diffMs / (3600 * 1000)).toFixed(4));

  // 3. Fallback: Legacy Booking without Policy Snapshot (routes to admin review)
  if (!cancellationPolicySnapshot || !Array.isArray(cancellationPolicySnapshot.tiers) || cancellationPolicySnapshot.tiers.length === 0) {
    const emptyLineItems: RefundLineItems = {
      room_tariff_paise: 0,
      room_gst_paise: 0,
      cleaning_fee_paise: 0,
      platform_fee_paise: 0,
      platform_fee_gst_paise: 0,
      total_refund_paise: 0,
      total_refund_inr: 0,
    };

    return {
      policy_id: undefined,
      policy_name: undefined,
      cutoff_hours: undefined,
      hours_before_checkin: hoursBeforeCheckIn,
      check_in_moment_iso: checkInMomentIso,
      cancellation_moment_iso: cancellationMomentIso,
      refund_room_rate_bps: 0,
      refund_cleaning_fee: false,
      refund_platform_fee: false,
      explanation: "No cancellation policy snapshot found on this reservation. Cancellation requires manual administrator review.",
      line_items: emptyLineItems,
      is_admin_review_required: true,
      review_reason: "Legacy booking without cancellation policy snapshot or missing policy. Routed to admin review.",
    };
  }

  // 4. Sort tiers descending by cutoff_hours (highest hours first, e.g. 120, 24, 0)
  const sortedTiers = [...cancellationPolicySnapshot.tiers].sort(
    (a, b) => b.cutoff_hours - a.cutoff_hours
  );

  // 5. Check if stay has already started (post-checkin cancellation)
  if (diffMs < 0) {
    const emptyLineItems: RefundLineItems = {
      room_tariff_paise: 0,
      room_gst_paise: 0,
      cleaning_fee_paise: 0,
      platform_fee_paise: 0,
      platform_fee_gst_paise: 0,
      total_refund_paise: 0,
      total_refund_inr: 0,
    };

    return {
      policy_id: cancellationPolicySnapshot.policy_id,
      policy_name: cancellationPolicySnapshot.name,
      cutoff_hours: 0,
      hours_before_checkin: hoursBeforeCheckIn,
      check_in_moment_iso: checkInMomentIso,
      cancellation_moment_iso: cancellationMomentIso,
      refund_room_rate_bps: 0,
      refund_cleaning_fee: false,
      refund_platform_fee: false,
      explanation: "Check-in time has already passed. The reservation is non-refundable.",
      line_items: emptyLineItems,
      is_admin_review_required: false,
    };
  }

  // 6. Identify Matching Tier
  // Boundary rule: At EXACTLY the cutoff (e.g. diffMs >= tier.cutoff_hours * 3600 * 1000), the tier applies.
  let matchedTier: (typeof sortedTiers)[0] | null = null;
  for (const tier of sortedTiers) {
    const tierThresholdMs = tier.cutoff_hours * 3600 * 1000;
    if (diffMs >= tierThresholdMs) {
      matchedTier = tier;
      break;
    }
  }

  // If somehow not matched, fall back to the last tier (cutoff_hours = 0)
  if (!matchedTier) {
    matchedTier = sortedTiers[sortedTiers.length - 1];
  }

  // 7. Extract Integer Paise Line Items from Price Breakdown Snapshot
  const pb = bookingPriceBreakdown || {};

  const roomTariffPaise = Math.round(Number(pb.room_tariff_paise) || 0);
  const discountPaise = Math.round(Number(pb.discount_paise) || 0);
  const netRoomTariffPaise = Math.max(0, roomTariffPaise - discountPaise);
  const roomGstPaise = Math.round(Number(pb.room_gst_paise) || 0);
  const cleaningFeePaise = Math.round(Number(pb.cleaning_fee_paise) || 0);
  const guestFeePaise = Math.round(Number(pb.guest_fee_paise) || 0);
  const guestFeeGstPaise = Math.round(Number(pb.guest_fee_gst_paise) || 0);

  // Total amount payable/paid cap
  const totalPayablePaise =
    Math.round(Number(pb.total_payable_paise) || 0) ||
    Math.round((totalPaidINR || 0) * 100);

  // 8. Compute Proportional Line Items in Integer Paise
  // (a) Room Refund: percentage of net room tariff paid
  const roomRefundPaise = Math.round((netRoomTariffPaise * matchedTier.refund_room_rate_bps) / 10000);

  // (b) Room GST Refund: strictly proportional to room refund percentage
  const roomGstRefundPaise = Math.round((roomGstPaise * matchedTier.refund_room_rate_bps) / 10000);

  // (c) Cleaning Fee Refund: refunded if tier permits (prior to check-in)
  const cleaningFeeRefundPaise = matchedTier.refund_cleaning_fee ? cleaningFeePaise : 0;

  // (d) Platform Fee Refund: refunded if tier permits
  const platformFeeRefundPaise = matchedTier.refund_platform_fee ? guestFeePaise : 0;

  // (e) Platform Fee GST Refund: refunded as its own distinct line
  const platformFeeGstRefundPaise = matchedTier.refund_platform_fee ? guestFeeGstPaise : 0;

  // 9. Total Refund Calculation and Safety Cap
  const rawTotalRefundPaise =
    roomRefundPaise +
    roomGstRefundPaise +
    cleaningFeeRefundPaise +
    platformFeeRefundPaise +
    platformFeeGstRefundPaise;

  // Invariant: Never refund more than total_paid / total_payable_paise
  const effectiveTotalRefundPaise = Math.max(
    0,
    Math.min(rawTotalRefundPaise, totalPayablePaise > 0 ? totalPayablePaise : rawTotalRefundPaise)
  );
  const totalRefundINR = Math.round(effectiveTotalRefundPaise / 100);

  const lineItems: RefundLineItems = {
    room_tariff_paise: roomRefundPaise,
    room_gst_paise: roomGstRefundPaise,
    cleaning_fee_paise: cleaningFeeRefundPaise,
    platform_fee_paise: platformFeeRefundPaise,
    platform_fee_gst_paise: platformFeeGstRefundPaise,
    total_refund_paise: effectiveTotalRefundPaise,
    total_refund_inr: totalRefundINR,
  };

  return {
    policy_id: cancellationPolicySnapshot.policy_id,
    policy_name: cancellationPolicySnapshot.name,
    cutoff_hours: matchedTier.cutoff_hours,
    hours_before_checkin: hoursBeforeCheckIn,
    check_in_moment_iso: checkInMomentIso,
    cancellation_moment_iso: cancellationMomentIso,
    refund_room_rate_bps: matchedTier.refund_room_rate_bps,
    refund_cleaning_fee: matchedTier.refund_cleaning_fee,
    refund_platform_fee: matchedTier.refund_platform_fee,
    explanation: matchedTier.guest_explanation,
    line_items: lineItems,
    is_admin_review_required: false,
  };
}
