import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { checkAvailability } from "@/lib/inventory/availability";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { parseSearchDates } from "@/lib/searchParams";

export const dynamic = "force-dynamic";

const BATCH = 8;

/**
 * GET /api/stays/available?checkIn=YYYY-MM-DD&checkOut=YYYY-MM-DD
 * Ids of public stays that can be booked for those dates. Uses the same checkAvailability
 * as checkout (bookings, live holds, host blocks), so search and checkout agree.
 * A room-based stay counts as available if any of its active room types is free.
 * Public data only; nothing about who booked.
 */
export async function GET(req: Request) {
  try {
    const ip = extractClientIp(req);
    const limit = await checkRateLimit({ key: `rate_search_avail_${ip}`, limit: 30, windowSeconds: 60 });
    if (!limit.allowed) {
      return NextResponse.json({ error: "Too many searches. Please wait a minute." }, { status: 429 });
    }
    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const { searchParams } = new URL(req.url);
    const dates = parseSearchDates(searchParams.get("checkIn"), searchParams.get("checkOut"));
    if (!dates) {
      return NextResponse.json({ error: "Choose valid check-in and check-out dates (up to 30 nights)." }, { status: 400 });
    }

    const props = await sql`
      SELECT p.id::text AS id, p.inventory_model,
        COALESCE((SELECT array_agg(rt.id::text) FROM room_types rt WHERE rt.property_id = p.id AND rt.active = true), '{}') AS room_type_ids
      FROM properties p
      WHERE p.status ILIKE 'active' OR p.status ILIKE 'published';
    `;

    const isFree = async (p: any): Promise<boolean> => {
      try {
        if (p.inventory_model === "ROOM_BASED") {
          for (const roomTypeId of p.room_type_ids || []) {
            const r = await checkAvailability({ propertyId: p.id, roomTypeId, ...dates });
            if (r.available) return true;
          }
          return false;
        }
        return (await checkAvailability({ propertyId: p.id, ...dates })).available;
      } catch {
        return false;
      }
    };

    const available: string[] = [];
    for (let i = 0; i < props.length; i += BATCH) {
      const chunk = props.slice(i, i + BATCH);
      const results = await Promise.all(chunk.map(isFree));
      chunk.forEach((p: any, j: number) => results[j] && available.push(p.id));
    }

    return NextResponse.json(
      { checkIn: dates.checkIn, checkOut: dates.checkOut, ids: available },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to check availability.", err);
  }
}
