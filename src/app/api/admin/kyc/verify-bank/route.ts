import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission, verifyCsrfOrigin, verifyMakerChecker, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

export async function POST(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    // Requirement: Admin clearance with kyc:verify permission
    const auth = await requirePermission(req, "kyc:verify");
    if (auth.errorResponse) return auth.errorResponse;
    const adminUser = auth.user;

    // Requirement 3: Mandatory step-up re-authentication for bank verification
    const stepUpError = await verifyStepUpAuth(req, adminUser);
    if (stepUpError) return stepUpError;

    const body = await req.json().catch(() => ({}));
    const {
      hostId,
      notes,
      approved = true,
      documentReference,
      nameMatchResult,
      nameMatchScore,
      nameMatchStatus,
    } = body;

    if (!hostId) {
      return NextResponse.json({ error: "hostId is required." }, { status: 400 });
    }

    // Maker-checker check: Admin cannot self-verify their own host account
    const mcError = verifyMakerChecker(hostId, adminUser.id);
    if (mcError) return mcError;

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    // Check existing host profile
    const existing = await sql`
      SELECT host_id, bank_verified, admin_approved, ifsc, bank_account_last4, last_edited_by
      FROM host_profiles 
      WHERE host_id = ${hostId} OR host_id::text = ${String(hostId)}
      LIMIT 1;
    `;

    if (existing.length === 0) {
      return NextResponse.json(
        { error: "Host profile not found. Host must submit KYC and bank details first." },
        { status: 404 }
      );
    }

    const hostProfile = existing[0];

    // Maker-checker check: Verifying admin must be DIFFERENT from the one who recorded or edited details
    if (hostProfile.last_edited_by && String(hostProfile.last_edited_by) === String(adminUser.id)) {
      return NextResponse.json(
        {
          error: "Maker-Checker violation: Admin who recorded or edited the host details cannot verify them. A different admin is required.",
        },
        { status: 403 }
      );
    }

    const isApproved = Boolean(approved);

    // Documentary evidence check on approval
    const docRef = (documentReference || body.document_reference || "").trim();
    const nameResult = (nameMatchResult || body.name_match_result || nameMatchStatus || body.name_match_status || "").trim();
    const nameScore = nameMatchScore ?? body.name_match_score ?? (nameResult === "EXACT_MATCH" ? 100 : null);

    if (isApproved) {
      if (!docRef) {
        return NextResponse.json(
          { error: "Document reference (e.g. verified ID, cancelled cheque or statement reference) is required for bank verification." },
          { status: 400 }
        );
      }
      if (!nameResult && nameScore === null) {
        return NextResponse.json(
          { error: "Name-match result (document name vs bank beneficiary name match) is required for bank verification." },
          { status: 400 }
        );
      }
    }

    // Update bank verification status with maker-checker attribution and evidence
    // Bank verification only. Host approval (admin_approved) comes from the KYC review
    // (/api/admin/kyc/review); a payout needs both.
    const updated = await sql`
      UPDATE host_profiles
      SET 
        bank_verified = ${isApproved},
        bank_verified_by = ${adminUser.id},
        bank_verified_at = CURRENT_TIMESTAMP,
        document_reference = ${docRef || null},
        name_match_score = ${nameScore !== null ? Number(nameScore) : null},
        name_match_status = ${nameResult || null},
        verification_evidence = ${JSON.stringify({
          documentReference: docRef,
          nameMatchResult: nameResult,
          nameMatchScore: nameScore,
          notes: notes || null,
          verifiedBy: adminUser.id,
          verifiedAt: new Date().toISOString(),
        })},
        updated_at = CURRENT_TIMESTAMP
      WHERE host_id = ${hostProfile.host_id}
      RETURNING admin_approved;
    `;

    // Also update users.verified
    try {
      await sql`
        UPDATE users 
        SET verified = ${isApproved}
        WHERE id = ${hostProfile.host_id};
      `;
    } catch {}

    // Audit log manual bank verification with evidence
    await logAuditEvent({
      category: "security",
      eventType: isApproved ? "HOST_BANK_VERIFIED" : "HOST_BANK_REJECTED",
      actor: adminUser.email || String(adminUser.id),
      referenceId: String(hostId),
      description: isApproved
        ? `Host bank account and KYC manually verified by admin (Maker-Checker enforced). Document Ref: ${docRef}, Name Match: ${nameResult || nameScore}. IFSC: ${hostProfile.ifsc}, Account: ••••${hostProfile.bank_account_last4}. Notes: ${notes || "None"}.`
        : `Host bank account rejected by admin. Notes: ${notes || "None"}.`,
      req,
      metadata: {
        hostId,
        verifiedBy: adminUser.id,
        isApproved,
        notes,
        documentReference: docRef,
        nameMatchResult: nameResult,
        nameMatchScore: nameScore,
        accountLast4: hostProfile.bank_account_last4,
      },
    });

    return NextResponse.json({
      success: true,
      message: isApproved
        ? "Host bank account verified and approved for net-banking payouts."
        : "Host bank account marked as rejected.",
      hostId,
      bankVerified: isApproved,
      adminApproved: Boolean(updated?.[0]?.admin_approved),
      documentReference: docRef || null,
      nameMatchResult: nameResult || nameScore,
      verifiedBy: adminUser.email || adminUser.id,
      verifiedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to verify host bank account.", err);
  }
}

