import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createPayoutBatch, listPayoutBatches } from "@/lib/finance/payouts";
import { NO_STORE_HEADERS, payoutErrorResponse, readJsonBody } from "@/lib/finance/payoutRoutes";

/** GET /api/admin/finance/payouts/batches — recent payout batches. */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "finance:read");
    if (auth.errorResponse) return auth.errorResponse;
    const batches = await listPayoutBatches();
    return NextResponse.json({ batches }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return payoutErrorResponse(err, "Failed to load payout batches.");
  }
}

/**
 * POST /api/admin/finance/payouts/batches  { payoutIds, format, mode }
 * Maker step: puts SCHEDULED payouts into a batch awaiting approval by a different admin.
 * Only payout ids are accepted from the client; amounts and bank details come from the database.
 */
export async function POST(req: Request) {
  try {
    const auth = await requirePermission(req, "payout:create");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const body = await readJsonBody(req);
    const batch = await createPayoutBatch({
      payoutIds: body.payoutIds,
      format: body.format,
      mode: body.mode,
      actorUserId: String(user.id),
    });

    await logAuditEvent({
      category: "financial",
      eventType: "PAYOUT_BATCH_CREATED",
      actor: user.email || String(user.id),
      referenceId: String(batch.id),
      description: `Payout batch ${batch.batch_ref} created with ${batch.payout_count} payout(s), total ${batch.total_paise} paise. Awaiting approval by a different admin.`,
      req,
      metadata: {
        batch_id: batch.id,
        batch_ref: batch.batch_ref,
        payout_ids: batch.payout_ids,
        total_paise: Number(batch.total_paise),
        before: { payout_status: "SCHEDULED" },
        after: { payout_status: "IN_BATCH", batch_status: "PENDING_APPROVAL" },
      },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({ success: true, batch }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (err) {
    return payoutErrorResponse(err, "Failed to create payout batch.");
  }
}
