import { NextResponse } from "next/server";
import { sanitizeKycDocuments } from "@/lib/kyc/documents";
import { notifyKycSubmitted } from "@/lib/kyc/emails";
import { sql } from "@/lib/db";
import { requirePermission, verifyCsrfOrigin } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import {
  encryptSensitiveData,
  maskBankAccount,
  hashIpAddress,
} from "@/lib/encryption";
import { getPlatformSettings } from "@/lib/settings/store";

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const HOST_AGREEMENT_CURRENT_VERSION = "v1.0-2026";

function getClientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "127.0.0.1"
  );
}

/** Status before this request, so admins are emailed only when a host newly enters the queue. */
async function previousKycStatus(hostId: string): Promise<string | null> {
  if (!sql) return null;
  const rows = await sql`SELECT kyc_status FROM host_profiles WHERE host_id = ${hostId} LIMIT 1;`;
  return rows[0]?.kyc_status ?? null;
}

/** Keys of KYC documents already saved for this host; anything else in a request is a new upload. */
async function existingKycKeys(hostId: string): Promise<string[]> {
  if (!sql) return [];
  const rows = await sql`SELECT kyc_documents FROM host_profiles WHERE host_id = ${hostId} LIMIT 1;`;
  const docs = Array.isArray(rows[0]?.kyc_documents) ? rows[0].kyc_documents : [];
  return docs.map((d: any) => (typeof d?.key === "string" ? d.key : "")).filter(Boolean);
}

