import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { rejectPayoutBatch } from "@/lib/finance/payouts";
import { NO_STORE_HEADERS, payoutErrorResponse, readJsonBody } from "@/lib/finance/payoutRoutes";

/**
 * POST /api/admin/finance/payouts/batches/[id]/reject  { reason }
 * Rejects (or, for its maker, withdraws) a batch awaiting approval. Payouts return to SCHEDULED.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission(req, "payout:create");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const { id } = await context.params;
    const body = await readJsonBody(req);
    const result = await rejectPayoutBatch({ batchId: id, actorUserId: String(user.id), reason: body.reason });

    await logAuditEvent({
      category: "financial",
      eventType: "PAYOUT_BATCH_REJECTED",
      actor: user.email || String(user.id),
      referenceId: id,
      description: `Payout batch ${result.batch.batch_ref} rejected; ${result.releasedCount} payout(s) returned to SCHEDULED.`,
      req,
      metadata: {
        batch_id: id,
        reason: String(body.reason || "").slice(0, 500),
        before: { batch_status: "PENDING_APPROVAL", payout_status: "IN_BATCH" },
        after: { batch_status: "REJECTED", payout_status: "SCHEDULED" },
      },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({ success: true, releasedCount: result.releasedCount }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return payoutErrorResponse(err, "Failed to reject payout batch.");
  }
}
