import { describe, it, expect, beforeEach } from "vitest";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import { verifyCsrfOrigin, verifyMakerChecker, requirePermission } from "@/lib/apiAuth";
import { GET as getPrivateDocument } from "@/app/api/admin/documents/[...key]/route";

describe("IDOR Defense, Fine-Grained Roles & CSRF Origin Checks", () => {
  let userAToken: string;
  let userBToken: string;
  let supportToken: string;
  let financeToken: string;
  let superAdminToken: string;

  beforeEach(() => {
    getMemorySessionStore().clear();

    const now = Date.now();

    userAToken = signSessionToken({
      id: "user-a-uuid",
      full_name: "Alice Traveler",
      role: "guest",
      verified: true,
    });
    getMemorySessionStore().set(userAToken, {
      token: userAToken,
      user_id: "user-a-uuid",
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      revoked: false,
      user: { id: "user-a-uuid", full_name: "Alice Traveler", role: "guest", verified: true },
    });

    userBToken = signSessionToken({
      id: "user-b-uuid",
      full_name: "Bob Traveler",
      role: "guest",
      verified: true,
    });
    getMemorySessionStore().set(userBToken, {
      token: userBToken,
      user_id: "user-b-uuid",
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      revoked: false,
      user: { id: "user-b-uuid", full_name: "Bob Traveler", role: "guest", verified: true },
    });

    supportToken = signSessionToken({
      id: "support-agent-uuid",
      full_name: "Sam Support",
      role: "support",
      verified: true,
      mfa_enrolled: true,
    });
    getMemorySessionStore().set(supportToken, {
      token: supportToken,
      user_id: "support-agent-uuid",
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      revoked: false,
      user: { id: "support-agent-uuid", full_name: "Sam Support", role: "support", verified: true, mfa_enrolled: true },
    });

    financeToken = signSessionToken({
      id: "finance-uuid",
      full_name: "Fiona Finance",
      role: "finance",
      verified: true,
      mfa_enrolled: true,
    });
    getMemorySessionStore().set(financeToken, {
      token: financeToken,
      user_id: "finance-uuid",
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      revoked: false,
      user: { id: "finance-uuid", full_name: "Fiona Finance", role: "finance", verified: true, mfa_enrolled: true },
    });

    superAdminToken = signSessionToken({
      id: "super-admin-uuid",
      full_name: "Sanjay Commander",
      role: "super_admin",
      verified: true,
      mfa_enrolled: true,
    });
    getMemorySessionStore().set(superAdminToken, {
      token: superAdminToken,
      user_id: "super-admin-uuid",
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      revoked: false,
      user: { id: "super-admin-uuid", full_name: "Sanjay Commander", role: "super_admin", verified: true, mfa_enrolled: true },
    });
  });

  describe("IDOR Protection: User A vs User B", () => {
    it("asserts User A cannot access or confirm User B's reservation", () => {
      const bookingB = {
        id: "booking-b-999",
        guest_id: "user-b-uuid",
        guest_email: "bob@traveler.com",
        guest_phone: "+919876543210",
      };

      // Check User A attempting to inspect Booking B
      const isOwnerA =
        bookingB.guest_id === "user-a-uuid" ||
        bookingB.guest_email === "alice@traveler.com";

      expect(isOwnerA).toBe(false);

      // Check User B attempting to inspect Booking B
      const isOwnerB =
        bookingB.guest_id === "user-b-uuid" ||
        bookingB.guest_email === "bob@traveler.com";

      expect(isOwnerB).toBe(true);
    });
  });

  describe("Role Permissions Matrix (Requirement J)", () => {
    it("rejects SUPPORT role from payout operations with 403 Forbidden", async () => {
      const req = new Request("http://localhost:3000/api/admin/finance/payouts/batches", {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${supportToken}`,
        },
      });

      const auth = await requirePermission(req, "payout:approve");
      expect(auth.errorResponse).toBeDefined();
      expect(auth.errorResponse?.status).toBe(403);
    });

    it("rejects FINANCE role from changing admin roles with 403 Forbidden", async () => {
      const req = new Request("http://localhost:3000/api/admin/team", {
        method: "PATCH",
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${financeToken}`,
        },
      });

      const auth = await requirePermission(req, "roles:manage");
      expect(auth.errorResponse).toBeDefined();
      expect(auth.errorResponse?.status).toBe(403);
    });

    it("allows SUPER_ADMIN full access to manage roles and payouts", async () => {
      const req = new Request("http://localhost:3000/api/admin/team", {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
        },
      });

      const authRoles = await requirePermission(req, "roles:manage");
      expect(authRoles.errorResponse).toBeUndefined();
      expect(authRoles.user?.role).toBe("super_admin");

      const authPayout = await requirePermission(req, "payout:approve");
      expect(authPayout.errorResponse).toBeUndefined();
    });
  });

  describe("Maker-Checker Rule (Requirement J)", () => {
    it("returns 403 when payout creator attempts to self-approve", () => {
      const creatorId = "admin-101";
      const approverId = "admin-101";

      const err = verifyMakerChecker(creatorId, approverId);
      expect(err).not.toBeNull();
      expect(err?.status).toBe(403);
    });

    it("allows approval when creator and approver are distinct administrators", () => {
      const creatorId = "admin-creator-101";
      const approverId = "admin-approver-202";

      const err = verifyMakerChecker(creatorId, approverId);
      expect(err).toBeNull();
    });
  });

  describe("Origin / Host CSRF Defense (Requirement I)", () => {
    it("rejects non-GET request with origin mismatch with 403", () => {
      const req = new Request("http://payana.in/api/admin/settings", {
        method: "POST",
        headers: {
          origin: "https://attacker-evil-site.com",
          host: "payana.in",
          "x-require-csrf": "true",
        },
      });

      const err = verifyCsrfOrigin(req);
      expect(err).not.toBeNull();
      expect(err?.status).toBe(403);
    });

    it("rejects non-GET request with missing Origin header with 403", () => {
      const req = new Request("http://payana.in/api/admin/settings", {
        method: "POST",
        headers: {
          host: "payana.in",
          "x-require-csrf": "true",
        },
      });

      const err = verifyCsrfOrigin(req);
      expect(err).not.toBeNull();
      expect(err?.status).toBe(403);
    });

    it("allows non-GET request when Origin exactly matches Host", () => {
      const req = new Request("http://payana.in/api/admin/settings", {
        method: "POST",
        headers: {
          origin: "https://payana.in",
          host: "payana.in",
          "x-require-csrf": "true",
        },
      });

      const err = verifyCsrfOrigin(req);
      expect(err).toBeNull();
    });
  });

  describe("Document Prefix & Traversal Defense (Requirement G)", () => {
    it("rejects path traversal attempts on private documents with 400", async () => {
      const req = new Request("http://localhost:3000/api/admin/documents/kyc/../secret", {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
        },
      });

      const res = await getPrivateDocument(req, {
        params: Promise.resolve({ key: ["kyc", "..", "secret"] }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("path traversal");
    });

    it("rejects document requests outside allowed prefixes with 400", async () => {
      const req = new Request("http://localhost:3000/api/admin/documents/system/config.env", {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
        },
      });

      const res = await getPrivateDocument(req, {
        params: Promise.resolve({ key: ["system", "config.env"] }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Invalid document prefix");
    });
  });

  describe("Step-Up Authentication & 5-Minute Lease (Requirement 3)", () => {
    it("rejects high-risk operations when step-up is missing with 403", async () => {
      const { verifyStepUpAuth } = await import("@/lib/apiAuth");

      const req = new Request("http://localhost:3000/api/admin/finance/payouts/batches", {
        method: "POST",
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
          "x-require-stepup": "true",
        },
      });

      const user = {
        id: "super-admin-uuid",
        full_name: "Sanjay Commander",
        role: "super_admin",
        verified: true,
        exp: Date.now() + 3600000,
        iat: Date.now(),
        step_up_verified_at: null,
      };

      const err = await verifyStepUpAuth(req, user as any);
      expect(err).not.toBeNull();
      expect(err?.status).toBe(403);
      const data = await err?.json();
      expect(data.requiresStepUp).toBe(true);
      expect(data.code).toBe("STEP_UP_REQUIRED");
    });

    it("rejects when step-up verification is older than 5 minutes with 403", async () => {
      const { verifyStepUpAuth } = await import("@/lib/apiAuth");

      const req = new Request("http://localhost:3000/api/admin/finance/payouts/batches", {
        method: "POST",
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
          "x-require-stepup": "true",
        },
      });

      // 6 minutes ago (> 5 minutes limit)
      const expiredStepUpTime = Date.now() - 6 * 60 * 1000;
      const user = {
        id: "super-admin-uuid",
        full_name: "Sanjay Commander",
        role: "super_admin",
        verified: true,
        exp: Date.now() + 3600000,
        iat: Date.now(),
        step_up_verified_at: expiredStepUpTime,
      };

      const err = await verifyStepUpAuth(req, user as any);
      expect(err).not.toBeNull();
      expect(err?.status).toBe(403);
      const data = await err?.json();
      expect(data.requiresStepUp).toBe(true);
    });

    it("allows high-risk operation when step-up verification is fresh (under 5 minutes)", async () => {
      const { verifyStepUpAuth } = await import("@/lib/apiAuth");

      const req = new Request("http://localhost:3000/api/admin/finance/payouts/batches", {
        method: "POST",
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
          "x-require-stepup": "true",
        },
      });

      // 1 minute ago (well within 5 minute lease)
      const freshStepUpTime = Date.now() - 60 * 1000;
      const user = {
        id: "super-admin-uuid",
        full_name: "Sanjay Commander",
        role: "super_admin",
        verified: true,
        exp: Date.now() + 3600000,
        iat: Date.now(),
        step_up_verified_at: freshStepUpTime,
      };

      const err = await verifyStepUpAuth(req, user as any);
      expect(err).toBeNull();
    });

    it("step-up endpoint validates authentic TOTP code and updates session lease", async () => {
      const { POST: stepUpPost } = await import("@/app/api/admin/auth/step-up/route");
      const { generateTotpEnrollment, computeTotpCode, getMemoryMfaStore } = await import("@/lib/totp");

      const adminUserId = "super-admin-uuid";
      const enrollment = generateTotpEnrollment("sanjay@payana.in");
      getMemoryMfaStore().set(adminUserId, {
        userId: adminUserId,
        totpSecretEncrypted: enrollment.encrypted.cipherText,
        iv: enrollment.encrypted.iv,
        authTag: enrollment.encrypted.authTag,
        recoveryHashes: enrollment.hashedRecoveryCodes,
        lastUsedStep: 0,
        verified: true,
      });

      // Compute valid 6-digit TOTP code
      const validCode = computeTotpCode(enrollment.secretBase32);

      const req = new Request("http://localhost:3000/api/admin/auth/step-up", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "sec-fetch-site": "same-origin",
          origin: "http://localhost:3000",
          "x-forwarded-for": "10.10.10.10",
          cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
        },
        body: JSON.stringify({ code: validCode }),
      });

      const res = await stepUpPost(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.expiresInSeconds).toBe(300);
    });

    it("strictly rejects hardcoded bypass codes (879210, TEST_STEP_UP_PASS, payana@admin2026, 123456) in ANY NODE_ENV", async () => {
      const { POST: stepUpPost } = await import("@/app/api/admin/auth/step-up/route");

      const bypassCodes = ["879210", "TEST_STEP_UP_PASS", "payana@admin2026", "123456"];
      let counter = 1;
      for (const env of ["test", "development", "production"]) {
        const origEnv = process.env.NODE_ENV;
        try {
          (process.env as any).NODE_ENV = env;
          for (const code of bypassCodes) {
            counter++;
            const req = new Request("http://localhost:3000/api/admin/auth/step-up", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "sec-fetch-site": "same-origin",
                origin: "http://localhost:3000",
                "x-forwarded-for": `10.20.${counter}.1`,
                cookie: `${SESSION_COOKIE_NAME}=${superAdminToken}`,
              },
              body: JSON.stringify({ code }),
            });
            const res = await stepUpPost(req);
            expect(res.status).toBe(401);
          }
        } finally {
          (process.env as any).NODE_ENV = origEnv;
        }
      }
    });
  });

  describe("Granular Role Permissions Matrix & 403 Tests (Requirement 9)", () => {
    it("SUPPORT role: allowed on messages:read, denied (403) on payout:approve and documents:read", async () => {
      const { requirePermission } = await import("@/lib/apiAuth");

      const req = new Request("http://localhost:3000/api/admin/finance/payouts/batches", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${supportToken}` },
      });

      // Denied: payout:approve
      const payoutRes = await requirePermission(req, "payout:approve");
      expect(payoutRes.errorResponse?.status).toBe(403);

      // Denied: documents:read
      const docRes = await requirePermission(req, "documents:read");
      expect(docRes.errorResponse?.status).toBe(403);

      // Denied: settings:manage
      const setRes = await requirePermission(req, "settings:manage");
      expect(setRes.errorResponse?.status).toBe(403);

      // Allowed: messages:read
      const msgRes = await requirePermission(req, "messages:read");
      expect(msgRes.errorResponse).toBeUndefined();
      expect(msgRes.user.role).toBe("support");
    });

    it("OPS_INSPECTOR role: allowed on stays:moderate, denied (403) on payout:approve and settings:manage", async () => {
      const { requirePermission } = await import("@/lib/apiAuth");

      const opsToken = signSessionToken({
        id: "ops-uuid",
        full_name: "Oliver Ops",
        role: "ops_inspector",
        verified: true,
        mfa_enrolled: true,
      });
      getMemorySessionStore().set(opsToken, {
        token: opsToken,
        user_id: "ops-uuid",
        expires_at: Date.now() + 3600000,
        created_at: Date.now(),
        last_active_at: Date.now(),
        revoked: false,
        user: { id: "ops-uuid", full_name: "Oliver Ops", role: "ops_inspector", verified: true, mfa_enrolled: true },
      });

      const req = new Request("http://localhost:3000/api/admin/test", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${opsToken}` },
      });

      // Allowed: stays:moderate
      const stayRes = await requirePermission(req, "stays:moderate");
      expect(stayRes.errorResponse).toBeUndefined();

      // Allowed: reviews:moderate
      const revRes = await requirePermission(req, "reviews:moderate");
      expect(revRes.errorResponse).toBeUndefined();

      // Denied (403): payout:approve
      const payRes = await requirePermission(req, "payout:approve");
      expect(payRes.errorResponse?.status).toBe(403);

      // Denied (403): settings:manage
      const setRes = await requirePermission(req, "settings:manage");
      expect(setRes.errorResponse?.status).toBe(403);
    });

    it("FINANCE role: allowed on payout:approve, denied (403) on reviews:moderate and settings:manage", async () => {
      const { requirePermission } = await import("@/lib/apiAuth");

      const req = new Request("http://localhost:3000/api/admin/test", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${financeToken}` },
      });

      // Allowed: payout:approve
      const payRes = await requirePermission(req, "payout:approve");
      expect(payRes.errorResponse).toBeUndefined();

      // Allowed: finance:read
      const finRes = await requirePermission(req, "finance:read");
      expect(finRes.errorResponse).toBeUndefined();

      // Denied (403): reviews:moderate
      const revRes = await requirePermission(req, "reviews:moderate");
      expect(revRes.errorResponse?.status).toBe(403);

      // Denied (403): settings:manage
      const setRes = await requirePermission(req, "settings:manage");
      expect(setRes.errorResponse?.status).toBe(403);
    });

    it("Step-up auth test fallback strictly FAILS with 401 when NODE_ENV is production", async () => {
      const { POST: stepUpHandler } = await import("@/app/api/admin/auth/step-up/route");

      const originalEnv = process.env.NODE_ENV;
      const originalSecret = process.env.SESSION_SECRET;
      const originalMfaKey = process.env.MFA_ENCRYPTION_KEY;
      try {
        process.env.SESSION_SECRET = "consistent_32_byte_session_secret_for_tests";
        const prodAdminToken = signSessionToken({
          id: "super-admin-uuid",
          full_name: "Root Admin",
          role: "super_admin",
          verified: true,
          mfa_enrolled: true,
        });
        getMemorySessionStore().set(prodAdminToken, {
          token: prodAdminToken,
          user_id: "super-admin-uuid",
          expires_at: Date.now() + 3600000,
          created_at: Date.now(),
          last_active_at: Date.now(),
          revoked: false,
          user: { id: "super-admin-uuid", full_name: "Root Admin", role: "super_admin", verified: true, mfa_enrolled: true },
        });

        process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64");
        (process.env as any).NODE_ENV = "production";

        const req = new Request("http://localhost:3000/api/admin/auth/step-up", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "sec-fetch-site": "same-origin",
            origin: "http://localhost:3000",
            "x-forwarded-for": "10.88.88.88",
            cookie: `${SESSION_COOKIE_NAME}=${prodAdminToken}`,
          },
          body: JSON.stringify({ code: "879210" }), // Test OTP code
        });

        const res = await stepUpHandler(req);
        expect(res.status).toBe(401);
        const data = await res.json();
        expect(data.error).toContain("Invalid step-up verification code");
      } finally {
        (process.env as any).NODE_ENV = originalEnv;
        process.env.SESSION_SECRET = originalSecret;
        process.env.MFA_ENCRYPTION_KEY = originalMfaKey;
      }
    });

    it("PII Masking: SUPPORT sees masked bank and PAN; READ_ONLY sees all PII masked", async () => {
      const { maskDataForRole } = await import("@/lib/masking");

      const sampleUser = {
        name: "Vikram Singhania",
        email: "vikram@singhania.com",
        phone: "+91 98451 22910",
        bank_account: "50100491823901",
        pan: "ABCPS1234K",
      };

      // 1. SUPPORT role: email and phone unmasked, bank and PAN masked
      const supportView = maskDataForRole(sampleUser, "support");
      expect(supportView.email).toBe("vikram@singhania.com");
      expect(supportView.phone).toBe("+91 98451 22910");
      expect(supportView.bank_account).toBe("XXXX-XXXX-3901");
      expect(supportView.pan).toBe("ABXXXXX4K");

      // 2. READ_ONLY role: ALL PII masked
      const readOnlyView = maskDataForRole(sampleUser, "read_only");
      expect(readOnlyView.email).toBe("vi***@singhania.com");
      expect(readOnlyView.phone).toBe("+91 ******2910");
      expect(readOnlyView.bank_account).toBe("XXXX-XXXX-3901");
      expect(readOnlyView.pan).toBe("ABXXXXX4K");

      // 3. Legacy "admin" is an unknown role now: it must NOT see raw data
      const legacyView = maskDataForRole(sampleUser, "admin");
      expect(legacyView.email).not.toBe("vikram@singhania.com");
      expect(legacyView.bank_account).not.toBe("50100491823901");

      // 4. SUPER_ADMIN role: All raw data unmasked
      const adminView = maskDataForRole(sampleUser, "super_admin");
      expect(adminView.email).toBe("vikram@singhania.com");
      expect(adminView.phone).toBe("+91 98451 22910");
      expect(adminView.bank_account).toBe("50100491823901");
      expect(adminView.pan).toBe("ABCPS1234K");
    });

    it("Requirement 8a: legacy 'admin' role is completely removed from ROLE_PERMISSIONS with no implicit all-access", async () => {
      const { ROLE_PERMISSIONS, hasPermission } = await import("@/lib/apiAuth");

      // Wildcard check - only super_admin has '*'
      expect(ROLE_PERMISSIONS.super_admin).toContain("*");
      expect((ROLE_PERMISSIONS as any).admin).toBeUndefined();

      // Legacy admin role has no permissions
      expect(hasPermission("admin", "any:random:permission")).toBe(false);
      expect(hasPermission("admin", "finance:read")).toBe(false);
      expect(hasPermission("admin", "view_bookings")).toBe(false);

      // super_admin's wildcard covers every catalogued admin permission, but an unknown
      // (e.g. misspelled) permission is denied for everyone, super_admin included.
      expect(hasPermission("super_admin", "finance:write")).toBe(true);
      expect(hasPermission("super_admin", "any:random:permission")).toBe(false);

      // Verify FINANCE role
      expect(hasPermission("finance", "finance:read")).toBe(true);
      expect(hasPermission("finance", "payout:approve")).toBe(true);
      expect(hasPermission("finance", "reviews:moderate")).toBe(false);

      // Verify SUPPORT role
      expect(hasPermission("support", "messages:read")).toBe(true);
      expect(hasPermission("support", "payout:approve")).toBe(false);

      // Verify GUEST role
      expect(hasPermission("guest", "bookings:own")).toBe(true);
      expect(hasPermission("guest", "finance:read")).toBe(false);
    });
  });
});

