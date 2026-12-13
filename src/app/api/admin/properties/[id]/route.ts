import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { getAdminProperty } from "@/lib/properties/adminReview";

export const dynamic = "force-dynamic";

/** GET /api/admin/properties/[id] (stays:read): one listing with photos, rooms and host, any status. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission(req, "stays:read");
    if (auth.errorResponse) return auth.errorResponse;
    const { id } = await context.params;
    const property = await getAdminProperty(id);
    if (!property) return NextResponse.json({ error: "Listing not found." }, { status: 404 });
    return NextResponse.json({ property }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load the listing.", err);
  }
}
