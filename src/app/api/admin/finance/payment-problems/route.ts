import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { listPaymentProblems } from "@/lib/finance/paymentProblems";

export const dynamic = "force-dynamic";

/** GET /api/admin/finance/payment-problems (finance:read): bookings where money and booking disagree. */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "finance:read");
    if (auth.errorResponse) return auth.errorResponse;
    const data = await listPaymentProblems();
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load payment problems.", err);
  }
}
