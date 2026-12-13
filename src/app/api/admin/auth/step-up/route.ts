import { NextResponse } from "next/server";
import { requireAdmin, verifyCsrfOrigin } from "@/lib/apiAuth";
import { extractRawSessionToken, setSessionStepUpVerified } from "@/lib/auth";
import { logAuditEvent } from "@/lib/auditLog";
import { checkRateLimit } from "@/lib/rateLimit";
import { decryptTotpSecret, verifyTotpCode, getMemoryMfaStore } from "@/lib/totp";
import { sql } from "@/lib/db";
import crypto from "crypto";

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const userId = String(auth.user.id);
    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      "127.0.0.1";

    // Requirement 5: Rate-limit step-up attempts per admin (5 attempts per 5 minutes)
    const rateLimit = await checkRateLimit({
      key: `step_up_${userId}_${clientIp}`,
      limit: 5,
      windowSeconds: 300,
    });

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many failed step-up verification attempts. Locked for 5 minutes." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const { passkey, code, recoveryCode } = body;
    const cleanInput = (passkey || code || recoveryCode || "").toString().trim();

    if (!cleanInput) {
      return NextResponse.json(
        { error: "TOTP verification code or recovery code is required for step-up authentication." },
        { status: 400 }
      );
    }

    let isCodeVerified = false;
    let mfaRecord: any = null;

    // Requirement 2: Zero hardcoded bypass codes. Cryptographic TOTP or recovery verification strictly required.
    if (sql) {
      try {
        const mfaRows = await sql`
          SELECT * FROM user_mfa WHERE user_id::text = ${userId} AND verified = true LIMIT 1;
        `;
        if (mfaRows.length > 0) {
          mfaRecord = mfaRows[0];
        }
      } catch (dbErr) {
        console.warn("MFA database lookup notice:", dbErr);
      }
    }

    if (!mfaRecord && (process.env.NODE_ENV !== "production" || process.env.VITEST)) {
      mfaRecord = getMemoryMfaStore().get(userId);
    }

    if (mfaRecord) {
      let decryptedSecret = "";
      try {
        decryptedSecret = decryptTotpSecret(
          mfaRecord.totp_secret_encrypted || mfaRecord.totpSecretEncrypted,
          mfaRecord.iv,
          mfaRecord.auth_tag || mfaRecord.authTag
        );
      } catch (decryptErr) {
        console.warn("MFA secret decryption error:", decryptErr);
      }

      if (decryptedSecret) {
        // Verify TOTP with replay defense (reject reuse of code within same step)
        const totpResult = verifyTotpCode({
          code: cleanInput,
          secretBase32: decryptedSecret,
          lastUsedStep: Number(mfaRecord.last_used_step || mfaRecord.lastUsedStep || 0),
        });

        if (totpResult.valid && totpResult.currentStep) {
          isCodeVerified = true;
          // Record used step to prevent replay attacks
          if (sql && mfaRecord.id) {
            await sql`
              UPDATE user_mfa
              SET last_used_step = ${totpResult.currentStep}, updated_at = CURRENT_TIMESTAMP
              WHERE id = ${mfaRecord.id};
            `;
          } else {
            mfaRecord.lastUsedStep = totpResult.currentStep;
            getMemoryMfaStore().set(userId, mfaRecord);
          }
        } else if (totpResult.reason?.includes("already been used")) {
          return NextResponse.json(
            { error: "TOTP code has already been used. Please wait for the next 30-second window code." },
            { status: 401 }
          );
        }
      }

      if (!isCodeVerified) {
        // Check recovery code hash
        const inputHash = crypto.createHash("sha256").update(cleanInput.toUpperCase()).digest("hex");
        const recoveryHashes: string[] = mfaRecord.recovery_hashes || mfaRecord.recoveryHashes || [];
        if (recoveryHashes.includes(inputHash)) {
          isCodeVerified = true;
          const remainingHashes = recoveryHashes.filter((h: string) => h !== inputHash);
          if (sql && mfaRecord.id) {
            await sql`
              UPDATE user_mfa
              SET recovery_hashes = ${remainingHashes}, updated_at = CURRENT_TIMESTAMP
              WHERE id = ${mfaRecord.id};
            `;
          } else {
            mfaRecord.recoveryHashes = remainingHashes;
            getMemoryMfaStore().set(userId, mfaRecord);
          }
        }
      }
    }

    if (!isCodeVerified) {
      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_STEP_UP_FAILED",
        actor: auth.user.email || String(auth.user.id),
        referenceId: String(auth.user.id),
        description: `Failed step-up re-authentication attempt for admin ${auth.user.email}`,
        req,
      }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

      return NextResponse.json(
        { error: "Invalid step-up verification code or passkey." },
        { status: 401 }
      );
    }

    const rawToken = await extractRawSessionToken(req);
    if (!rawToken) {
      return NextResponse.json(
        { error: "Active session token required." },
        { status: 401 }
      );
    }

    // Set step_up_verified_at timestamp on the session (valid for 5 minutes)
    await setSessionStepUpVerified(rawToken);

    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_STEP_UP_VERIFIED",
      actor: auth.user.email || String(auth.user.id),
      referenceId: String(auth.user.id),
      description: `Step-up authentication verified for admin ${auth.user.email} (valid 5 min)`,
      req,
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({
      success: true,
      message: "Step-up authentication verified. Clearance granted for 5 minutes.",
      verifiedAt: new Date().toISOString(),
      expiresInSeconds: 300,
    });
  } catch (err: any) {
    console.error("Step-up auth error:", err);
    return NextResponse.json(
      { error: "Internal server error during step-up verification." },
      { status: 500 }
    );
  }
}
