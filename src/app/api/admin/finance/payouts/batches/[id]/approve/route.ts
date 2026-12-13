import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { approvePayoutBatch, PayoutError } from "@/lib/finance/payouts";
import { NO_STORE_HEADERS, payoutErrorResponse, readJsonBody } from "@/lib/finance/payoutRoutes";

/**
 * POST /api/admin/finance/payouts/batches/[id]/approve  { debitAccount }
 * Checker step: a different admin approves; the bank file is generated from the database.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let actor = "unknown";
  try {
    const auth = await requirePermission(req, "payout:approve");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;
    actor = user.email || String(user.id);

    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const body = await readJsonBody(req);
    const result = await approvePayoutBatch({
      batchId: id,
      actorUserId: String(user.id),
      debitAccount: body.debitAccount,
    });

    await logAuditEvent({
      category: "financial",
      eventType: "PAYOUT_BATCH_APPROVED",
      actor,
      referenceId: id,
      description: `Payout batch ${result.batch.batch_ref} approved: ${result.payoutCount} payout(s), total ${result.totalPaise} paise. Bank file generated (sha256 ${result.batch.file_sha256}).`,
      req,
      metadata: {
        batch_id: id,
        batch_ref: result.batch.batch_ref,
        created_by: result.batch.created_by,
        file_sha256: result.batch.file_sha256,
        before: { batch_status: "PENDING_APPROVAL" },
        after: { batch_status: "APPROVED" },
      },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json(
      {
        success: true,
        batch: result.batch,
        csv: result.csv,
        filename: result.filename,
        payoutCount: result.payoutCount,
        totalPaise: result.totalPaise,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    if (err instanceof PayoutError && (err.code === "MAKER_CHECKER" || err.code === "BATCH_NOT_APPROVABLE")) {
      await logAuditEvent({
        category: "financial",
        eventType: "PAYOUT_BATCH_APPROVAL_REFUSED",
        actor,
        referenceId: id,
        description: `Payout batch approval refused: ${err.message}`,
        req,
        metadata: { batch_id: id, code: err.code, details: err.details || null },
      }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));
    }
    return payoutErrorResponse(err, "Failed to approve payout batch.");
  }
}
