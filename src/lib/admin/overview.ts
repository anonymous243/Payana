import { sql } from "@/lib/db";

/** Real numbers for the admin home page. Every figure is a database count or sum; nothing estimated. */

const PAID_STATUSES = ["Confirmed", "Checked-in", "Completed"];
const PENDING_LISTING = ["pending_review", "under review", "pending"];

export async function getAdminOverview() {
  if (!sql) throw new Error("Database unavailable.");

  const [counts] = await sql`
    SELECT
      (SELECT count(*)::int FROM properties WHERE lower(status) = ANY(${PENDING_LISTING})) AS pending_listings,
      (SELECT count(*)::int FROM properties WHERE lower(status) IN ('active', 'published')) AS live_listings,
      (SELECT count(*)::int FROM host_profiles WHERE kyc_status = 'PENDING_REVIEW') AS kyc_pending,
      (SELECT count(*)::int FROM bookings
         WHERE COALESCE(payment_review_required, false) OR COALESCE(refund_required, false) OR status = 'NEEDS_REVIEW') AS payment_problems,
      (SELECT count(*)::int FROM bookings WHERE cancellation_status = 'CANCELLATION_REVIEW') AS cancellation_reviews,
      (SELECT count(*)::int FROM bookings WHERE status = 'Escrow Frozen / Dispute Raised') AS frozen_payouts,
      (SELECT count(*)::int FROM bookings WHERE status = ANY(${PAID_STATUSES}) AND check_in >= CURRENT_DATE) AS upcoming_stays,
      (SELECT count(*)::int FROM bookings
         WHERE status = ANY(${PAID_STATUSES}) AND created_at > now() - interval '30 days') AS paid_bookings_30d,
      (SELECT COALESCE(sum(COALESCE(total_paid, total_amount)), 0)::numeric FROM bookings
         WHERE status = ANY(${PAID_STATUSES}) AND created_at > now() - interval '30 days') AS paid_value_30d,
      (SELECT COALESCE(sum(COALESCE(amount_paise, round(amount_inr * 100))), 0)::bigint FROM payouts
         WHERE status IN ('SCHEDULED', 'ON_HOLD')) AS payouts_owed_paise
  `;

  const recent = await sql`
    SELECT b.booking_ref, b.guest_name, b.status, b.check_in, b.check_out,
           COALESCE(b.total_paid, b.total_amount) AS amount, p.title AS property_title, p.city
    FROM bookings b LEFT JOIN properties p ON p.id = b.property_id
    ORDER BY b.created_at DESC NULLS LAST
    LIMIT 10;
  `;

  const day = (v: any) => (v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : null);

  return {
    attention: {
      pendingListings: counts.pending_listings,
      kycPending: counts.kyc_pending,
      paymentProblems: counts.payment_problems,
      cancellationReviews: counts.cancellation_reviews,
      frozenPayouts: counts.frozen_payouts,
    },
    stats: {
      liveListings: counts.live_listings,
      upcomingStays: counts.upcoming_stays,
      paidBookings30d: counts.paid_bookings_30d,
      paidValue30dPaise: Math.round(Number(counts.paid_value_30d) * 100),
      payoutsOwedPaise: Number(counts.payouts_owed_paise),
    },
    recent: recent.map((r: any) => ({
      bookingRef: r.booking_ref,
      guestName: r.guest_name || null,
      status: r.status || null,
      checkIn: day(r.check_in),
      checkOut: day(r.check_out),
      amountPaise: Math.round(Number(r.amount || 0) * 100),
      propertyTitle: r.property_title || null,
      city: r.city || null,
    })),
  };
}
