import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { listAdminProperties, LISTING_FILTERS, ListingFilter } from "@/lib/properties/adminReview";

export const dynamic = "force-dynamic";

/** GET /api/admin/properties?filter=pending|active|other|all (stays:read). Every listing, any status. */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "stays:read");
    if (auth.errorResponse) return auth.errorResponse;

    const filter = new URL(req.url).searchParams.get("filter") || "pending";
    if (!(LISTING_FILTERS as readonly string[]).includes(filter)) {
      return NextResponse.json({ error: "Unknown filter." }, { status: 400 });
    }
    const properties = await listAdminProperties(filter as ListingFilter);
    return NextResponse.json({ properties }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load listings.", err);
  }
}
