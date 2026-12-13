import { withTransaction } from "@/lib/db";

/**
 * Check-in confirmation (CLAUDE.md §7: escrow released ~24h after check-in).
 *
 * - The host who owns the property (or an admin) marks a Confirmed booking 'Checked-in' on or
 *   after the check-in date and before the check-out date (calendar dates in Asia/Kolkata).
 * - The host payout becomes eligible PAYOUT_DELAY_HOURS after checked_in_at. If nobody confirms
 *   arrival, the payout waits until the booking is Completed (after check-out), as before.
 * - A guest dispute moves the booking out of 'Checked-in', which blocks the payout.
 * - A no-show report never cancels anything: it sends the booking to the CANCELLATION_REVIEW
 *   queue for an admin to settle (refund record first, then inventory).
 */
export const PAYOUT_DELAY_HOURS = 24;
export const CHECKED_IN_STATUS = "Checked-in";

export type CheckInActor = { id: string; isAdmin: boolean };

export type CheckInResult =
  | { ok: true; bookingRef: string; checkedInAt: string; payoutEligibleAt: string }
  | { ok: false; status: number; error: string };

export type NoShowResult =
  | { ok: true; bookingRef: string; reportedAt: string }
  | { ok: false; status: number; error: string };

async function lockBooking(client: any, idOrRef: string) {
  const res = await client.query(
    `SELECT b.id, b.booking_ref, b.status, b.property_id, b.cancellation_status,
            COALESCE(b.payment_review_required, false) AS payment_review_required,
            b.checked_in_at, b.no_show_reported_at,
            p.owner_id, p.host_id,
            b.check_in <= (now() AT TIME ZONE 'Asia/Kolkata')::date AS stay_started,
            b.check_out > (now() AT TIME ZONE 'Asia/Kolkata')::date AS stay_not_ended
     FROM bookings b
     JOIN properties p ON p.id = b.property_id
     WHERE b.id::text = $1 OR b.booking_ref = $1
     LIMIT 1
     FOR UPDATE OF b;`,
    [idOrRef]
  );
  return res.rows[0] || null;
}

function ownsProperty(row: any, actor: CheckInActor): boolean {
  return String(row.owner_id) === String(actor.id) || String(row.host_id) === String(actor.id);
}

/** Common blockers for check-in and no-show; null if the booking may be acted on. */
function blocker(row: any, actor: CheckInActor): { status: number; error: string } | null {
  if (!row || (!actor.isAdmin && !ownsProperty(row, actor))) {
    // Same answer for "missing" and "not yours", so booking refs cannot be probed.
    return { status: 404, error: "Booking not found." };
  }
  const cs = String(row.cancellation_status || "").toUpperCase();
  if (cs === "CANCELLATION_REVIEW" || cs === "CANCELLED") {
    return { status: 409, error: "This booking is cancelled or under cancellation review." };
  }
  if (row.payment_review_required) {
    return { status: 409, error: "This booking's payment is under review. Contact Payana support." };
  }
  return null;
}

export async function markGuestCheckedIn(idOrRef: string, actor: CheckInActor): Promise<CheckInResult> {
  return withTransaction(async (client) => {
    const row = await lockBooking(client, idOrRef);
    const blocked = blocker(row, actor);
    if (blocked) return { ok: false, ...blocked };

    if (row.status === CHECKED_IN_STATUS) {
      return { ok: false, status: 409, error: "The guest is already checked in." };
    }
    if (row.status !== "Confirmed") {
      return { ok: false, status: 409, error: `Only a Confirmed booking can be checked in (this one is ${row.status}).` };
    }
    if (row.no_show_reported_at) {
      return { ok: false, status: 409, error: "A no-show was reported for this booking. Contact Payana support." };
    }
    if (!row.stay_started) {
      return { ok: false, status: 409, error: "Check-in opens on the check-in date." };
    }
    if (!row.stay_not_ended) {
      return { ok: false, status: 409, error: "The stay has ended; check-in can no longer be recorded." };
    }

    const upd = await client.query(
      `UPDATE bookings
       SET status = $2, checked_in_at = now(), checked_in_by = $3, check_in_source = $4, updated_at = now()
       WHERE id = $1 AND status = 'Confirmed'
       RETURNING checked_in_at, checked_in_at + make_interval(hours => $5) AS payout_eligible_at;`,
      [row.id, CHECKED_IN_STATUS, actor.id, actor.isAdmin ? "ADMIN" : "HOST", PAYOUT_DELAY_HOURS]
    );
    const u = upd.rows[0];

    await client.query(
      `INSERT INTO booking_events (booking_id, property_id, event_type, old_status, new_status, reason, metadata)
       VALUES ($1, $2, 'GUEST_CHECKED_IN', $3, $4, $5, $6);`,
      [
        row.id,
        row.property_id,
        row.status,
        CHECKED_IN_STATUS,
        `Guest arrival confirmed by ${actor.isAdmin ? "admin" : "host"}. Host payout eligible after ${PAYOUT_DELAY_HOURS}h unless disputed.`,
        JSON.stringify({ actor_id: actor.id, source: actor.isAdmin ? "ADMIN" : "HOST", payout_eligible_at: u.payout_eligible_at }),
      ]
    );

    return {
      ok: true,
      bookingRef: String(row.booking_ref),
      checkedInAt: new Date(u.checked_in_at).toISOString(),
      payoutEligibleAt: new Date(u.payout_eligible_at).toISOString(),
    };
  });
}

export async function reportNoShow(idOrRef: string, actor: CheckInActor, note?: string): Promise<NoShowResult> {
  return withTransaction(async (client) => {
    const row = await lockBooking(client, idOrRef);
    const blocked = blocker(row, actor);
    if (blocked) return { ok: false, ...blocked };

    if (row.status !== "Confirmed") {
      return { ok: false, status: 409, error: `A no-show can only be reported for a Confirmed booking (this one is ${row.status}).` };
    }
    if (!row.stay_started) {
      return { ok: false, status: 409, error: "A no-show can be reported from the check-in date." };
    }

    const reason = String(note || "").trim().slice(0, 300);
    const upd = await client.query(
      `UPDATE bookings
       SET cancellation_status = 'CANCELLATION_REVIEW',
           cancellation_reason = 'NO_SHOW_REPORTED',
           no_show_reported_at = now(),
           no_show_reported_by = $2,
           updated_at = now()
       WHERE id = $1 AND status = 'Confirmed'
       RETURNING no_show_reported_at;`,
      [row.id, actor.id]
    );

    await client.query(
      `INSERT INTO booking_events (booking_id, property_id, event_type, old_status, new_status, reason, metadata)
       VALUES ($1, $2, 'NO_SHOW_REPORTED', $3, $3, $4, $5);`,
      [
        row.id,
        row.property_id,
        row.status,
        "No-show reported. Sent to the cancellation review queue for an admin to settle.",
        JSON.stringify({ actor_id: actor.id, source: actor.isAdmin ? "ADMIN" : "HOST", note: reason || null }),
      ]
    );

    return {
      ok: true,
      bookingRef: String(row.booking_ref),
      reportedAt: new Date(upd.rows[0].no_show_reported_at).toISOString(),
    };
  });
}
