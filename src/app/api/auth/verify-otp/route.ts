import { NextResponse } from "next/server";
import crypto from "crypto";
import { sql } from "@/lib/db";
import { createPersistentSession, getSessionCookieOptions } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { isPhoneLoginAvailable } from "@/lib/phoneLogin";
import { normalizeIndianMobile } from "@/lib/sms";
import { verifyAuthOtp, AuthOtpPurpose } from "@/lib/otp";
import { cleanSignupName, createSignupToken } from "@/lib/signupToken";
import { createPasswordSetupToken } from "@/lib/password";

const memoryVerifyOtps = new Map<string, { code: string; expires_at: Date; verified: boolean; attempts: number; id: string }>();
const memoryVerifyUsers = new Map<string, { id: string; email?: string; phone?: string; role: string; full_name: string; verified: boolean }>();

export function getMemoryVerifyOtpStore() {
  return memoryVerifyOtps;
}
export function getMemoryVerifyUsersStore() {
  return memoryVerifyUsers;
}

/**
 * Records the login and, when a guest signs in through the host login with a verified
 * host_auth code, makes the account a host. Without this, anyone who first used Payana
 * as a guest kept a guest session at /host/login and every host API refused them.
 * Only guest -> host: privileged roles never reach this point, and nothing is downgraded.
 */
async function touchLoginAndUpgradeToHost(userRecord: any, requestedRole: "host" | "guest") {
  const currentRole = String(userRecord.role || "").toLowerCase();
  if (requestedRole === "host" && (currentRole === "guest" || currentRole === "")) {
    const rows = await sql!`
      UPDATE users SET role = 'host', last_login_at = CURRENT_TIMESTAMP
      WHERE id = ${userRecord.id} AND (role IS NULL OR LOWER(role) IN ('guest', ''))
      RETURNING *;
    `;
    if (rows.length > 0) return rows[0];
  }
  await sql!`UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ${userRecord.id};`;
  return userRecord;
}

