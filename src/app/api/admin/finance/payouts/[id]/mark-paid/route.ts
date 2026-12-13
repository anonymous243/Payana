import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { markPayoutPaid } from "@/lib/finance/payouts";
import { NO_STORE_HEADERS, payoutErrorResponse, readJsonBody } from "@/lib/finance/payoutRoutes";

/** POST /api/admin/finance/payouts/[id]/mark-paid  { utr } — records the bank UTR; payout becomes PAID. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission(req, "payout:approve");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const { id } = await context.params;
    const body = await readJsonBody(req);
    const result = await markPayoutPaid({ payoutId: id, utr: body.utr, actorUserId: String(user.id) });

    await logAuditEvent({
      category: "financial",
      eventType: "PAYOUT_MARKED_PAID",
      actor: user.email || String(user.id),
      referenceId: id,
      description: `Payout ${id} marked PAID with UTR ${result.after.utr}.`,
      req,
      metadata: { payout_id: id, booking_id: result.booking_id, before: result.before, after: result.after },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({ success: true, payout: result.after }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return payoutErrorResponse(err, "Failed to record the payout as paid.");
  }
}
