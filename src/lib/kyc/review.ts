import { sql, withTransaction } from "@/lib/db";
import { sanitizeKycDocuments } from "@/lib/kyc/documents";

/**
 * Host KYC review (CLAUDE.md §6, §8): an admin with kyc:verify reviews a host's identity and
 * property documents and approves or rejects them. Approval sets admin_approved; a payout also
 * needs bank_verified (separate bank check). Rejection needs a reason the host sees.
 */
export const KYC_STATUSES = ["NOT_SUBMITTED", "PENDING_REVIEW", "APPROVED", "REJECTED"] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export interface KycQueueItem {
  hostId: string;
  hostName: string;
  hostEmail: string;
  kycStatus: KycStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  agreementVersion: string | null;
  agreementAcceptedAt: string | null;
  accountHolderName: string | null;
  bankName: string | null;
  ifsc: string | null;
  bankAccountLast4: string | null;
  panLast4: string | null;
  bankVerified: boolean;
  gstin: string | null;
  propertyCount: number;
  documents: Array<{ key: string; name: string; type: string; category: string | null; docNumberMasked: string | null; uploadedAt: string }>;
}

function iso(v: unknown): string | null {
  return v ? new Date(v as string).toISOString() : null;
}

export async function listKycQueue(status: KycStatus | "ALL", limit = 100): Promise<KycQueueItem[]> {
  if (!sql) return [];
  const rows = await sql`
    SELECT hp.host_id, u.full_name, u.email, hp.kyc_status, hp.kyc_submitted_at, hp.kyc_reviewed_at,
           hp.kyc_rejection_reason, hp.host_agreement_version, hp.host_agreement_accepted_at,
           hp.account_holder_name, hp.bank_name, hp.ifsc, hp.bank_account_last4, hp.pan_last4,
           COALESCE(hp.bank_verified, false) AS bank_verified, hp.gstin, hp.kyc_documents,
           (SELECT count(*)::int FROM properties p WHERE p.host_id = hp.host_id OR p.owner_id = hp.host_id) AS property_count
    FROM host_profiles hp
    JOIN users u ON u.id = hp.host_id
    WHERE (${status} = 'ALL' OR hp.kyc_status = ${status})
    ORDER BY hp.kyc_submitted_at ASC NULLS LAST, hp.host_id
    LIMIT ${Math.min(Math.max(limit, 1), 500)};
  `;
  return rows.map((r: any) => {
    const docs = sanitizeKycDocuments(Array.isArray(r.kyc_documents) ? r.kyc_documents : []);
    return {
      hostId: String(r.host_id),
      hostName: r.full_name || "",
      hostEmail: r.email || "",
      kycStatus: r.kyc_status,
      submittedAt: iso(r.kyc_submitted_at),
      reviewedAt: iso(r.kyc_reviewed_at),
      rejectionReason: r.kyc_rejection_reason || null,
      agreementVersion: r.host_agreement_version || null,
      agreementAcceptedAt: iso(r.host_agreement_accepted_at),
      accountHolderName: r.account_holder_name || null,
      bankName: r.bank_name || null,
      ifsc: r.ifsc || null,
      bankAccountLast4: r.bank_account_last4 || null,
      panLast4: r.pan_last4 || null,
      bankVerified: Boolean(r.bank_verified),
      gstin: r.gstin || null,
      propertyCount: Number(r.property_count) || 0,
      // Unrecognised legacy entries are hidden rather than shown with a raw link.
      documents: docs.ok
        ? docs.documents.map((d) => ({
            key: d.key,
            name: d.name,
            type: d.type,
            category: d.category,
            docNumberMasked: d.docNumberMasked,
            uploadedAt: d.uploadedAt,
          }))
        : [],
    };
  });
}

export type ReviewDecision = "APPROVE" | "REJECT";

export type ReviewResult =
  | { ok: true; hostId: string; before: { kycStatus: string; adminApproved: boolean }; after: { kycStatus: KycStatus; adminApproved: boolean } }
  | { ok: false; status: number; error: string };

export async function reviewHostKyc(input: {
  hostId: string;
  decision: ReviewDecision;
  reason?: string;
  reviewerId: string;
}): Promise<ReviewResult> {
  const reason = String(input.reason || "").trim();
  if (input.decision === "REJECT" && (reason.length < 10 || reason.length > 500)) {
    return { ok: false, status: 400, error: "A rejection reason of 10–500 characters is required; the host will see it." };
  }

  return withTransaction(async (client) => {
    const res = await client.query(
      `SELECT host_id, kyc_status, COALESCE(admin_approved, false) AS admin_approved, kyc_documents,
              host_agreement_accepted_at, last_edited_by
       FROM host_profiles WHERE host_id::text = $1 FOR UPDATE;`,
      [input.hostId]
    );
    const row = res.rows[0];
    if (!row) return { ok: false, status: 404, error: "Host profile not found." };

    // Maker-checker: nobody reviews their own KYC or details they entered themselves.
    if (String(row.host_id) === String(input.reviewerId) || String(row.last_edited_by || "") === String(input.reviewerId)) {
      return { ok: false, status: 403, error: "You cannot review KYC details that you submitted or edited. Another admin must review them." };
    }

    if (input.decision === "APPROVE") {
      if (row.kyc_status !== "PENDING_REVIEW") {
        return { ok: false, status: 409, error: `Only KYC pending review can be approved (this one is ${row.kyc_status}).` };
      }
      const docs = sanitizeKycDocuments(Array.isArray(row.kyc_documents) ? row.kyc_documents : []);
      if (!docs.ok || docs.documents.length === 0) {
        return { ok: false, status: 409, error: "The host has no valid KYC documents to approve." };
      }
      if (!row.host_agreement_accepted_at) {
        return { ok: false, status: 409, error: "The host has not accepted the host agreement." };
      }
    } else if (row.kyc_status !== "PENDING_REVIEW" && row.kyc_status !== "APPROVED") {
      return { ok: false, status: 409, error: `Only pending or approved KYC can be rejected (this one is ${row.kyc_status}).` };
    }

    const approve = input.decision === "APPROVE";
    const newStatus: KycStatus = approve ? "APPROVED" : "REJECTED";
    await client.query(
      `UPDATE host_profiles
       SET kyc_status = $2, admin_approved = $3, kyc_reviewed_by = $4, kyc_reviewed_at = now(),
           kyc_rejection_reason = $5, updated_at = now()
       WHERE host_id = $1;`,
      [row.host_id, newStatus, approve, input.reviewerId, approve ? null : reason]
    );

    return {
      ok: true,
      hostId: String(row.host_id),
      before: { kycStatus: row.kyc_status, adminApproved: Boolean(row.admin_approved) },
      after: { kycStatus: newStatus, adminApproved: approve },
    };
  });
}
