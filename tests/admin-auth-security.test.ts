import { describe, it, expect, beforeEach, vi } from "vitest";
import { removeFixtureAdminRows } from "./helpers/fixtureAdmins";
import fs from "fs";
import path from "path";
import { POST as adminLogin, getMemoryAdminUserStore, getMemoryOtpStore } from "@/app/api/admin/auth/login/route";
import { POST as verifyOtpPost, getMemoryVerifyOtpStore, getMemoryVerifyUsersStore } from "@/app/api/auth/verify-otp/route";
import { GET as settingsGet } from "@/app/api/admin/settings/route";
import { PATCH as teamPatch } from "@/app/api/admin/team/route";
import { POST as webhookReplayPost } from "@/app/api/admin/finance/webhooks/route";
import { getMemoryMfaStore, encryptTotpSecret, decryptTotpSecret, generateTotpCode } from "@/lib/totp";
import { getMemoryRateLimits } from "@/lib/rateLimit";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

describe("Admin Authentication Security & Hardening (Requirement 1 & 2)", () => {
  const testAdminEmail = "admin@payana.in";
  const validAdminUser = {
    id: "00000000-0000-0000-0000-000000000001",
    full_name: "Super Administrator",
    email: testAdminEmail,
    role: "super_admin",
    verified: true,
  };

  beforeEach(async () => {
    await removeFixtureAdminRows();
    // Clear all in-memory test registries
    getMemoryAdminUserStore().clear();
    getMemoryOtpStore().clear();
    getMemoryMfaStore().clear();
    getMemoryRateLimits().clear();

    process.env.MFA_ENCRYPTION_KEY = Buffer.from("01234567890123456789012345678901").toString("base64");
    process.env.SESSION_SECRET = "super_secure_test_session_secret_32_characters_minimum";
  });

  it("strictly rejects hardcoded bypass codes and legacy passkeys in ANY NODE_ENV", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      for (const env of ["production", "development", "test"] as const) {
        (process.env as any).NODE_ENV = env;
        getMemoryRateLimits().clear();

        // 1. Attempt legacy passkey
        const req1 = new Request("http://localhost:3000/api/admin/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Host: "localhost:3000",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "sanju87921@gmail.com",
            passkey: "payana@admin2026",
          }),
        });

        const res1 = await adminLogin(req1);
        expect(res1.status).toBe(401);
        const data1 = await res1.json();
        expect(data1.error).toBe("Invalid credentials or authentication code.");

        // 2. Attempt hardcoded test OTP bypasses
        const req2 = new Request("http://localhost:3000/api/admin/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Host: "localhost:3000",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: testAdminEmail,
            otp: "879210",
          }),
        });

        const res2 = await adminLogin(req2);
        expect(res2.status).toBe(401);
        const data2 = await res2.json();
        expect(data2.error).toBe("Invalid credentials or authentication code.");
      }
    } finally {
      (process.env as any).NODE_ENV = originalEnv;
    }
  });

  it("returns uniform error messages (401) on missing user, bad OTP, and bad TOTP", async () => {
    // 1. Non-existent account
    const req1 = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: "nonexistent@payana.in",
        otp: "123456",
      }),
    });

    const res1 = await adminLogin(req1);
    expect(res1.status).toBe(401);
    const data1 = await res1.json();
    expect(data1.error).toBe("Invalid credentials or authentication code.");

    // 2. Existing account with incorrect OTP
    getMemoryAdminUserStore().set(testAdminEmail, validAdminUser);
    getMemoryOtpStore().set(testAdminEmail, {
      id: "otp-1",
      code: "654321",
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
      verified: false,
      attempts: 0,
    });

    const req2 = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: testAdminEmail,
        otp: "111111", // Wrong OTP
      }),
    });

    const res2 = await adminLogin(req2);
    expect(res2.status).toBe(401);
    const data2 = await res2.json();
    expect(data2.error).toBe("Invalid credentials or authentication code.");
  });

  it("requires OTP plus TOTP once enrolled, and succeeds when both are valid", async () => {
    getMemoryAdminUserStore().set(testAdminEmail, validAdminUser);
    getMemoryOtpStore().set(testAdminEmail, {
      id: "otp-2",
      code: "789123",
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
      verified: false,
      attempts: 0,
    });

    // Enroll TOTP secret
    const rawTotpSecret = "JBSWY3DPEHPK3PXP";
    const encryptedSecret = encryptTotpSecret(rawTotpSecret);
    getMemoryMfaStore().set(validAdminUser.id, {
      userId: validAdminUser.id,
      totpSecretEncrypted: encryptedSecret.cipherText,
      iv: encryptedSecret.iv,
      authTag: encryptedSecret.authTag,
      recoveryHashes: [],
      lastUsedStep: 0,
      verified: true,
    });

    // 1. Missing TOTP when enrolled -> 401
    const reqNoTotp = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: testAdminEmail,
        otp: "789123",
      }),
    });

    const resNoTotp = await adminLogin(reqNoTotp);
    expect(resNoTotp.status).toBe(401);
    const dataNoTotp = await resNoTotp.json();
    expect(dataNoTotp.error).toBe("Invalid credentials or authentication code.");

    // 2. Correct OTP + Valid TOTP code -> 200 Success
    const validTotpCode = generateTotpCode(rawTotpSecret);

    const reqValid = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: testAdminEmail,
        otp: "789123",
        totp: validTotpCode,
      }),
    });

    const resValid = await adminLogin(reqValid);
    expect(resValid.status).toBe(200);
    const dataValid = await resValid.json();
    expect(dataValid.success).toBe(true);
    expect(resValid.headers.get("set-cookie")).toContain("payana_session=");
  });

  it("enforces max 5 verify attempts per OTP, then invalidates it", async () => {
    getMemoryAdminUserStore().set(testAdminEmail, validAdminUser);
    const otpRecord = {
      id: "otp-attempts",
      code: "999888",
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
      verified: false,
      attempts: 4, // 4 prior failed attempts
    };
    getMemoryOtpStore().set(testAdminEmail, otpRecord);

    // 5th failed attempt: reaches max 5
    otpRecord.attempts = 5;

    const req = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: testAdminEmail,
        otp: "999888",
      }),
    });

    const res = await adminLogin(req);
    expect(res.status).toBe(401);

    // Assert OTP is marked verified/invalidated
    expect(otpRecord.verified).toBe(true);
  });

  it("rate limits admin login attempts per email and per IP", async () => {
    getMemoryAdminUserStore().set(testAdminEmail, validAdminUser);

    // Simulate 5 prior attempts to exceed limit
    const key = `admin_login_127.0.0.1_${testAdminEmail}`;
    getMemoryRateLimits().set(key, {
      count: 5,
      resetAt: Date.now() + 60000,
    });

    const req = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: testAdminEmail,
        otp: "123456",
      }),
    });

    const res = await adminLogin(req);
    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.error).toContain("Too many login attempts");
  });

  it("normal OTP flow (/api/auth/verify-otp) strictly rejects privileged accounts and never issues privileged sessions", async () => {
    getMemoryVerifyOtpStore().clear();
    getMemoryVerifyUsersStore().clear();

    const adminEmail = "superadmin@payana.in";
    getMemoryVerifyUsersStore().set(adminEmail, {
      id: "usr-admin-priv",
      email: adminEmail,
      role: "super_admin",
      full_name: "Super Admin",
      verified: true,
    });

    getMemoryVerifyOtpStore().set(adminEmail, {
      id: "otp-verify-priv",
      code: "654321",
      expires_at: new Date(Date.now() + 60000),
      verified: false,
      attempts: 0,
    });

    const req = new Request("http://localhost:3000/api/auth/verify-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        identifier: adminEmail,
        code: "654321",
      }),
    });

    const res = await verifyOtpPost(req);
    // Requirement 1: Privileged accounts are strictly refused from normal OTP flow
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toContain("Administrative accounts must authenticate exclusively through /admin/login.");
  });

  it("enforces forced MFA enrollment: unenrolled admins are blocked with 403 until MFA setup is completed", async () => {
    // Unenrolled admin session (mfa_enrolled = false)
    const unenrolledUser = {
      ...validAdminUser,
      mfa_enrolled: false,
    };
    const unenrolledToken = signSessionToken(unenrolledUser);
    getMemorySessionStore().set(unenrolledToken, {
      token: unenrolledToken,
      user_id: unenrolledUser.id,
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: unenrolledUser,
    });

    // Attempting to access an admin route (e.g., /api/admin/settings)
    const req = new Request("http://localhost:3000/api/admin/settings", {
      method: "GET",
      headers: {
        Host: "localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${unenrolledToken}`,
      },
    });

    const res = await settingsGet(req);
    // Requirement 2: Returns 403 "MFA enrollment required"
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("MFA_ENROLLMENT_REQUIRED");
    expect(body.error).toContain("MFA enrollment required");
  });

  it("super admin and finance can never skip MFA enrollment", async () => {
    for (const role of ["super_admin", "finance"]) {
      const unenrolledUser = {
        id: `usr_${role}_test`,
        full_name: `${role} Officer`,
        email: `${role}@payana.in`,
        role,
        verified: true,
        mfa_enrolled: false,
      };
      const token = signSessionToken(unenrolledUser);
      getMemorySessionStore().set(token, {
        token,
        user_id: unenrolledUser.id,
        expires_at: Date.now() + 3600000,
        created_at: Date.now(),
        last_active_at: Date.now(),
        revoked: false,
        user: unenrolledUser,
      });

      const req = new Request("http://localhost:3000/api/admin/settings", {
        method: "GET",
        headers: {
          Host: "localhost:3000",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
      });

      const res = await settingsGet(req);
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.code).toBe("MFA_ENROLLMENT_REQUIRED");
    }
  });

  it("CSRF: /api/admin/finance/webhooks mutation without matching Origin returns 403 (no longer exempt)", async () => {
    const enrolledUser = {
      ...validAdminUser,
      mfa_enrolled: true,
    };
    const token = signSessionToken(enrolledUser);
    getMemorySessionStore().set(token, {
      token,
      user_id: enrolledUser.id,
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: enrolledUser,
    });

    // Request with missing or untrusted Origin
    const req = new Request("http://localhost:3000/api/admin/finance/webhooks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://malicious-origin.com",
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
      body: JSON.stringify({
        event_id: "evt_test_csrf",
      }),
    });

    const res = await webhookReplayPost(req);
    // Requirement 3: CSRF verification fails closed with 403
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toContain("CSRF defense");
  });

  it("deactivating a team member deletes active sessions and blocks future login attempts", async () => {
    const memberEmail = "agent_ops@payana.in";
    const teamUser = {
      id: "usr_agent_deact_1",
      full_name: "Ops Agent",
      email: memberEmail,
      role: "ops_inspector",
      verified: true,
      status: "ACTIVE",
    };
    getMemoryAdminUserStore().set(memberEmail, teamUser);
    const { sql } = await import("@/lib/db");
    await sql`
      INSERT INTO admin_team_members (name, email, admin_role, status)
      VALUES ('Ops Agent', ${memberEmail}, 'ops_inspector', 'ACTIVE')
      ON CONFLICT (email) DO UPDATE SET status = 'ACTIVE';
    `;

    // Active session
    const activeToken = signSessionToken(teamUser);
    getMemorySessionStore().set(activeToken, {
      token: activeToken,
      user_id: teamUser.id,
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: teamUser,
    });

    // Deactivate the member via PATCH /api/admin/team
    const adminSessionToken = signSessionToken({
      ...validAdminUser,
      mfa_enrolled: true,
      step_up_verified_at: Date.now(),
    });
    getMemorySessionStore().set(adminSessionToken, {
      token: adminSessionToken,
      user_id: validAdminUser.id,
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: {
        ...validAdminUser,
        mfa_enrolled: true,
        step_up_verified_at: Date.now(),
      },
    });

    const patchReq = new Request("http://localhost:3000/api/admin/team", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${adminSessionToken}`,
      },
      body: JSON.stringify({
        id: teamUser.id,
        email: memberEmail,
        status: "DEACTIVATED",
      }),
    });

    const patchRes = await teamPatch(patchReq);
    expect(patchRes.status).toBe(200);

    // Assert session was revoked
    expect(getMemorySessionStore().has(activeToken)).toBe(false);

    // Assert subsequent login attempt is strictly rejected
    getMemoryOtpStore().set(memberEmail, {
      id: "otp-deact",
      code: "123456",
      expires_at: new Date(Date.now() + 60000),
      verified: false,
      attempts: 0,
    });

    const loginReq = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: memberEmail,
        otp: "123456",
      }),
    });

    const loginRes = await adminLogin(loginReq);
    expect(loginRes.status).toBe(401);
  });

  it("MFA key rotation round-trip: decrypts with old key, re-encrypts with new key, verifies match", async () => {
    const oldKey = Buffer.from("11111111111111111111111111111111");
    const newKey = Buffer.from("22222222222222222222222222222222");
    const secret = "JBSWY3DPEHPK3PXP";

    // 1. Encrypt with old key v1
    const encryptedV1 = encryptTotpSecret(secret, "v1", oldKey);
    expect(encryptedV1.cipherText.startsWith("v1:")).toBe(true);

    // 2. Decrypt with old key
    const decryptedOld = decryptTotpSecret(encryptedV1.cipherText, encryptedV1.iv, encryptedV1.authTag, oldKey);
    expect(decryptedOld).toBe(secret);

    // 3. Re-encrypt with new key v2
    const encryptedV2 = encryptTotpSecret(decryptedOld, "v2", newKey);
    expect(encryptedV2.cipherText.startsWith("v2:")).toBe(true);

    // 4. Decrypt with new key
    const decryptedNew = decryptTotpSecret(encryptedV2.cipherText, encryptedV2.iv, encryptedV2.authTag, newKey);
    expect(decryptedNew).toBe(secret);
  });

  it("REGRESSION: fails if source contains hardcoded admin passwords, passkeys, or bypasses", () => {
    const srcDir = path.resolve(process.cwd(), "src");
    const forbiddenPatterns = [
      "payana@admin2026",
      "879210",
      "TEST_STEP_UP_PASS",
      "ADMIN_PASSKEY",
    ];

    const violations: string[] = [];

    function scanDirectory(dir: string) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDirectory(fullPath);
        } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          const isConfigValidator = fullPath.endsWith(path.join("src", "lib", "config.ts"));
          const content = fs.readFileSync(fullPath, "utf-8");
          const lines = content.split("\n");

          lines.forEach((line, idx) => {
            const trimmed = line.trim();
            if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;

            for (const pattern of forbiddenPatterns) {
              if (line.includes(pattern)) {
                if (isConfigValidator && pattern === "ADMIN_PASSKEY") {
                  // Whitelist the forbidden check in config.ts
                  continue;
                }
                violations.push(`${fullPath}:${idx + 1}: Found forbidden pattern '${pattern}' -> ${trimmed}`);
              }
            }
          });
        }
      }
    }

    scanDirectory(srcDir);
    expect(violations).toEqual([]);
  });

  it("REGRESSION: fails if admin login form HTML contains credentials or prefilled secrets", () => {
    const loginPagePath = path.resolve(process.cwd(), "src/app/admin/login/page.tsx");
    expect(fs.existsSync(loginPagePath)).toBe(true);

    const content = fs.readFileSync(loginPagePath, "utf-8");

    // Must not contain prefilled emails, passkeys, or helper credentials
    expect(content).not.toContain("sanju87921");
    expect(content).not.toContain("payana@admin2026");
    expect(content).not.toContain("1-Click Login");
    expect(content).not.toContain("Admin Profile:");
    expect(content).not.toContain("Quick Credentials");
    expect(content).not.toContain("passkey");
    expect(content).not.toContain("Passkey");

    // Must initialize inputs to clean empty strings
    expect(content).toContain('const [email, setEmail] = useState("");');
    expect(content).toContain('const [otp, setOtp] = useState("");');
    expect(content).toContain('const [totp, setTotp] = useState("");');
  });

  it("REGRESSION: fails if any code path creates an admin session without OTP + TOTP verification", async () => {
    // 1. Calling /api/admin/auth/login without OTP fails
    getMemoryAdminUserStore().set(testAdminEmail, validAdminUser);
    const reqNoOtp = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ email: testAdminEmail }),
    });
    const resNoOtp = await adminLogin(reqNoOtp);
    expect(resNoOtp.status).toBe(401);
    expect(resNoOtp.headers.get("set-cookie")).toBeNull();

    // 2. Calling with bogus/passkey parameter fails without valid OTP
    const reqPasskey = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ email: testAdminEmail, passkey: "arbitrary_passkey" }),
    });
    const resPasskey = await adminLogin(reqPasskey);
    expect(resPasskey.status).toBe(401);
    expect(resPasskey.headers.get("set-cookie")).toBeNull();

    // 3. There is no dev/demo login in ANY environment: dev_login is ignored even with every
    //    former staging flag switched on, and the route source has no such path.
    const origNodeEnv = process.env.NODE_ENV;
    const origAppEnv = process.env.APP_ENV;
    const origAllowDev = process.env.ALLOW_DEV_LOGIN;
    try {
      for (const nodeEnv of ["production", "test"]) {
        (process.env as any).NODE_ENV = nodeEnv;
        process.env.APP_ENV = "staging";
        process.env.ALLOW_DEV_LOGIN = "1";
        const reqDev = new Request("http://localhost:3000/api/admin/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Host: "localhost:3000",
            Origin: "http://localhost:3000",
            "cf-connecting-ip": `10.77.0.${nodeEnv === "production" ? 1 : 2}`,
          },
          body: JSON.stringify({ email: testAdminEmail, dev_login: true }),
        });
        const resDev = await adminLogin(reqDev);
        expect(resDev.status).toBe(401);
        expect(resDev.headers.get("set-cookie")).toBeNull();
      }
    } finally {
      (process.env as any).NODE_ENV = origNodeEnv;
      process.env.APP_ENV = origAppEnv;
      process.env.ALLOW_DEV_LOGIN = origAllowDev;
    }
    const loginSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/admin/auth/login/route.ts"), "utf-8");
    expect(loginSrc).not.toMatch(/dev_login|ALLOW_DEV_LOGIN/);

    // 4. Admin login when unenrolled in MFA NEVER receives mfa_enrolled=true
    getMemoryRateLimits().clear();
    getMemoryOtpStore().set(testAdminEmail, {
      id: "otp-unenrolled",
      code: "123456",
      expires_at: new Date(Date.now() + 600000),
      verified: false,
      attempts: 0,
    });
    getMemoryMfaStore().delete(validAdminUser.id);

    const reqUnenrolled = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ email: testAdminEmail, otp: "123456" }),
    });
    const resUnenrolled = await adminLogin(reqUnenrolled);
    expect(resUnenrolled.status).toBe(200);
    const dataUnenrolled = await resUnenrolled.json();
    expect(dataUnenrolled.mfaEnrolled).toBe(false);
    expect(dataUnenrolled.requiresMfaEnrollment).toBe(true);
    expect(dataUnenrolled.user.mfa_enrolled).toBe(false);
    expect(dataUnenrolled.redirect).toBe("/admin/auth/mfa/setup");

    // 5. Admin login when enrolled in MFA requires TOTP and fails if TOTP is omitted or invalid
    getMemoryRateLimits().clear();
    const rawTotpSecret = "JBSWY3DPEHPK3PXP";
    const encryptedSecret = encryptTotpSecret(rawTotpSecret);
    getMemoryMfaStore().set(validAdminUser.id, {
      userId: validAdminUser.id,
      totpSecretEncrypted: encryptedSecret.cipherText,
      iv: encryptedSecret.iv,
      authTag: encryptedSecret.authTag,
      recoveryHashes: [],
      lastUsedStep: 0,
      verified: true,
    });
    getMemoryOtpStore().set(testAdminEmail, {
      id: "otp-enrolled",
      code: "654321",
      expires_at: new Date(Date.now() + 600000),
      verified: false,
      attempts: 0,
    });

    const reqEnrolledNoTotp = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ email: testAdminEmail, otp: "654321" }),
    });
    const resEnrolledNoTotp = await adminLogin(reqEnrolledNoTotp);
    expect(resEnrolledNoTotp.status).toBe(401);
    const enrolledNoTotpData = await resEnrolledNoTotp.json();
    expect(enrolledNoTotpData.requiresMfa).toBe(true);
    expect(resEnrolledNoTotp.headers.get("set-cookie")).toBeNull();
  });

  it("verifies scripts/enroll-admin-mfa.ts and scripts/reset-admin-mfa.ts security mandates (Item 4)", () => {
    const enrollPath = path.resolve(process.cwd(), "scripts/enroll-admin-mfa.ts");
    const resetPath = path.resolve(process.cwd(), "scripts/reset-admin-mfa.ts");

    expect(fs.existsSync(enrollPath)).toBe(true);
    expect(fs.existsSync(resetPath)).toBe(true);

    const enrollContent = fs.readFileSync(enrollPath, "utf8");
    const resetContent = fs.readFileSync(resetPath, "utf8");

    // 1. Both use owner DB URL from env
    expect(enrollContent).toContain("process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL");
    expect(resetContent).toContain("process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL");

    // 2. Reset script revokes sessions and logs audit entry
    expect(resetContent).toContain("UPDATE sessions");
    expect(resetContent).toContain("ADMIN_MFA_RESET");
    expect(resetContent).toContain("revoked = true");

    // 3. Enroll script writes audit entry and encrypts with MFA_ENCRYPTION_KEY
    expect(enrollContent).toContain("ADMIN_MFA_ENROLLED_CLI");
    expect(enrollContent).toContain("generateTotpEnrollment");

    // 4. Neither script dumps secrets unconditionally to stdout
    expect(enrollContent).toContain("Raw TOTP secret and recovery codes were NOT printed to stdout");
  });
});
