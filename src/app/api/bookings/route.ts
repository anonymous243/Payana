import { NextResponse } from "next/server";
import { bookingsPausedResponse } from "@/lib/settings/maintenance";
import crypto from "crypto";
import { sql } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/auth";
import { requireAuth, hasPermission, verifyCsrfOrigin } from "@/lib/apiAuth";
import { logAuditEvent, extractClientIp } from "@/lib/auditLog";
import { checkRateLimit } from "@/lib/rateLimit";
import { createErrorResponse } from "@/lib/errors";
import { cancelBooking, BookingValidationError } from "@/lib/bookings/service";

import { maskDataForRole } from "@/lib/masking";

export async function GET(req: Request) {
  try {
    if (!sql) {
      return NextResponse.json(
        { error: "Database service unavailable." },
        { status: 503 }
      );
    }

    // 1. Mandatory Session Authentication
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { error: "Authentication required to access reservation records." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const requestedId = searchParams.get("id") || searchParams.get("bookingRef");
    const requestedEmail = searchParams.get("email");
    const requestedPhone = searchParams.get("phone");
    // scope=trips: the signed-in person's own stays as a guest, whatever their role
    // (a host's default list is the bookings at their properties).
    const ownTrips = searchParams.get("scope") === "trips";

    // 2. Querying a specific booking by ID or Reference
    if (requestedId) {
      const rows = await sql`
        SELECT * FROM bookings 
        WHERE booking_ref = ${requestedId} OR id::text = ${requestedId}
        LIMIT 1;
      `;

      if (!rows || rows.length === 0) {
        return NextResponse.json({ error: "Booking not found." }, { status: 404 });
      }

      const booking = rows[0];

      // Enforce role-based access control (RBAC) on the specific booking
      const isGuestOwner =
        (booking.guest_id && String(booking.guest_id) === String(user.id)) ||
        (user.email && booking.guest_email?.toLowerCase() === user.email.toLowerCase()) ||
        (user.phone && booking.guest_phone === user.phone);

      let isHostOwner = false;
      if (user.role === "host" && booking.property_id) {
        try {
          const propRows = await sql`
            SELECT id FROM properties 
            WHERE id = ${booking.property_id} AND (owner_id = ${user.id} OR host_id = ${user.id})
            LIMIT 1;
          `;
          isHostOwner = propRows.length > 0;
        } catch {}
      }

      const isAdmin = hasPermission(user.role, "bookings:read");

      if (!isGuestOwner && !isHostOwner && !isAdmin) {
        return NextResponse.json(
          { error: "Forbidden: You are not authorized to view this reservation." },
          { status: 403 }
        );
      }

      return NextResponse.json({ booking: maskDataForRole(booking, user.role) });
    }

    // 3. Collection Queries — NEVER return all bookings without identity boundaries
    let rows: any[] = [];

    if (user.role === "guest" || (ownTrips && user.role === "host")) {
      // Prevent guests from probing other guests' emails or phones
      if (requestedEmail && user.email && requestedEmail.toLowerCase() !== user.email.toLowerCase()) {
        return NextResponse.json(
          { error: "Forbidden: You cannot inspect bookings belonging to another email address." },
          { status: 403 }
        );
      }
      if (requestedPhone && user.phone && requestedPhone !== user.phone) {
        return NextResponse.json(
          { error: "Forbidden: You cannot inspect bookings belonging to another phone number." },
          { status: 403 }
        );
      }

      // Strictly return reservations belonging to this authenticated guest
      // Includes public stay details for the trips page. Never the host's phone or email.
      rows = await sql`
        SELECT b.*,
               p.title AS property_title, p.category AS property_category,
               p.city AS property_city, p.state AS property_state,
               p.photos[1] AS property_cover_image,
               p.check_in_time AS property_check_in_time, p.check_out_time AS property_check_out_time,
               hu.full_name AS host_name,
               (SELECT r.rating FROM reviews r WHERE r.booking_id = b.id LIMIT 1) AS my_review_rating
        FROM bookings b
        LEFT JOIN properties p ON p.id = b.property_id
        LEFT JOIN users hu ON hu.id = COALESCE(p.host_id, p.owner_id)
        WHERE b.guest_id::text = ${String(user.id)}
           OR (b.guest_email IS NOT NULL AND b.guest_email = ${user.email})
           OR (b.guest_phone IS NOT NULL AND b.guest_phone = ${user.phone})
        ORDER BY b.created_at DESC;
      `;
    } else if (user.role === "host") {
      // Hosts may only read reservations for properties they own/manage (join properties on owner_id/host_id)
      rows = await sql`
        SELECT b.* 
        FROM bookings b
        JOIN properties p ON b.property_id = p.id
        WHERE p.owner_id = ${user.id} OR p.host_id = ${user.id}
        ORDER BY b.created_at DESC;
      `;
    } else if (hasPermission(user.role, "bookings:read")) {
      if (requestedEmail) {
        rows = await sql`SELECT * FROM bookings WHERE guest_email = ${requestedEmail} ORDER BY created_at DESC;`;
      } else if (requestedPhone) {
        rows = await sql`SELECT * FROM bookings WHERE guest_phone = ${requestedPhone} ORDER BY created_at DESC;`;
      } else {
        rows = await sql`SELECT * FROM bookings ORDER BY created_at DESC LIMIT 50;`;
      }
    } else {
      return NextResponse.json(
        { error: "Forbidden: Insufficient permissions to view bookings." },
        { status: 403 }
      );
    }

    // Mask sensitive PII for roles without operational necessity (e.g. READ_ONLY, SUPPORT)
    const sanitizedRows = maskDataForRole(rows, user.role);
    return NextResponse.json({ bookings: sanitizedRows });
  } catch (err: any) {
    console.error("GET /api/bookings error:", err);
    return NextResponse.json({ error: "Failed to retrieve reservations." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    // 1. Universal CSRF Defense
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    // 2. Mandatory Session Authentication
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { error: "Authentication required to create a booking." },
        { status: 401 }
      );
    }

    const clientIp = extractClientIp(req);
    const rateCheck = await checkRateLimit({
      key: `rate_booking_post_${user.id}_${clientIp}`,
      limit: 15,
      windowSeconds: 60,
    });

    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many reservation attempts. Please wait a minute." },
        { status: 429 }
      );
    }

    // Maintenance mode: answer with the guest-facing pause message first.
    const pausedResponse = await bookingsPausedResponse();
    if (pausedResponse) return pausedResponse;

    // This endpoint used to confirm bookings with no payment ("simulated payment").
    // A booking now exists only as a Pending Payment hold created by
    // POST /api/payments/create-order, and is confirmed only by a verified payment
    // (POST /api/payments/verify or the signed Razorpay webhook).
    return NextResponse.json(
      {
        error: "Bookings are created at checkout. Please book through the stay page.",
        code: "USE_CHECKOUT",
      },
      { status: 410, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to record reservation.", err);
  }
}

const DISPUTE_STATUS = "Escrow Frozen / Dispute Raised";
/** A guest may raise a dispute only on an active, paid stay. */
const DISPUTABLE_STATUSES = ["Confirmed", "Checked-in"];
const TICKET_PATTERN = /^ESC-[0-9]{5}$/;

/**
 * PATCH /api/bookings — guest self-service only. Allowed actions:
 *   - raise a dispute:      { bookingRef, status: "Escrow Frozen / Dispute Raised", disputeReason, ... }
 *   - withdraw own dispute: { bookingRef, status: "Confirmed" } (only a dispute this guest opened)
 *   - drop an unpaid hold:  { bookingRef, status: "Cancelled" } (Pending Payment, nothing paid)
 * Every other status change is refused: payment confirmation, check-in, completion and paid
 * cancellations each have their own verified flow. Hosts and staff use their dedicated routes.
 */
export async function PATCH(req: Request) {
  try {
    if (!sql) {
      return NextResponse.json({ error: "Database service unavailable." }, { status: 503 });
    }

    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json().catch(() => null);
    const bookingRef = typeof body?.bookingRef === "string" ? body.bookingRef.trim() : "";
    const status = typeof body?.status === "string" ? body.status : "";
    if (!bookingRef || !status) {
      return NextResponse.json({ error: "bookingRef and status are required." }, { status: 400 });
    }

    const existingRows = await sql`
      SELECT id, booking_ref, property_id, status, guest_id, guest_email, total_paid, payment_id,
             dispute_opened_at
      FROM bookings
      WHERE booking_ref = ${bookingRef} OR id::text = ${bookingRef}
      LIMIT 1;
    `;
    const booking = existingRows?.[0];

    // Ownership by account id or verified login email only (no phone or name matching).
    const isGuestOwner =
      !!booking &&
      ((booking.guest_id && String(booking.guest_id) === String(user.id)) ||
        (!!user.email && !!booking.guest_email && booking.guest_email.toLowerCase() === user.email.toLowerCase()));

    if (!booking || !isGuestOwner) {
      // Same answer for "missing" and "not yours" so booking refs cannot be probed.
      return NextResponse.json(
        { error: "Forbidden: You are not authorized to update this reservation." },
        { status: 403 }
      );
    }

    const actor = user.email || `User ${user.id}`;

    // 1. Drop an unpaid hold (re-checked under lock inside cancelBooking)
    if (status === "Cancelled") {
      try {
        const result = await cancelBooking(String(booking.id), String(user.id), "Cancelled by guest before payment", {
          unpaidOnly: true,
        });
        await logAuditEvent({
          category: "financial",
          eventType: "BOOKING_STATUS_CANCELLED",
          actor,
          referenceId: String(booking.booking_ref),
          description: `Unpaid reservation ${booking.booking_ref} cancelled by guest.`,
          req,
          metadata: { previousStatus: booking.status, newStatus: "Cancelled" },
        });
        return NextResponse.json({ success: true, booking: result.booking });
      } catch (err) {
        if (err instanceof BookingValidationError) {
          return NextResponse.json(
            {
              error: "Paid reservations must be cancelled through the cancellation flow.",
              action_required: "USE_CANCELLATION_API",
              cancel_url: `/api/bookings/${booking.id}/cancel`,
            },
            { status: 409 }
          );
        }
        throw err;
      }
    }

    // 2. Raise a dispute (freezes the host payout until an admin reviews it)
    if (status === DISPUTE_STATUS) {
      const reason = String(body?.disputeReason || "Unspecified Disruption").slice(0, 200);
      const notes = body?.disputeNotes ? String(body.disputeNotes).slice(0, 2000) : null;
      const ticket =
        typeof body?.disputeTicket === "string" && TICKET_PATTERN.test(body.disputeTicket)
          ? body.disputeTicket
          : `ESC-${crypto.randomInt(10000, 100000)}`;

      const updated = await sql`
        UPDATE bookings
        SET status = ${DISPUTE_STATUS},
            escrow_status = 'Escrow Frozen (Dispute)',
            dispute_reason = ${reason},
            dispute_ticket = ${ticket},
            dispute_notes = ${notes},
            dispute_opened_at = CURRENT_TIMESTAMP
        WHERE id = ${booking.id}
          AND status = ANY(${DISPUTABLE_STATUSES})
          AND COALESCE(cancellation_status, '') NOT IN ('CANCELLATION_REVIEW', 'CANCELLED')
        RETURNING id, status;
      `;
      if (updated.length === 0) {
        return NextResponse.json(
          { error: "A dispute can only be raised on an active, confirmed stay." },
          { status: 409 }
        );
      }
      await sql`
        INSERT INTO booking_events (booking_id, property_id, actor_id, event_type, old_status, new_status, metadata)
        VALUES (${booking.id}, ${booking.property_id}, ${user.id}, 'GUEST_DISPUTE_OPENED', ${booking.status},
                ${DISPUTE_STATUS}, ${JSON.stringify({ ticket, reason })});
      `;
      await logAuditEvent({
        category: "financial",
        eventType: "BOOKING_STATUS_ESCROW_FROZEN___DISPUTE_RAISED",
        actor,
        referenceId: String(booking.booking_ref),
        description: `Guest raised dispute ${ticket} on ${booking.booking_ref}.`,
        req,
        metadata: { previousStatus: booking.status, newStatus: DISPUTE_STATUS, disputeReason: reason },
      });
      return NextResponse.json({ success: true, status: DISPUTE_STATUS, ticket });
    }

    // 3. Withdraw a dispute this guest opened (an admin freeze cannot be lifted by the guest)
    if (status === "Confirmed") {
      const restored = await sql`
        WITH opened AS (
          SELECT e.old_status
          FROM booking_events e
          WHERE e.booking_id = ${booking.id}
            AND e.event_type = 'GUEST_DISPUTE_OPENED'
            AND e.actor_id = ${user.id}
            -- must be the event for the CURRENT freeze, not an earlier withdrawn dispute
            AND e.created_at >= (SELECT dispute_opened_at FROM bookings WHERE id = ${booking.id})
          ORDER BY e.created_at DESC
          LIMIT 1
        )
        UPDATE bookings b
        SET status = COALESCE((SELECT old_status FROM opened), 'Confirmed'),
            escrow_status = 'In 24h Escrow',
            dispute_reason = NULL,
            dispute_ticket = NULL,
            dispute_notes = NULL,
            dispute_opened_at = NULL
        WHERE b.id = ${booking.id}
          AND b.status = ${DISPUTE_STATUS}
          AND EXISTS (SELECT 1 FROM opened)
          AND NOT EXISTS (
            SELECT 1 FROM booking_events f
            WHERE f.booking_id = b.id
              AND f.event_type <> 'GUEST_DISPUTE_OPENED'
              AND f.new_status = ${DISPUTE_STATUS}
              AND f.created_at > b.dispute_opened_at
          )
        RETURNING b.status;
      `;
      if (restored.length === 0) {
        return NextResponse.json(
          { error: "Only a dispute you raised can be withdrawn. Contact support for other holds." },
          { status: 409 }
        );
      }
      await sql`
        INSERT INTO booking_events (booking_id, property_id, actor_id, event_type, old_status, new_status, metadata)
        VALUES (${booking.id}, ${booking.property_id}, ${user.id}, 'GUEST_DISPUTE_WITHDRAWN', ${DISPUTE_STATUS},
                ${restored[0].status}, '{}');
      `;
      await logAuditEvent({
        category: "financial",
        eventType: "BOOKING_STATUS_CONFIRMED",
        actor,
        referenceId: String(booking.booking_ref),
        description: `Guest withdrew their dispute on ${booking.booking_ref}.`,
        req,
        metadata: { previousStatus: DISPUTE_STATUS, newStatus: restored[0].status },
      });
      return NextResponse.json({ success: true, status: restored[0].status });
    }

    return NextResponse.json(
      { error: `Forbidden: this status change ('${status.slice(0, 40)}') is not allowed here.` },
      { status: 403 }
    );
  } catch (err) {
    return createErrorResponse(500, "Failed to update reservation.", err);
  }
}
