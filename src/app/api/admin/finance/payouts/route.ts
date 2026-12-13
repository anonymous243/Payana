import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { listPayouts } from "@/lib/finance/payouts";
import { NO_STORE_HEADERS, payoutErrorResponse } from "@/lib/finance/payoutRoutes";
import { maskDataForRole } from "@/lib/masking";

/** GET /api/admin/finance/payouts?status=SCHEDULED — server-side payout queue (bank last 4 only). */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "finance:read");
    if (auth.errorResponse) return auth.errorResponse;

    const status = new URL(req.url).searchParams.get("status");
    const rows = await listPayouts(status);
    return NextResponse.json(
      { payouts: maskDataForRole(rows, auth.user.role) },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return payoutErrorResponse(err, "Failed to load payouts.");
  }
}