async function alertReviewersIfNewlyPending(before: string | null, after: string | null, hostName: string) {
  if (after !== "PENDING_REVIEW" || before === "PENDING_REVIEW") return;
  await notifyKycSubmitted(hostName).catch(() => 0);
}

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "host_profile:own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const rows = await sql`
      SELECT 
        host_id,
        pan_last4,
        bank_account_last4,
        ifsc,
        bank_name,
        account_holder_name,
        kyc_documents,
        host_agreement_version,
        host_agreement_accepted_at,
        admin_approved,
        bank_verified,
        bank_verified_at,
        kyc_status,
        kyc_rejection_reason,
        kyc_reviewed_at,
        created_at,
        updated_at
      FROM host_profiles
      WHERE host_id = ${user.id} OR host_id::text = ${String(user.id)}
      LIMIT 1;
    `;

    const settings = await getPlatformSettings();
    const kycDocRules = settings.kyc_doc_rules || [];

    if (rows.length === 0) {
      return NextResponse.json({ profile: null, hasProfile: false, kycDocRules });
    }

    const p = rows[0];
    return NextResponse.json({
      hasProfile: true,
      kycDocRules,
      profile: {
        hostId: p.host_id,
        panMasked: p.pan_last4 ? `••••••${p.pan_last4}` : null,
        panLast4: p.pan_last4,
        bankAccountMasked: p.bank_account_last4 ? `••••••••${p.bank_account_last4}` : null,
        bankAccountLast4: p.bank_account_last4,
        ifsc: p.ifsc,
        bankName: p.bank_name,
        accountHolderName: p.account_holder_name,
        kycDocuments: p.kyc_documents || [],
        hostAgreementVersion: p.host_agreement_version,
        hostAgreementAcceptedAt: p.host_agreement_accepted_at,
        adminApproved: Boolean(p.admin_approved),
        bankVerified: Boolean(p.bank_verified),
        bankVerifiedAt: p.bank_verified_at,
        kycStatus: p.kyc_status || "NOT_SUBMITTED",
        kycRejectionReason: p.kyc_rejection_reason || null,
        kycReviewedAt: p.kyc_reviewed_at || null,
        payoutEligible: Boolean(p.admin_approved && p.bank_verified && p.kyc_status === "APPROVED"),
        createdAt: p.created_at,
        updatedAt: p.updated_at,
      },
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch host profile.", err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const auth = await requirePermission(req, "host_profile:own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json().catch(() => ({}));
    const {
      pan,
      bankAccount,
      ifsc,
      bankName,
      accountHolderName,
      kycDocuments = [],
      hostAgreementAccepted,
    } = body;

    // 1. Mandatory host agreement acceptance
    if (hostAgreementAccepted !== true) {
      return NextResponse.json(
        { error: "You must accept the Host Terms of Service & Agreement to complete onboarding." },
        { status: 400 }
      );
    }

    // 2. Validate PAN format
    const cleanPan = (pan || "").trim().toUpperCase();
    if (!PAN_REGEX.test(cleanPan)) {
      return NextResponse.json(
        { error: "Invalid Indian PAN format. Must be 10 characters (e.g. ABCDE1234F)." },
        { status: 400 }
      );
    }

    // 3. Validate Bank Account Number
    const cleanAccount = (bankAccount || "").toString().trim().replace(/\s+/g, "");
    if (!/^\d{9,18}$/.test(cleanAccount)) {
      return NextResponse.json(
        { error: "Invalid Indian bank account number. Length must be between 9 and 18 digits." },
        { status: 400 }
      );
    }

    // 4. Validate IFSC Code
    const cleanIfsc = (ifsc || "").trim().toUpperCase();
    if (!IFSC_REGEX.test(cleanIfsc)) {
      return NextResponse.json(
        { error: `Invalid IFSC code format (${cleanIfsc}). Must be 11 characters (e.g. HDFC0001824).` },
        { status: 400 }
      );
    }

    if (!accountHolderName || accountHolderName.trim().length < 2) {
      return NextResponse.json(
        { error: "Account holder name is required." },
        { status: 400 }
      );
    }

    if (!Array.isArray(kycDocuments) || kycDocuments.length === 0) {
      return NextResponse.json(
        { error: "At least one KYC document (ID proof / address proof / title deed) is required." },
        { status: 400 }
      );
    }
    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const cleanedDocs = sanitizeKycDocuments(kycDocuments, { existingKeys: await existingKycKeys(String(user.id)) });
    if (!cleanedDocs.ok) {
      return NextResponse.json({ error: cleanedDocs.error }, { status: 400 });
    }

    // Encrypt sensitive secrets at rest using AES-256-GCM
    const panEncrypted = encryptSensitiveData(cleanPan);
    const panLast4 = cleanPan.slice(-4);
    const bankAccountEncrypted = encryptSensitiveData(cleanAccount);
    const bankAccountLast4 = cleanAccount.slice(-4);

    const clientIp = getClientIp(req);
    const ipHash = hashIpAddress(clientIp);

    // Upsert host profile into PostgreSQL
    // Notice: admin_approved and bank_verified reset to false on profile changes/creations
    const kycBefore = await previousKycStatus(String(user.id));
    const insertedRows = await sql`
      INSERT INTO host_profiles (
        host_id,
        pan_encrypted,
        pan_last4,
        bank_account_encrypted,
        bank_account_last4,
        ifsc,
        bank_name,
        account_holder_name,
        kyc_documents,
        host_agreement_version,
        host_agreement_accepted_at,
        host_agreement_ip_hash,
        admin_approved,
        bank_verified,
        last_edited_by,
        kyc_status,
        kyc_submitted_at,
        updated_at
      ) VALUES (
        ${user.id},
        ${panEncrypted},
        ${panLast4},
        ${bankAccountEncrypted},
        ${bankAccountLast4},
        ${cleanIfsc},
        ${bankName || "Indian Bank"},
        ${accountHolderName.trim()},
        ${JSON.stringify(cleanedDocs.documents)},
        ${HOST_AGREEMENT_CURRENT_VERSION},
        CURRENT_TIMESTAMP,
        ${ipHash},
        false,
        false,
        ${user.id},
        'PENDING_REVIEW',
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (host_id) DO UPDATE SET
        pan_encrypted = EXCLUDED.pan_encrypted,
        pan_last4 = EXCLUDED.pan_last4,
        bank_account_encrypted = EXCLUDED.bank_account_encrypted,
        bank_account_last4 = EXCLUDED.bank_account_last4,
        ifsc = EXCLUDED.ifsc,
        bank_name = EXCLUDED.bank_name,
        account_holder_name = EXCLUDED.account_holder_name,
        kyc_documents = EXCLUDED.kyc_documents,
        host_agreement_version = EXCLUDED.host_agreement_version,
        host_agreement_accepted_at = EXCLUDED.host_agreement_accepted_at,
        host_agreement_ip_hash = EXCLUDED.host_agreement_ip_hash,
        admin_approved = false,
        bank_verified = false,
        bank_verified_by = NULL,
        bank_verified_at = NULL,
        document_reference = NULL,
        name_match_score = NULL,
        name_match_status = NULL,
        verification_evidence = '{}'::jsonb,
        last_edited_by = ${user.id},
        kyc_status = 'PENDING_REVIEW',
        kyc_submitted_at = CURRENT_TIMESTAMP,
        kyc_reviewed_by = NULL,
        kyc_reviewed_at = NULL,
        kyc_rejection_reason = NULL,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;
    `;

    const row = insertedRows[0];
    await alertReviewersIfNewlyPending(kycBefore, row.kyc_status, user.full_name || row.account_holder_name || "");

    await logAuditEvent({
      category: "security",
      eventType: "HOST_PROFILE_SUBMITTED",
      actor: user.email || String(user.id),
      referenceId: String(user.id),
      description: `Host onboarding submitted: PAN & Bank details encrypted at rest. Agreement version: ${HOST_AGREEMENT_CURRENT_VERSION}. Status: PENDING_APPROVAL.`,
      req,
      metadata: {
        hostId: user.id,
        panLast4,
        bankAccountLast4,
        ifsc: cleanIfsc,
        kycCount: cleanedDocs.documents.length,
      },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: "Host onboarding submitted successfully. Bank verification & admin clearance are pending.",
      profile: {
        hostId: row.host_id,
        panMasked: `••••••${cleanPan.slice(-4)}`, // same mask as GET: last 4 only
        bankAccountMasked: maskBankAccount(cleanAccount),
        ifsc: cleanIfsc,
        bankName: row.bank_name,
        accountHolderName: row.account_holder_name,
        hostAgreementVersion: HOST_AGREEMENT_CURRENT_VERSION,
        adminApproved: false,
        bankVerified: false,
        payoutEligible: false,
      },
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to submit host profile.", err);
  }
}

export async function PATCH(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const auth = await requirePermission(req, "host_profile:own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json().catch(() => ({}));
    const { bankAccount, ifsc, bankName, accountHolderName, pan, kycDocuments } = body;

    if (!bankAccount && !ifsc && !bankName && !accountHolderName && !pan && !kycDocuments) {
      return NextResponse.json(
        { error: "Provide at least one profile or KYC field to update." },
        { status: 400 }
      );
    }

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    let panEncrypted: string | undefined;
    let panLast4: string | undefined;
    if (pan) {
      const cleanPan = pan.toString().trim().toUpperCase();
      if (!PAN_REGEX.test(cleanPan)) {
        return NextResponse.json(
          { error: "Invalid Indian PAN format. Must be 10 characters (e.g. ABCDE1234F)." },
          { status: 400 }
        );
      }
      panEncrypted = encryptSensitiveData(cleanPan);
      panLast4 = cleanPan.slice(-4);
    }

    let bankAccountEncrypted: string | undefined;
    let bankAccountLast4: string | undefined;
    if (bankAccount) {
      const cleanAccount = bankAccount.toString().trim().replace(/\s+/g, "");
      if (!/^\d{9,18}$/.test(cleanAccount)) {
        return NextResponse.json(
          { error: "Invalid Indian bank account number. Length must be between 9 and 18 digits." },
          { status: 400 }
        );
      }
      bankAccountEncrypted = encryptSensitiveData(cleanAccount);
      bankAccountLast4 = cleanAccount.slice(-4);
    }

    let cleanIfsc: string | undefined;
    if (ifsc) {
      const parsedIfsc = ifsc.toString().trim().toUpperCase();
      if (!IFSC_REGEX.test(parsedIfsc)) {
        return NextResponse.json(
          { error: `Invalid IFSC code format (${parsedIfsc}). Must be 11 characters (e.g. HDFC0001824).` },
          { status: 400 }
        );
      }
      cleanIfsc = parsedIfsc;
    }

    let validatedKycDocs: any[] | undefined;
    if (kycDocuments !== undefined) {
      if (!Array.isArray(kycDocuments)) {
        return NextResponse.json(
          { error: "kycDocuments must be an array of uploaded document files." },
          { status: 400 }
        );
      }
      const cleaned = sanitizeKycDocuments(kycDocuments, { existingKeys: await existingKycKeys(String(user.id)) });
      if (!cleaned.ok) {
        return NextResponse.json({ error: cleaned.error }, { status: 400 });
      }
      validatedKycDocs = cleaned.documents;
    }

    // Upsert or update host_profiles
    const kycBefore = await previousKycStatus(String(user.id));
    const updatedRows = await sql`
      INSERT INTO host_profiles (
        host_id,
        pan_encrypted,
        pan_last4,
        bank_account_encrypted,
        bank_account_last4,
        ifsc,
        bank_name,
        account_holder_name,
        kyc_documents,
        admin_approved,
        bank_verified,
        updated_at
      ) VALUES (
        ${user.id},
        ${panEncrypted || null},
        ${panLast4 || null},
        ${bankAccountEncrypted || null},
        ${bankAccountLast4 || null},
        ${cleanIfsc || null},
        ${bankName || null},
        ${accountHolderName ? accountHolderName.trim() : null},
        ${validatedKycDocs ? JSON.stringify(validatedKycDocs) : JSON.stringify([])},
        false,
        false,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (host_id) DO UPDATE SET
        pan_encrypted = COALESCE(EXCLUDED.pan_encrypted, host_profiles.pan_encrypted),
        pan_last4 = COALESCE(EXCLUDED.pan_last4, host_profiles.pan_last4),
        bank_account_encrypted = COALESCE(EXCLUDED.bank_account_encrypted, host_profiles.bank_account_encrypted),
        bank_account_last4 = COALESCE(EXCLUDED.bank_account_last4, host_profiles.bank_account_last4),
        ifsc = COALESCE(EXCLUDED.ifsc, host_profiles.ifsc),
        bank_name = COALESCE(EXCLUDED.bank_name, host_profiles.bank_name),
        account_holder_name = COALESCE(EXCLUDED.account_holder_name, host_profiles.account_holder_name),
        kyc_documents = CASE 
          WHEN EXCLUDED.kyc_documents IS NOT NULL AND EXCLUDED.kyc_documents::text <> '[]'
          THEN EXCLUDED.kyc_documents 
          ELSE host_profiles.kyc_documents 
        END,
        admin_approved = CASE 
          WHEN EXCLUDED.kyc_documents IS NOT NULL AND EXCLUDED.kyc_documents::text <> '[]'
          THEN false 
          ELSE host_profiles.admin_approved 
        END,
        -- Any change to the documents sends the host back to the KYC review queue.
        kyc_status = CASE
          WHEN EXCLUDED.kyc_documents IS NOT NULL AND EXCLUDED.kyc_documents::text <> '[]'
          THEN 'PENDING_REVIEW'
          ELSE host_profiles.kyc_status
        END,
        kyc_submitted_at = CASE
          WHEN EXCLUDED.kyc_documents IS NOT NULL AND EXCLUDED.kyc_documents::text <> '[]'
          THEN CURRENT_TIMESTAMP
          ELSE host_profiles.kyc_submitted_at
        END,
        kyc_rejection_reason = CASE
          WHEN EXCLUDED.kyc_documents IS NOT NULL AND EXCLUDED.kyc_documents::text <> '[]'
          THEN NULL
          ELSE host_profiles.kyc_rejection_reason
        END,
        bank_verified = CASE 
          WHEN EXCLUDED.bank_account_encrypted IS NOT NULL 
          THEN false 
          ELSE host_profiles.bank_verified 
        END,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;
    `;

    const row = updatedRows[0];
    if (validatedKycDocs) {
      await alertReviewersIfNewlyPending(kycBefore, row.kyc_status, user.full_name || row.account_holder_name || "");
    }

    await logAuditEvent({
      category: "security",
      eventType: "HOST_PROFILE_PATCHED",
      actor: user.email || String(user.id),
      referenceId: String(user.id),
      description: `Host ${user.id} updated profile details (Bank, PAN or KYC documents).`,
      req,
      metadata: {
        hostId: user.id,
        bankAccountLast4: row.bank_account_last4,
        panLast4: row.pan_last4,
        ifsc: row.ifsc,
        kycCount: Array.isArray(row.kyc_documents) ? row.kyc_documents.length : 0,
      },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: "Host profile & KYC details updated successfully.",
      profile: {
        hostId: row.host_id,
        accountHolderName: row.account_holder_name,
        bankName: row.bank_name,
        bankAccountMasked: row.bank_account_last4 ? maskBankAccount(row.bank_account_last4) : undefined,
        ifsc: row.ifsc,
        panMasked: row.pan_last4 ? `••••••${row.pan_last4}` : undefined,
        kycDocuments: row.kyc_documents || [],
        adminApproved: Boolean(row.admin_approved),
        bankVerified: Boolean(row.bank_verified),
        payoutEligible: Boolean(row.admin_approved && row.bank_verified),
      },
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update host disbursal bank details.", err);
  }
}

