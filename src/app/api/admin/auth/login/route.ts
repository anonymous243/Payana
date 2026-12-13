import { NextResponse } from "next/server";
import crypto from "crypto";
import { ADMIN_ROLES } from "@/lib/permissions";
import {
  createPersistentSession,
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
  SessionUser,
} from "@/lib/auth";
import { sql } from "@/lib/db";
import { logAuditEvent, extractClientIp } from "@/lib/auditLog";
import { checkRateLimit } from "@/lib/rateLimit";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { decryptTotpSecret, verifyTotpCode, getMemoryMfaStore } from "@/lib/totp";
import { verifyAuthOtp, markAuthOtpVerified } from "@/lib/otp";
import { findAdminTeamMember } from "@/lib/adminTeam";
import { verifyPassword } from "@/lib/password";

const UNIFORM_AUTH_ERROR = "Invalid credentials or authentication code.";
const ALLOWED_ADMIN_ROLES: readonly string[] = ADMIN_ROLES;

export interface MemoryAdminUser {
  id: string;
  full_name: string;
  email: string;
  role: string;
  verified: boolean;
}
export interface MemoryOtp {
  id: string;
  code: string;
  expires_at: Date;
  verified: boolean;
  attempts: number;
}
const memoryAdminUsers = new Map<string, MemoryAdminUser>();
const memoryOtps = new Map<string, MemoryOtp>();

