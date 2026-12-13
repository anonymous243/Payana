import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { listKycQueue, KYC_STATUSES, KycStatus } from "@/lib/kyc/review";

export const dynamic = "force-dynamic";

/** GET /api/admin/kyc/queue?status=PENDING_REVIEW|APPROVED|REJECTED|NOT_SUBMITTED|ALL (kyc:verify). */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "kyc:verify");
    if (auth.errorResponse) return auth.errorResponse;

    const requested = new URL(req.url).searchParams.get("status") || "PENDING_REVIEW";
    const status = requested === "ALL" || (KYC_STATUSES as readonly string[]).includes(requested)
      ? (requested as KycStatus | "ALL")
      : null;
    if (!status) return NextResponse.json({ error: "Unknown status filter." }, { status: 400 });

    const hosts = await listKycQueue(status);
    return NextResponse.json({ hosts }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load the KYC queue.", err);
  }
}
