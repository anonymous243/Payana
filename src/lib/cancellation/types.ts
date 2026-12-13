/**
 * Cancellation Policies & Tiers (Piece C2a)
 * Types for policy configuration, snapshotting, and refund calculation.
 */

export interface CancellationPolicyTier {
  id?: string;
  policy_id?: string;
  cutoff_hours: number;
  refund_room_rate_bps: number; // 0 to 10000 (100% = 10000 bps)
  refund_cleaning_fee: boolean;
  refund_platform_fee: boolean;
  guest_explanation: string;
  tier_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface CancellationPolicy {
  id: string;
  name: string; // 'FLEXIBLE' | 'MODERATE' | 'STRICT' | 'NON_REFUNDABLE'
  display_name: string;
  description: string;
  is_default: boolean;
  active: boolean;
  tiers: CancellationPolicyTier[];
  created_at?: string;
  updated_at?: string;
}

export interface CancellationPolicySnapshot {
  policy_id: string;
  name: string;
  display_name: string;
  description: string;
  check_in_time: string; // 'HH:MM', default '14:00'
  captured_at: string;
  tiers: Array<{
    id?: string;
    cutoff_hours: number;
    refund_room_rate_bps: number;
    refund_cleaning_fee: boolean;
    refund_platform_fee: boolean;
    guest_explanation: string;
    tier_order: number;
  }>;
}

export interface RefundLineItems {
  room_tariff_paise: number;
  room_gst_paise: number;
  cleaning_fee_paise: number;
  platform_fee_paise: number;
  platform_fee_gst_paise: number;
  total_refund_paise: number;
  total_refund_inr: number;
}

export interface CalculateRefundParams {
  bookingPriceBreakdown?: any; // From bookings.price_breakdown (Piece C1 snapshot)
  totalPaidINR?: number;
  cancellationPolicySnapshot?: CancellationPolicySnapshot | null;
  checkInDate: string; // 'YYYY-MM-DD'
  checkInTime?: string; // 'HH:MM' (defaults to '14:00' if omitted)
  cancellationTimestamp?: string | Date; // ISO string or Date object
}

export interface RefundCalculationResult {
  policy_id?: string;
  policy_name?: string;
  cutoff_hours?: number;
  hours_before_checkin: number;
  check_in_moment_iso: string;
  cancellation_moment_iso: string;
  refund_room_rate_bps: number;
  refund_cleaning_fee: boolean;
  refund_platform_fee: boolean;
  explanation: string;
  line_items: RefundLineItems;
  is_admin_review_required: boolean;
  review_reason?: string;
}
