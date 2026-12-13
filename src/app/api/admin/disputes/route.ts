import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** GET /api/admin/disputes (bookings:read): bookings where a guest opened a dispute, or the payout is frozen. */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "bookings:read");
    if (auth.errorResponse) return auth.errorResponse;
    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const rows = await sql`
      SELECT b.booking_ref, b.guest_name, b.status, b.check_in, b.check_out,
             COALESCE(b.total_paid, b.total_amount) AS paid, b.dispute_reason, b.dispute_ticket, b.dispute_opened_at,
             p.title AS property_title, p.city
      FROM bookings b LEFT JOIN properties p ON p.id = b.property_id
      WHERE b.dispute_opened_at IS NOT NULL OR b.status = 'Escrow Frozen / Dispute Raised'
      ORDER BY COALESCE(b.dispute_opened_at, b.updated_at) DESC NULLS LAST
      LIMIT 200;
    `;
    const day = (v: any) => (v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : null);
    return NextResponse.json(
      {
        disputes: rows.map((r: any) => ({
          bookingRef: r.booking_ref,
          guestName: r.guest_name || null,
          status: r.status || null,
          checkIn: day(r.check_in),
          checkOut: day(r.check_out),
          paidPaise: Math.round(Number(r.paid || 0) * 100),
          reason: r.dispute_reason || null,
          ticket: r.dispute_ticket || null,
          openedAt: r.dispute_opened_at ? new Date(r.dispute_opened_at).toISOString() : null,
          propertyTitle: r.property_title || null,
          city: r.city || null,
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load disputes.", err);
  }
}