function suspendedResponse() {
  return NextResponse.json(
    {
      error: "This account has been suspended. Please contact support@payana.in.",
      code: "ACCOUNT_SUSPENDED",
    },
    { status: 403 }
  );
}

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    if (!sql && process.env.NODE_ENV !== "test") {
      return NextResponse.json(
        { error: "Authentication service temporarily unavailable. Database connection required." },
        { status: 503 }
      );
    }

    const { identifier, code, role = "guest", name } = await req.json().catch(() => ({}));

    if (!identifier || !code) {
      return NextResponse.json(
        { error: "Identifier and verification code are required." },
        { status: 400 }
      );
    }

    let cleanIdentifier = identifier.trim().toLowerCase();
    const cleanCode = code.toString().trim();
    const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    const isEmail = EMAIL_REGEX.test(cleanIdentifier);

    // Piece D1 Server Enforcement: reject phone OTP verification when phone_login_enabled is false
    // Needs a real SMS sender AND the admin switch (see src/lib/phoneLogin.ts).
    const phoneLoginActive = await isPhoneLoginAvailable();
    if (!isEmail && !phoneLoginActive) {
      return NextResponse.json(
        { error: "Phone sign-in is not available. Please sign in using your email address." },
        { status: 400 }
      );
    }
    if (!isEmail) {
      // Same canonical 10-digit form send-otp stored the code under.
      const mobile = normalizeIndianMobile(cleanIdentifier);
      if (!mobile) {
        return NextResponse.json(
          { error: "Please enter a valid 10-digit Indian mobile number." },
          { status: 400 }
        );
      }
      cleanIdentifier = mobile;
    }

    const safeRole = role === "host" ? "host" : "guest"; // Prevent self-assignment of admin role

    const clientIp = extractClientIp(req);

    // 1. Rate limiting in Postgres rate_limits table (per IP and per identifier)
    const rateLimit = await checkRateLimit({
      key: `verify_otp_${cleanIdentifier}`,
      limit: 10,
      windowSeconds: 900, // 15 minutes
    });

    // Per-IP limit as well, so one address cannot try codes across many emails. Skipped when the
    // IP is unknown (no CF-Connecting-IP): all such requests would share one bucket and one
    // attacker could then lock everyone out.
    const ipLimit =
      clientIp && clientIp !== "unknown"
        ? await checkRateLimit({ key: `verify_otp_ip_${clientIp}`, limit: 30, windowSeconds: 900 })
        : { allowed: true };

    if (!rateLimit.allowed || !ipLimit.allowed) {
      return NextResponse.json(
        {
          error: "Too many failed attempts. Account verification is temporarily locked. Please try again in 15 minutes.",
        },
        { status: 429 }
      );
    }

    // 2. Cryptographically verify OTP from auth_otps table with strict purpose binding
    const otpPurpose: AuthOtpPurpose = safeRole === "host" ? "host_auth" : "guest_auth";
    let isOtpMatch = false;
    let authError = "";
    let isMaxAttempts = false;

    const authOtpResult = await verifyAuthOtp({
      identifier: cleanIdentifier,
      purpose: otpPurpose,
      code: cleanCode,
    });

    if (authOtpResult.success) {
      isOtpMatch = true;
    } else {
      authError = authOtpResult.error || "Invalid or expired verification code.";
      if (authOtpResult.remainingAttempts === 0) {
        isMaxAttempts = true;
      }

      // Test-only fallback if auth_otps had no matching record
      if (!isMaxAttempts) {
        // Test-injected in-memory codes only, never in production. The plain-text legacy
        // `otps` table is never read.
        let records: any[] = [];
        if (process.env.NODE_ENV !== "production") {
          const mem = memoryVerifyOtps.get(cleanIdentifier);
          if (mem) records = [mem];
        }

        if (records && records.length > 0) {
          const otpRecord = records[0];
          const expiresAt = new Date(otpRecord.expires_at).getTime();
          const currentAttempts = Number(otpRecord.attempts || 0);

          if (!otpRecord.verified && Date.now() <= expiresAt && currentAttempts < 5) {
            const providedBuf = Buffer.from(cleanCode);
            const expectedBuf = Buffer.from(otpRecord.code.toString().trim());

            if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
              isOtpMatch = true;
              if (memoryVerifyOtps.has(cleanIdentifier)) {
                memoryVerifyOtps.get(cleanIdentifier)!.verified = true;
              }
            } else {
              const nextAttempts = currentAttempts + 1;
              if (memoryVerifyOtps.has(cleanIdentifier)) {
                const mem = memoryVerifyOtps.get(cleanIdentifier)!;
                mem.attempts = nextAttempts;
                if (nextAttempts >= 5) mem.verified = true;
              }
              if (nextAttempts >= 5) isMaxAttempts = true;
            }
          }
        }
      }
    }

    if (!isOtpMatch) {
      if (isMaxAttempts) {
        return NextResponse.json(
          { error: "Maximum verification attempts exceeded. Code has been invalidated. Please request a new code." },
          { status: 429 }
        );
      }
      return NextResponse.json(
        { error: authError || "Invalid verification code. Please check your code and try again." },
        { status: 400 }
      );
    }

    // 8. Upsert user in database
    const givenName = cleanSignupName(name);
    const resolvedName = givenName || (isEmail ? cleanIdentifier.split("@")[0] : `User ${cleanIdentifier.slice(-4)}`);
    // A new guest without a name is not signed up silently: they proved the email, so they get
    // a short-lived signup token and the page asks for their name (POST /api/auth/complete-signup).
    // Only shown after the code is verified, so it never reveals whether an email has an account.
    const needsSignup = () =>
      NextResponse.json({
        success: true,
        needsSignup: true,
        signupToken: createSignupToken(cleanIdentifier),
        message: "We couldn't find an account for this email. Add your name to finish signing up.",
      });
    const emailVal = isEmail ? cleanIdentifier : null;
    const phoneVal = !isEmail ? cleanIdentifier : null;

    const PRIVILEGED_ROLES = new Set([
      "super_admin",
      "finance",
      "ops_inspector",
      "support",
      "read_only",
      "admin",
      "finance_controller",
      "support_agent",
    ]);

    let userRecord: any;

    // In test/dev environment, check if test seeded this user in memoryVerifyUsers
    if ((process.env.NODE_ENV !== "production" || process.env.VITEST) && memoryVerifyUsers.has(cleanIdentifier)) {
      const existing = memoryVerifyUsers.get(cleanIdentifier)!;
      const existingRole = (existing.role || "").toLowerCase();
      if (PRIVILEGED_ROLES.has(existingRole)) {
        return NextResponse.json(
          { error: "Administrative accounts must authenticate exclusively through /admin/login." },
          { status: 403 }
        );
      }
      if (safeRole === "host" && existingRole === "guest") existing.role = "host";
      userRecord = existing;
    }

    if (!userRecord && sql) {
      try {
        if (emailVal) {
          // Check both users table and admin_team_members table
          const existingUsers = await sql`SELECT * FROM users WHERE email = ${emailVal} LIMIT 1;`;
          if (existingUsers.length > 0) {
            userRecord = existingUsers[0];
            
            // Requirement 1: Guest and host login must NEVER create sessions for privileged roles
            const existingRole = (userRecord.role || "").toLowerCase();
            if (PRIVILEGED_ROLES.has(existingRole)) {
              return NextResponse.json(
                { error: "Administrative accounts must authenticate exclusively through /admin/login." },
                { status: 403 }
              );
            }

            if (String(userRecord.account_status || "ACTIVE").toUpperCase() === "SUSPENDED") {
              return suspendedResponse();
            }
            userRecord = await touchLoginAndUpgradeToHost(userRecord, safeRole);
          } else {
            // Check if email exists in admin_team_members
            try {
              const adminCheck = await sql`SELECT id FROM admin_team_members WHERE email = ${emailVal} LIMIT 1;`;
              if (adminCheck.length > 0) {
                return NextResponse.json(
                  { error: "Administrative accounts must authenticate exclusively through /admin/login." },
                  { status: 403 }
                );
              }
            } catch {}

            if (safeRole === "guest" && !givenName) return needsSignup();

            const inserted = await sql`
              INSERT INTO users (full_name, email, role, verified)
              VALUES (${resolvedName}, ${emailVal}, ${safeRole}, true)
              RETURNING *;
            `;
            userRecord = inserted[0];
          }
        } else if (phoneVal) {
          const existingUsers = await sql`SELECT * FROM users WHERE phone = ${phoneVal} LIMIT 1;`;
          if (existingUsers.length > 0) {
            userRecord = existingUsers[0];
            const existingRole = (userRecord.role || "").toLowerCase();
            if (PRIVILEGED_ROLES.has(existingRole)) {
              return NextResponse.json(
                { error: "Administrative accounts must authenticate exclusively through /admin/login." },
                { status: 403 }
              );
            }
            if (String(userRecord.account_status || "ACTIVE").toUpperCase() === "SUSPENDED") {
              return suspendedResponse();
            }
            userRecord = await touchLoginAndUpgradeToHost(userRecord, safeRole);
          } else {
            const inserted = await sql`
              INSERT INTO users (full_name, phone, role, verified)
              VALUES (${resolvedName}, ${phoneVal}, ${safeRole}, true)
              RETURNING *;
            `;
            userRecord = inserted[0];
          }
        }
      } catch (userDbErr) {
        console.error("User upsert error in verify-otp:", userDbErr);
        return NextResponse.json(
          { error: "Failed to persist user profile. Authentication aborted." },
          { status: 500 }
        );
      }
    } else if (process.env.NODE_ENV === "test") {
      const existing = memoryVerifyUsers.get(cleanIdentifier);
      if (existing) {
        const existingRole = (existing.role || "").toLowerCase();
        if (PRIVILEGED_ROLES.has(existingRole)) {
          return NextResponse.json(
            { error: "Administrative accounts must authenticate exclusively through /admin/login." },
            { status: 403 }
          );
        }
        userRecord = existing;
      } else {
        if (safeRole === "guest" && !givenName && isEmail) return needsSignup();
        userRecord = {
          id: `usr_test_${Date.now()}`,
          full_name: resolvedName,
          email: emailVal,
          phone: phoneVal,
          role: safeRole,
          verified: true,
        };
        memoryVerifyUsers.set(cleanIdentifier, userRecord);
      }
    }

    if (!userRecord || !userRecord.id) {
      return NextResponse.json(
        { error: "Unable to establish verified user identity." },
        { status: 500 }
      );
    }

    // Role is strictly clamped to non-privileged safeRole (guest or host)
    const assignedRole = userRecord.role === "host" ? "host" : "guest";

    const finalUser = {
      id: userRecord.id,
      full_name: userRecord.full_name || resolvedName,
      email: userRecord.email || emailVal,
      phone: userRecord.phone || phoneVal,
      role: assignedRole,
      verified: true,
    };

    // 9. Issue signed session token
    const sessionToken = await createPersistentSession(finalUser);
    const cookieOpts = getSessionCookieOptions(assignedRole);

    const isMobileClient =
      req.headers.get("x-client-platform")?.toLowerCase() === "mobile";

    // The email code proves who they are, so they may set (or reset) a password now.
    const response = NextResponse.json({
      success: true,
      message: "Verification successful. Persistent session established.",
      user: finalUser,
      hasPassword: Boolean(userRecord.password_hash),
      passwordSetupToken: createPasswordSetupToken(String(userRecord.id)),
      ...(isMobileClient ? { token: sessionToken } : {}),
    });

    response.cookies.set({
      name: cookieOpts.name,
      value: sessionToken,
      httpOnly: cookieOpts.httpOnly,
      secure: cookieOpts.secure,
      sameSite: cookieOpts.sameSite,
      maxAge: cookieOpts.maxAge,
      path: cookieOpts.path,
    });

    return response;
  } catch (error: any) {
    const errorId = crypto.randomUUID();
    console.error(`[VERIFY OTP ERROR - ${errorId}]`, error);
    return NextResponse.json(
      { error: "Authentication verification encountered an unexpected error.", request_id: errorId },
      { status: 500 }
    );
  }
}
