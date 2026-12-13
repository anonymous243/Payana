import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { holdPayout, releasePayoutHold } from "@/lib/finance/payouts";
import { NO_STORE_HEADERS, payoutErrorResponse, readJsonBody } from "@/lib/finance/payoutRoutes";

/**
 * POST /api/admin/finance/payouts/[id]/hold  { action: "hold" | "release", reason }
 * hold: SCHEDULED, or IN_BATCH in an approved batch that the bank did not pay -> ON_HOLD.
 * release: ON_HOLD -> SCHEDULED (outside any batch).
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission(req, "payout:approve");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const { id } = await context.params;
    const body = await readJsonBody(req);
    const action = body.action;
    if (action !== "hold" && action !== "release") {
      return NextResponse.json({ error: "action must be 'hold' or 'release'." }, { status: 400 });
    }

    const params = { payoutId: id, reason: body.reason, actorUserId: String(user.id) };
    const result = action === "hold" ? await holdPayout(params) : await releasePayoutHold(params);

    await logAuditEvent({
      category: "financial",
      eventType: action === "hold" ? "PAYOUT_ON_HOLD" : "PAYOUT_HOLD_RELEASED",
      actor: user.email || String(user.id),
      referenceId: id,
      description: `Payout ${id} ${action === "hold" ? "put on hold" : "released from hold"}: ${String(body.reason || "").slice(0, 200)}`,
      req,
      metadata: { payout_id: id, before: result.before, after: result.after },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({ success: true, payout: result.after }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return payoutErrorResponse(err, "Failed to update the payout hold.");
  }
}