export function getMemoryAdminUserStore() {
  return memoryAdminUsers;
}
export function getMemoryOtpStore() {
  return memoryOtps;
}

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const body = await req.json().catch(() => ({}));
    const { email, otp, code, totp, mfa_code } = body;
    // Password is an alternative to the email code (first factor only); the authenticator
    // code is still required, and only for admins who have already enrolled it.
    const providedPassword = typeof body.password === "string" ? body.password : "";

    const clientIp = extractClientIp(req);
    const cleanEmail = (email || "").toString().trim().toLowerCase();
    const providedOtp = (otp || code || "").toString().trim();
    const providedTotp = (totp || mfa_code || "").toString().trim();

    // 1. Rate Limiting in Postgres rate_limits table
    // Requirement 7: Keyed by IP alone, IP+email, and high global email threshold
    const ipLimit = await checkRateLimit({
      key: `admin_login_ip_${clientIp}`,
      limit: 15,
      windowSeconds: 900, // 15 minutes
    });

    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts from this network. Please try again in 15 minutes." },
        { status: 429 }
      );
    }

    if (cleanEmail) {
      // Key by IP + email so an external attacker cannot lock the real admin out
      const ipEmailLimit = await checkRateLimit({
        key: `admin_login_${clientIp}_${cleanEmail}`,
        limit: 5,
        windowSeconds: 900,
      });

      if (!ipEmailLimit.allowed) {
        return NextResponse.json(
          { error: "Too many login attempts for this account from your address. Please try again in 15 minutes." },
          { status: 429 }
        );
      }

      // Separate higher global threshold per email that raises an alert instead of locking
      const globalEmailCheck = await checkRateLimit({
        key: `admin_login_global_${cleanEmail}`,
        limit: 25,
        windowSeconds: 900,
      });

      if (!globalEmailCheck.allowed) {
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_LOGIN_BURST_ATTACK_ALERT",
          actor: cleanEmail,
          referenceId: cleanEmail,
          description: `ALERT: High volume login attempts across IPs for admin account ${cleanEmail} (global threshold reached).`,
          req,
        }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));
      }
    }

    // 2. Reject missing inputs with uniform error (no dev/demo login path exists in any environment)
    if (!cleanEmail) {
      return NextResponse.json({ error: UNIFORM_AUTH_ERROR, hint: "Email address is required" }, { status: 401 });
    }
    if (!providedOtp && !providedPassword) {
      return NextResponse.json({ error: UNIFORM_AUTH_ERROR, hint: "Password or email code is required" }, { status: 401 });
    }

    // 3. Identity + role come ONLY from an ACTIVE admin_team_members row (no hardcoded emails,
    //    no SUPER_ADMIN_EMAILS shortcut). The users row is kept in sync with the team role.
    let userRecord: any = null;
    const member = await findAdminTeamMember(cleanEmail);

    if (member.found && !member.active) {
      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_LOGIN_FAILURE",
        actor: cleanEmail,
        referenceId: cleanEmail,
        description: `Failed admin login: team account is not ACTIVE for ${cleanEmail}`,
        req,
      }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));
      return NextResponse.json({ error: UNIFORM_AUTH_ERROR, hint: "Admin account is deactivated" }, { status: 401 });
    }

    if (member.found && member.role && sql) {
      const synced = await sql`
        INSERT INTO users (full_name, email, role, verified)
        VALUES (${member.name}, ${cleanEmail}, ${member.role}, true)
        ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role
        RETURNING id, full_name, email, role, verified;
      `;
      userRecord = synced[0] || null;
    }

    // Tests inject admin identities in memory; never consulted in production.
    if (!userRecord && !member.found && process.env.NODE_ENV !== "production") {
      userRecord = memoryAdminUsers.get(cleanEmail) || null;
      if (userRecord && (userRecord as any).status === "DEACTIVATED") {
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_LOGIN_FAILURE",
          actor: cleanEmail,
          referenceId: cleanEmail,
          description: `Failed admin login: account is deactivated for ${cleanEmail}`,
          req,
        }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));
        return NextResponse.json({ error: UNIFORM_AUTH_ERROR, hint: "Account is deactivated" }, { status: 401 });
      }
    }

    if (!userRecord || !ALLOWED_ADMIN_ROLES.includes((userRecord.role || "").toLowerCase())) {
      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_LOGIN_FAILURE",
        actor: cleanEmail,
        referenceId: cleanEmail,
        description: `Failed admin login attempt: not an active team member with a known role (${cleanEmail})`,
        req,
      }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

      return NextResponse.json({ error: UNIFORM_AUTH_ERROR, hint: "Account not found or unauthorized role" }, { status: 401 });
    }

    // 4. Verify OTP from auth_otps table with strict purpose = 'admin_login'
    let otpVerified = false;
    let otpErrorHint = "";
    let verifiedAuthOtpId: string | undefined;
    let matchedLegacyRecord: any = null;

    let usedPassword = false;
    if (!providedOtp) {
      // Password path: one generic error, full hash work even when no password is set.
      let storedHash: string | null = null;
      if (sql) {
        const pwRows = await sql`SELECT password_hash FROM users WHERE id::text = ${String(userRecord.id)} LIMIT 1;`;
        storedHash = pwRows[0]?.password_hash || null;
      }
      const passwordOk = await verifyPassword(providedPassword, storedHash);
      if (!passwordOk) {
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_LOGIN_FAILURE",
          actor: cleanEmail,
          referenceId: String(userRecord.id),
          description: `Failed admin login: wrong or unset password for ${cleanEmail}`,
          req,
        }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));
        return NextResponse.json({ error: UNIFORM_AUTH_ERROR }, { status: 401 });
      }
      usedPassword = true;
    } else {
      const authOtpResult = await verifyAuthOtp({
        identifier: cleanEmail,
        purpose: "admin_login",
        code: providedOtp,
        consume: false,
      });

      if (authOtpResult.success) {
        otpVerified = true;
        verifiedAuthOtpId = authOtpResult.otpId;
      } else {
        otpErrorHint = authOtpResult.error || "Email OTP code mismatch";

        // Non-production fallback for test-injected in-memory codes
        if (process.env.NODE_ENV !== "production") {
          // Test-injected in-memory codes only. The plain-text legacy `otps` table is never read.
          const legacyRecord: any = memoryOtps.get(cleanEmail) || null;

          if (legacyRecord) {
            const attempts = Number(legacyRecord.attempts || 0);
            if (attempts >= 5) {
              legacyRecord.verified = true;
              return NextResponse.json(
                { error: UNIFORM_AUTH_ERROR, hint: "Maximum OTP attempts exceeded. Please click 'Resend Code'." },
                { status: 401 }
              );
            }

            if (!legacyRecord.verified) {
              const exp = new Date(legacyRecord.expires_at).getTime();
              if (Date.now() <= exp) {
                const pBuf = Buffer.from(providedOtp);
                const eBuf = Buffer.from(legacyRecord.code.toString().trim());
                if (pBuf.length === eBuf.length && crypto.timingSafeEqual(pBuf, eBuf)) {
                  otpVerified = true;
                  matchedLegacyRecord = legacyRecord;
                } else {
                  const nextAttempts = attempts + 1;
                  if (memoryOtps.has(cleanEmail)) {
                    const mem = memoryOtps.get(cleanEmail)!;
                    mem.attempts = nextAttempts;
                    if (nextAttempts >= 5) mem.verified = true;
                  }
                }
              }
            }
          }
        }
      }

      if (!otpVerified) {
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_LOGIN_FAILURE",
          actor: cleanEmail,
          referenceId: String(userRecord.id),
          description: `Failed admin login: invalid OTP code for ${cleanEmail} (${otpErrorHint})`,
          req,
        }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

        return NextResponse.json(
          { error: UNIFORM_AUTH_ERROR, hint: otpErrorHint || "Email OTP code mismatch" },
          { status: 401 }
        );
      }
    }

    // 5. TOTP Enforcement: If admin has enrolled MFA, TOTP code is strictly required
    let mfaRecord: any = null;
    if (sql) {
      const mfaRows = await sql`
        SELECT * FROM user_mfa WHERE user_id::text = ${String(userRecord.id)} AND verified = true LIMIT 1;
      `;
      if (mfaRows && mfaRows.length > 0) {
        mfaRecord = mfaRows[0];
      }
    }
    if (!mfaRecord && process.env.NODE_ENV !== "production") {
      const memMfa = getMemoryMfaStore().get(String(userRecord.id));
      if (memMfa && memMfa.verified) {
        mfaRecord = memMfa;
      }
    }

    if (usedPassword && !mfaRecord) {
      // Without an enrolled authenticator a password alone would be one factor: refuse.
      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_LOGIN_FAILURE",
        actor: cleanEmail,
        referenceId: String(userRecord.id),
        description: `Failed admin login: password used before authenticator enrollment for ${cleanEmail}`,
        req,
      }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));
      return NextResponse.json(
        { error: UNIFORM_AUTH_ERROR, hint: "Sign in with an email code until your authenticator app is set up" },
        { status: 401 }
      );
    }

    if (mfaRecord) {
      if (!providedTotp) {
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_LOGIN_FAILURE",
          actor: cleanEmail,
          referenceId: String(userRecord.id),
          description: `Failed admin login: TOTP required but not provided for ${cleanEmail}`,
          req,
        }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

        return NextResponse.json(
          { error: UNIFORM_AUTH_ERROR, hint: "TOTP Authenticator code required", requiresMfa: true },
          { status: 401 }
        );
      }

      let decryptedSecret = "";
      try {
        decryptedSecret = decryptTotpSecret(
          mfaRecord.totp_secret_encrypted || mfaRecord.totpSecretEncrypted,
          mfaRecord.iv,
          mfaRecord.auth_tag || mfaRecord.authTag
        );
      } catch (decryptErr: any) {
        console.error("Failed to decrypt TOTP secret for admin:", cleanEmail, decryptErr?.message);

        // Security invariant: Never auto-delete user_mfa on decryption failure.
        // Failing closed prevents attackers from wiping MFA to downgrade to single-factor email OTP.
        // Recovery requires an admin-approved reset by a Super Admin.
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_LOGIN_FAILURE",
          actor: cleanEmail,
          referenceId: String(userRecord.id),
          description: `Failed admin login: TOTP secret decryption failed on server for ${cleanEmail}. MFA record preserved. Super-admin reset required.`,
          req,
        }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

        return NextResponse.json(
          { error: UNIFORM_AUTH_ERROR },
          { status: 401 }
        );
      }

      if (mfaRecord) {
        const totpResult = verifyTotpCode({
          code: providedTotp,
          secretBase32: decryptedSecret,
          lastUsedStep: Number(mfaRecord.last_used_step || mfaRecord.lastUsedStep || 0),
          window: 1, // Standard ±30s clock skew tolerance
        });

        let isTotpValid = totpResult.valid;
        const totpStep = totpResult.currentStep;

        // Also check recovery code fallback if TOTP code didn't match
        if (!isTotpValid) {
          const cleanInput = providedTotp.toUpperCase().replace(/\s+/g, "");
          const inputHash = crypto.createHash("sha256").update(cleanInput).digest("hex");
          const recoveryHashes: string[] = mfaRecord.recovery_hashes || mfaRecord.recoveryHashes || [];
          if (recoveryHashes.includes(inputHash)) {
            isTotpValid = true;
            const remainingHashes = recoveryHashes.filter((h: string) => h !== inputHash);
            if (sql) {
              await sql`
                UPDATE user_mfa
                SET recovery_hashes = ${remainingHashes}, updated_at = CURRENT_TIMESTAMP
                WHERE id = ${mfaRecord.id};
              `; // fail closed: if the used code cannot be removed, the login fails (no reusable codes)
            } else {
              mfaRecord.recoveryHashes = remainingHashes;
            }
          }
        }

        if (!isTotpValid) {
          await logAuditEvent({
            category: "security",
            eventType: "ADMIN_LOGIN_FAILURE",
            actor: cleanEmail,
            referenceId: String(userRecord.id),
            description: `Failed admin login: invalid TOTP code for ${cleanEmail}`,
            req,
          }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

          const reasonHint = totpResult.reason?.includes("already been used")
            ? "TOTP code already used. Please wait for next 30s code."
            : "Authenticator code mismatch or clock drift";

          return NextResponse.json({ error: UNIFORM_AUTH_ERROR, hint: reasonHint }, { status: 401 });
        }

        // Record step to prevent TOTP replay
        if (sql && totpStep) {
          await sql`
            UPDATE user_mfa 
            SET last_used_step = ${totpStep}, updated_at = CURRENT_TIMESTAMP
            WHERE id = ${mfaRecord.id};
          `; // fail closed: without the saved step the same code could be replayed
        }
      }
    }

    // 6. Success: Invalidate OTP immediately to ensure single-use
    if (verifiedAuthOtpId) {
      await markAuthOtpVerified(verifiedAuthOtpId);
    }
    if (matchedLegacyRecord) {
      matchedLegacyRecord.verified = true;
    }
    if (memoryOtps.has(cleanEmail)) {
      memoryOtps.get(cleanEmail)!.verified = true;
    }

    if (sql) {
      await sql`
        UPDATE users 
        SET last_login_at = CURRENT_TIMESTAMP 
        WHERE id::text = ${String(userRecord.id)};
      `.catch(() => {});
    }

    const adminRole = userRecord.role;
    const isMfaEnrolled = Boolean(mfaRecord && mfaRecord.verified);
    const adminUser: SessionUser = {
      id: String(userRecord.id),
      full_name: userRecord.full_name || "Admin",
      email: cleanEmail,
      role: adminRole,
      verified: true,
      mfa_enrolled: isMfaEnrolled,
    };

    const sessionToken = await createPersistentSession(adminUser);
    const cookieOpts = getSessionCookieOptions(adminRole);

    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_LOGIN_SUCCESS",
      actor: cleanEmail,
      referenceId: String(userRecord.id),
      description: `Admin login successful for ${cleanEmail} with role ${adminRole} via ${usedPassword ? "password" : "email code"} (MFA Enrolled: ${isMfaEnrolled})`,
      req,
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    const response = NextResponse.json({
      success: true,
      message: isMfaEnrolled
        ? "Admin authentication successful. Clearance granted."
        : "Initial authentication successful. MFA enrollment is required before accessing administrative functions.",
      user: adminUser,
      mfaEnrolled: isMfaEnrolled,
      requiresMfaEnrollment: !isMfaEnrolled,
      redirect: isMfaEnrolled ? "/admin" : "/admin/auth/mfa/setup",
    });

    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, cookieOpts);
    return response;
  } catch (err: any) {
    const errorId = crypto.randomUUID();
    console.error(`[ADMIN LOGIN ERROR - ${errorId}]`, err);
    return NextResponse.json(
      { error: "Authentication service encountered an unexpected error.", request_id: errorId },
      { status: 500 }
    );
  }
}
