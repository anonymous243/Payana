import { NextResponse } from "next/server";
import { requirePermission, verifyCsrfOrigin, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { reviewHostKyc } from "@/lib/kyc/review";
import { sendKycDecisionEmail } from "@/lib/kyc/emails";
import { sql } from "@/lib/db";

/**
 * POST /api/admin/kyc/review { hostId, decision: "APPROVE" | "REJECT", reason? }
 * kyc:verify + step-up TOTP; maker-checker; audited with before/after.
 */
export async function POST(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const auth = await requirePermission(req, "kyc:verify");
    if (auth.errorResponse) return auth.errorResponse;
    const admin = auth.user;

    const stepUpError = await verifyStepUpAuth(req, admin);
    if (stepUpError) return stepUpError;

    const body = await req.json().catch(() => ({}));
    const hostId = typeof body?.hostId === "string" ? body.hostId.trim() : "";
    const decision = body?.decision;
    if (!hostId || (decision !== "APPROVE" && decision !== "REJECT")) {
      return NextResponse.json({ error: "hostId and decision (APPROVE or REJECT) are required." }, { status: 400 });
    }

    const result = await reviewHostKyc({
      hostId,
      decision,
      reason: typeof body?.reason === "string" ? body.reason : undefined,
      reviewerId: String(admin.id),
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await logAuditEvent({
      category: "security",
      eventType: decision === "APPROVE" ? "HOST_KYC_APPROVED" : "HOST_KYC_REJECTED",
      actor: admin.email || String(admin.id),
      referenceId: result.hostId,
      description: `Host KYC ${decision === "APPROVE" ? "approved" : "rejected"} by admin.`,
      req,
      metadata: {
        hostId: result.hostId,
        before: result.before,
        after: result.after,
        reason: decision === "REJECT" ? String(body.reason || "").trim() : null,
      },
    });

    // Tell the host (best-effort; the decision is already saved).
    try {
      const hostRows = await sql`
        SELECT u.email, u.full_name, COALESCE(hp.bank_verified, false) AS bank_verified
        FROM host_profiles hp JOIN users u ON u.id = hp.host_id
        WHERE hp.host_id = ${result.hostId} LIMIT 1;
      `;
      const host = hostRows[0];
      if (host?.email) {
        await sendKycDecisionEmail({
          to: host.email,
          hostName: host.full_name || "",
          decision,
          reason: decision === "REJECT" ? String(body.reason || "").trim() : null,
          bankVerified: Boolean(host.bank_verified),
        });
      }
    } catch {
      // Email is best-effort.
    }

    return NextResponse.json({ success: true, hostId: result.hostId, kycStatus: result.after.kycStatus });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to record the KYC review.", err);
  }
}
