import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { regenerateApprovedBatchFile } from "@/lib/finance/payouts";
import { NO_STORE_HEADERS, payoutErrorResponse, readJsonBody } from "@/lib/finance/payoutRoutes";

/**
 * POST /api/admin/finance/payouts/batches/[id]/file  { debitAccount }
 * Re-downloads the bank file of an approved batch. Paid or held payouts are left out, so a
 * second upload to the bank cannot pay anyone twice.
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
    const result = await regenerateApprovedBatchFile({ batchId: id, debitAccount: body.debitAccount });

    await logAuditEvent({
      category: "financial",
      eventType: "PAYOUT_CSV_DOWNLOADED",
      actor: user.email || String(user.id),
      referenceId: id,
      description: `Bank file for payout batch ${result.batch.batch_ref} downloaded again (${result.payoutCount} unpaid payout(s)).`,
      req,
      metadata: { batch_id: id, batch_ref: result.batch.batch_ref, payout_count: result.payoutCount },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json(
      { success: true, csv: result.csv, filename: result.filename, payoutCount: result.payoutCount },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return payoutErrorResponse(err, "Failed to generate the bank file.");
  }
}
