import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { getAdminBookingDetail } from "@/lib/bookings/adminDetail";
import { maskDataForRole, maskEmail, maskPhone } from "@/lib/masking";
import { logAuditEvent } from "@/lib/auditLog";
import { pool } from "@/lib/db";

/** GET /api/admin/bookings/:id — full booking detail for support (bookings:read; PII masked per role; read is audited). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission(req, "bookings:read");
  if (auth.errorResponse) return auth.errorResponse;
  if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

  const { id } = await context.params;
  try {
    const detail = await getAdminBookingDetail(id);
    if (!detail) return NextResponse.json({ error: "Booking not found." }, { status: 404 });

    const role = String(auth.user.role || "").toLowerCase();
    // Guest and host contact details: shown in full only to roles that handle bookings/money.
    const fullContact = ["super_admin", "finance", "ops_inspector", "support"].includes(role);
    if (!fullContact) {
      detail.guest.email = maskEmail(detail.guest.email);
      detail.guest.phone = detail.guest.phone ? maskPhone(detail.guest.phone) : null;
      if (detail.host) {
        detail.host.email = maskEmail(detail.host.email);
        detail.host.phone = detail.host.phone ? maskPhone(detail.host.phone) : null;
      }
    }

    await logAuditEvent({
      category: "dispute",
      eventType: "BOOKING_DETAIL_VIEWED",
      actor: String(auth.user.id),
      referenceId: detail.booking.bookingRef || detail.booking.id,
      description: `Viewed booking detail ${detail.booking.bookingRef || detail.booking.id}`,
      metadata: { role, contactShown: fullContact },
      req,
    });

    return NextResponse.json(maskDataForRole(detail, role), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load the booking." }, { status: 500 });
  }
}
