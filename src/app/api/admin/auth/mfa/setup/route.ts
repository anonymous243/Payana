import { NextResponse } from "next/server";
import { requireAdmin, verifyCsrfOrigin } from "@/lib/apiAuth";
import { generateTotpEnrollment, verifyTotpCode, decryptTotpSecret, getMemoryMfaStore } from "@/lib/totp";
import { sql } from "@/lib/db";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { createPersistentSession, getSessionCookieOptions, SESSION_COOKIE_NAME } from "@/lib/auth";

/**
 * GET /api/admin/auth/mfa/setup
 * Generates fresh TOTP enrollment parameters (secret, QR code, and 8 recovery codes).
 * Saves unverified encrypted secret in user_mfa.
 */
export async function GET(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const email = auth.user.email || "admin@payana.in";
    const enrollment = generateTotpEnrollment(email);

    const userId = String(auth.user.id);

    if (sql) {
      await sql`
        INSERT INTO user_mfa (
          user_id, totp_secret_encrypted, iv, auth_tag, recovery_hashes, verified, updated_at
        ) VALUES (
          ${auth.user.id},
          ${enrollment.encrypted.cipherText},
          ${enrollment.encrypted.iv},
          ${enrollment.encrypted.authTag},
          ${enrollment.hashedRecoveryCodes},
          false,
          CURRENT_TIMESTAMP
        )
        ON CONFLICT (user_id) DO UPDATE SET
          totp_secret_encrypted = EXCLUDED.totp_secret_encrypted,
          iv = EXCLUDED.iv,
          auth_tag = EXCLUDED.auth_tag,
          recovery_hashes = EXCLUDED.recovery_hashes,
          verified = false,
          updated_at = CURRENT_TIMESTAMP;
      `;
    } else {
      getMemoryMfaStore().set(userId, {
        userId,
        totpSecretEncrypted: enrollment.encrypted.cipherText,
        iv: enrollment.encrypted.iv,
        authTag: enrollment.encrypted.authTag,
        recoveryHashes: enrollment.hashedRecoveryCodes,
        lastUsedStep: 0,
        verified: false,
      });
    }

    return NextResponse.json({
      success: true,
      secretBase32: enrollment.secretBase32,
      otpauthUri: enrollment.otpauthUri,
      qrCodeUrl: enrollment.qrCodeUrl,
      recoveryCodes: enrollment.plainRecoveryCodes,
      instructions: "Scan the QR code with Google Authenticator or 1Password, or enter the secret manually. Store your 8 recovery codes securely.",
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to initiate MFA setup.", err);
  }
}

/**
 * POST /api/admin/auth/mfa/setup
 * Verifies the first 6-digit TOTP code to activate MFA for the admin.
 */
export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json().catch(() => ({}));
    const { code } = body;

    if (!code || !/^\d{6}$/.test(String(code).trim())) {
      return NextResponse.json(
        { error: "A 6-digit TOTP verification code is required to activate MFA." },
        { status: 400 }
      );
    }

    const userId = String(auth.user.id);
    let mfaRecord: any = null;

    if (sql) {
      const mfaRows = await sql`
        SELECT * FROM user_mfa WHERE user_id::text = ${userId} LIMIT 1;
      `;
      if (mfaRows.length > 0) {
        mfaRecord = mfaRows[0];
      }
    }

    if (!mfaRecord && (process.env.NODE_ENV !== "production" || process.env.VITEST)) {
      mfaRecord = getMemoryMfaStore().get(userId);
    }

    if (!mfaRecord) {
      return NextResponse.json(
        { error: "No pending MFA setup found. Please generate a QR code first." },
        { status: 400 }
      );
    }

    const decryptedSecret = decryptTotpSecret(
      mfaRecord.totp_secret_encrypted || mfaRecord.totpSecretEncrypted,
      mfaRecord.iv,
      mfaRecord.auth_tag || mfaRecord.authTag
    );

    const verification = verifyTotpCode({
      code: String(code).trim(),
      secretBase32: decryptedSecret,
      lastUsedStep: 0,
    });

    if (!verification.valid || !verification.currentStep) {
      return NextResponse.json(
        { error: "Invalid verification code. Please check your authenticator app and try again." },
        { status: 401 }
      );
    }

    // Activate MFA
    if (sql && mfaRecord.id) {
      await sql`
        UPDATE user_mfa
        SET verified = true, last_used_step = ${verification.currentStep}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${mfaRecord.id};
      `;
    } else {
      mfaRecord.verified = true;
      mfaRecord.lastUsedStep = verification.currentStep;
      getMemoryMfaStore().set(userId, mfaRecord);
    }

    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_MFA_ACTIVATED",
      actor: auth.user.email || String(auth.user.id),
      referenceId: String(auth.user.id),
      description: `MFA TOTP enrollment activated for admin ${auth.user.email}`,
      req,
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    // Re-issue session cookie with mfa_enrolled = true
    const upgradedUser = {
      ...auth.user,
      mfa_enrolled: true,
      step_up_verified_at: Date.now(),
    };
    const sessionToken = await createPersistentSession(upgradedUser);
    const cookieOpts = getSessionCookieOptions(auth.user.role);

    const response = NextResponse.json({
      success: true,
      message: "TOTP Multi-Factor Authentication successfully activated. Full clearance granted.",
      verifiedAt: new Date().toISOString(),
      user: upgradedUser,
    });

    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, cookieOpts);
    return response;
  } catch (err: any) {
    return createErrorResponse(500, "Failed to activate MFA.", err);
  }
}

