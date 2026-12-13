import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

const MAX_SAVES = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "Cache-Control": "no-store" };

/** GET /api/wishlist: the signed-in user's saved stay ids, newest first. */
export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const rows = await sql`
      SELECT property_id::text AS id FROM wishlist_items
      WHERE user_id::text = ${String(auth.user.id)}
      ORDER BY created_at DESC
      LIMIT ${MAX_SAVES};
    `;
    return NextResponse.json({ ids: rows.map((r: any) => r.id) }, { headers: noStore });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load saved stays.", err);
  }
}

/**
 * POST /api/wishlist { propertyId, saved }: save or unsave one stay.
 * Also accepts { merge: [ids] } once after sign-in, to keep stays saved before signing in.
 * Only active (public) listings can be saved.
 */
export async function POST(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const body = await req.json().catch(() => null);
    const userId = String(auth.user.id);

    if (Array.isArray(body?.merge)) {
      const ids = [...new Set(body.merge.filter((x: unknown) => typeof x === "string" && UUID.test(x)))].slice(0, MAX_SAVES);
      if (ids.length > 0) {
        await sql`
          INSERT INTO wishlist_items (user_id, property_id)
          SELECT ${userId}::uuid, p.id FROM properties p
          WHERE p.id::text = ANY(${ids}) AND (p.status ILIKE 'active' OR p.status ILIKE 'published')
          ON CONFLICT DO NOTHING;
        `;
      }
      return GET(req);
    }

    const propertyId = typeof body?.propertyId === "string" ? body.propertyId : "";
    if (!UUID.test(propertyId) || typeof body?.saved !== "boolean") {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    if (body.saved) {
      const count = await sql`SELECT count(*)::int AS n FROM wishlist_items WHERE user_id::text = ${userId}`;
      if ((count[0]?.n ?? 0) >= MAX_SAVES) {
        return NextResponse.json({ error: `You can save up to ${MAX_SAVES} stays.` }, { status: 409 });
      }
      const inserted = await sql`
        INSERT INTO wishlist_items (user_id, property_id)
        SELECT ${userId}::uuid, p.id FROM properties p
        WHERE p.id::text = ${propertyId} AND (p.status ILIKE 'active' OR p.status ILIKE 'published')
        ON CONFLICT DO NOTHING
        RETURNING property_id;
      `;
      if (inserted.length === 0) {
        const exists = await sql`SELECT 1 FROM wishlist_items WHERE user_id::text = ${userId} AND property_id::text = ${propertyId}`;
        if (exists.length === 0) return NextResponse.json({ error: "Stay not found." }, { status: 404 });
      }
    } else {
      await sql`DELETE FROM wishlist_items WHERE user_id::text = ${userId} AND property_id::text = ${propertyId}`;
    }
    return NextResponse.json({ ok: true, saved: body.saved }, { headers: noStore });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update saved stays.", err);
  }
}
