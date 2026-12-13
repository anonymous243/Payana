import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { getAdminOverview } from "@/lib/admin/overview";

export const dynamic = "force-dynamic";

/** GET /api/admin/overview (bookings:read): counts and recent bookings for the admin home page. */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "bookings:read");
    if (auth.errorResponse) return auth.errorResponse;
    return NextResponse.json(await getAdminOverview(), { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load the overview.", err);
  }
}
