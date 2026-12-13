import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { addDays, todayIso } from "@/lib/searchParams";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 120;

/**
 * GET /api/stays/:id/calendar?from=YYYY-MM-DD&days=62
 * Nights that cannot be booked, for the guest calendar. Dates only: nothing about who booked.
 * Same rules as checkAvailability: confirmed and maintenance allocations, holds that have not
 * expired, and host blocks. A room-based stay's night is unavailable only when every active
 * room type is full. Checkout still re-checks everything under lock; this is for display.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const limit = await checkRateLimit({ key: `rate_stay_calendar_${extractClientIp(req)}`, limit: 60, windowSeconds: 60 });
    if (!limit.allowed) return NextResponse.json({ error: "Too many requests. Please wait a minute." }, { status: 429 });
    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: "Stay not found." }, { status: 404 });

    const { searchParams } = new URL(req.url);
    const today = todayIso();
    const fromParam = searchParams.get("from") || today;
    const from = ISO_DAY.test(fromParam) && fromParam >= today ? fromParam : today;
    const days = Math.min(MAX_DAYS, Math.max(1, parseInt(searchParams.get("days") || "62", 10) || 62));
    const to = addDays(from, days);

    const prop = await sql`
      SELECT id, inventory_model FROM properties
      WHERE id = ${id}::uuid AND (status ILIKE 'active' OR status ILIKE 'published');
    `;
    if (prop.length === 0) return NextResponse.json({ error: "Stay not found." }, { status: 404 });

    const rows =
      prop[0].inventory_model === "ROOM_BASED"
        ? await sql`
            SELECT to_char(d, 'YYYY-MM-DD') AS day
            FROM generate_series(${from}::date, ${to}::date - 1, interval '1 day') AS d
            WHERE NOT EXISTS (
              SELECT 1 FROM room_types rt
              WHERE rt.property_id = ${id}::uuid AND rt.active = true
                AND NOT EXISTS (
                  SELECT 1 FROM property_calendar_overrides o
                  WHERE o.property_id = ${id}::uuid AND o.date = d::date AND o.is_blocked = true
                    AND (o.room_type_id IS NULL OR o.room_type_id = rt.id)
                )
                AND COALESCE((
                  SELECT SUM(a.allocated_count) FROM inventory_allocations a
                  WHERE a.room_type_id = rt.id AND a.allocation_date = d::date AND (a.status IN ('CONFIRMED', 'MAINTENANCE_BLOCKED') OR (a.status = 'HELD' AND (a.hold_expires_at IS NULL OR a.hold_expires_at > now())))
                ), 0) < GREATEST(rt.total_inventory, 1)
            )
            ORDER BY d;
          `
        : await sql`
            SELECT to_char(d, 'YYYY-MM-DD') AS day
            FROM generate_series(${from}::date, ${to}::date - 1, interval '1 day') AS d
            WHERE EXISTS (
                SELECT 1 FROM inventory_allocations a
                WHERE a.property_id = ${id}::uuid AND a.allocation_date = d::date AND a.allocated_count > 0 AND (a.status IN ('CONFIRMED', 'MAINTENANCE_BLOCKED') OR (a.status = 'HELD' AND (a.hold_expires_at IS NULL OR a.hold_expires_at > now())))
              )
              OR EXISTS (
                SELECT 1 FROM property_calendar_overrides o
                WHERE o.property_id = ${id}::uuid AND o.date = d::date AND o.is_blocked = true
              )
            ORDER BY d;
          `;

    return NextResponse.json(
      { from, to, unavailable: rows.map((r: any) => r.day) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load the calendar.", err);
  }
}
