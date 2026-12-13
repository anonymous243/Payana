import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { isRazorpayLive } from "@/lib/payments/razorpay";
import { isValidReconDate, runSettlementRecon } from "@/lib/finance/settlementRecon";
import { pool } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/finance/settlements?date=YYYY-MM-DD (finance:read)
 * Read-only: what Razorpay settled to the bank that day, matched against bookings and refunds.
 * Contains payment/refund ids and amounts only (no guest PII).
 */
export async function GET(req: Request) {
  const auth = await requirePermission(req, "finance:read");
  if (auth.errorResponse) return auth.errorResponse;

  const date = new URL(req.url).searchParams.get("date") || "";
  if (!isValidReconDate(date)) {
    return NextResponse.json({ error: "Pick a valid date (YYYY-MM-DD)." }, { status: 400 });
  }
  const today = new Date().toISOString().slice(0, 10);
  if (date > today) {
    return NextResponse.json({ error: "That date is in the future." }, { status: 400 });
  }
  if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  if (!isRazorpayLive) {
    return NextResponse.json({ error: "Razorpay keys are not configured on this server." }, { status: 503 });
  }

  try {
    const summary = await runSettlementRecon(date);
    return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    // Never pass Razorpay's raw error text to the client.
    console.error("Settlement recon failed:", err?.statusCode || err?.error?.code || err?.code || "unknown");
    return NextResponse.json(
      { error: "Could not load the settlement report from Razorpay. Try again in a minute." },
      { status: 502 }
    );
  }
}
