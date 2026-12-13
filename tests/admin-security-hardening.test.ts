import { describe, it, expect, beforeEach } from "vitest";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { sql } from "@/lib/db";
import {
  signSessionToken,
  SESSION_COOKIE_NAME,
  getMemorySessionStore,
  ADMIN_HOST_ABSOLUTE_DURATION_MS,
  ADMIN_HOST_IDLE_TIMEOUT_MS,
} from "@/lib/auth";
import { GET as couponsGet } from "@/app/api/coupons/route";
import { GET as usersGet } from "@/app/api/admin/users/route";
import { PATCH as propertyStatusPatch } from "@/app/api/admin/properties/[id]/status/route";
import { GET as teamGet, PATCH as teamPatch } from "@/app/api/admin/team/route";
import { GET as settingsGet, POST as settingsPost } from "@/app/api/admin/settings/route";
import { GET as taxSlabsGet } from "@/app/api/admin/tax/slabs/route";
import { GET as healthGet } from "@/app/api/admin/health/route";
import { POST as markPaidPost } from "@/app/api/admin/finance/payouts/[id]/mark-paid/route";
import { POST as adminLoginPost, getMemoryAdminUserStore } from "@/app/api/admin/auth/login/route";
import { getMemoryMfaStore } from "@/lib/totp";
import { createAuthOtp, resetMemoryAuthOtpStore } from "@/lib/otp";
import { createNewSlabsVersion } from "@/lib/pricing/gst";
import { requirePermission, requireSuperAdmin } from "@/lib/apiAuth";

describe("Admin Security Hardening & Audit Verification", () => {
  const superAdmin = {
    id: "00000000-0000-0000-0000-000000000001",
    full_name: "Super Administrator",
    email: "superadmin@payana.in",
    role: "super_admin",
    verified: true,
    mfa_enrolled: true,
  };

  const supportUser = {
    id: "00000000-0000-0000-0000-000000000002",
    full_name: "Support Staff",
    email: "support@payana.in",
    role: "support",
    verified: true,
    mfa_enrolled: true,
  };

  const guestUser = {
    id: "00000000-0000-0000-0000-000000000003",
    full_name: "Guest User",
    email: "guest@example.com",
    role: "guest",
    verified: true,
    mfa_enrolled: false,
  };

  let superAdminCookie: string;
  let supportCookie: string;
  let guestCookie: string;

  beforeEach(() => {
    clearMemoryAuditLogs();
    getMemoryAdminUserStore().clear();
    resetMemoryAuthOtpStore();
    getMemoryMfaStore().clear();
    getMemorySessionStore().clear();

    process.env.SESSION_SECRET = "test_super_secure_session_secret_32_characters_minimum";
    process.env.MFA_ENCRYPTION_KEY = Buffer.from("01234567890123456789012345678901").toString("base64");

    const now = Date.now();
    const createSession = (user: any) => {
      const token = signSessionToken({
        ...user,
        exp: now + 8 * 60 * 60 * 1000,
        iat: now,
      });
      getMemorySessionStore().set(token, {
        token,
        user_id: user.id,
        created_at: now,
        last_active_at: now,
        expires_at: now + 8 * 60 * 60 * 1000,
        step_up_verified_at: now,
        revoked: false,
        user: { ...user, exp: now + 8 * 60 * 60 * 1000, iat: now },
      });
      return `${SESSION_COOKIE_NAME}=${token}`;
    };

    superAdminCookie = createSession(superAdmin);
    supportCookie = createSession(supportUser);
    guestCookie = createSession(guestUser);
  });

  // 1. Session Durations
  describe("1. Session Durations (8h Absolute / 30m Idle)", () => {
    it("restores admin/host session timeouts to 8 hours absolute and 30 minutes idle", () => {
      expect(ADMIN_HOST_ABSOLUTE_DURATION_MS).toBe(8 * 60 * 60 * 1000);
      expect(ADMIN_HOST_IDLE_TIMEOUT_MS).toBe(30 * 60 * 1000);
    });
  });

  // 2. GET /api/coupons Admin Only
  describe("2. GET /api/coupons Access Control", () => {
    it("strictly rejects unauthenticated public requests with 401", async () => {
      const req = new Request("http://localhost:3000/api/coupons", { method: "GET" });
      const res = await couponsGet(req);
      expect(res.status).toBe(401);
    });

    it("rejects guest users with 403 Forbidden", async () => {
      const req = new Request("http://localhost:3000/api/coupons", {
        method: "GET",
        headers: { cookie: guestCookie },
      });
      const res = await couponsGet(req);
      expect(res.status).toBe(403);
    });

    it("allows administrators to fetch all coupons", async () => {
      const req = new Request("http://localhost:3000/api/coupons", {
        method: "GET",
        headers: { cookie: superAdminCookie },
      });
      const res = await couponsGet(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(Array.isArray(data.coupons)).toBe(true);
    });
  });

  // 3. Seed Users in Production
  describe("3. Seed Users Exclusion in Production", () => {
    it("does not append mock SEED_USERS when APP_ENV and NODE_ENV are production", async () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevAppEnv = process.env.APP_ENV;
      try {
        process.env.NODE_ENV = "production";
        process.env.APP_ENV = "production";

        const req = new Request("http://localhost:3000/api/admin/users", {
          method: "GET",
          headers: { cookie: superAdminCookie },
        });
        const res = await usersGet(req);
        expect(res.status).toBe(200);
        const data = await res.json();
        const hasRadhikaSeed = data.users.some(
          (u: any) => u.email === "radhika.vikram@heritagehampi.com"
        );
        expect(hasRadhikaSeed).toBe(false);
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
        process.env.APP_ENV = prevAppEnv;
      }
    });
  });

  // 4. PERMISSION_DENIED Security Audit Logging
  describe("4. PERMISSION_DENIED Security Audit Logging", () => {
    it("logs a PERMISSION_DENIED event when a user lacks required permission", async () => {
      const req = new Request("http://localhost:3000/api/admin/settings", {
        method: "GET",
        headers: { cookie: supportCookie, origin: "http://localhost:3000" },
      });
      const auth = await requirePermission(req, "settings:manage");
      expect(auth.errorResponse?.status).toBe(403);

      const auditLogs = getMemoryAuditLogs();
      const deniedEvent = auditLogs.find((l) => l.eventType === "PERMISSION_DENIED");
      expect(deniedEvent).toBeDefined();
      expect(deniedEvent?.category).toBe("security");
      expect(deniedEvent?.metadata?.requiredPermission).toBe("settings:manage");
      expect(deniedEvent?.metadata?.userRole).toBe("support");
    });

    it("logs a PERMISSION_DENIED event when non-superadmin attempts superadmin clearance", async () => {
      const req = new Request("http://localhost:3000/api/admin/team", {
        method: "POST",
        headers: { cookie: supportCookie, origin: "http://localhost:3000" },
      });
      const auth = await requireSuperAdmin(req);
      expect(auth.errorResponse?.status).toBe(403);

      const auditLogs = getMemoryAuditLogs();
      const deniedEvent = auditLogs.find(
        (l) => l.eventType === "PERMISSION_DENIED" && l.metadata?.requiredRole === "super_admin"
      );
      expect(deniedEvent).toBeDefined();
      expect(deniedEvent?.metadata?.userRole).toBe("support");
    });
  });

  // 5. Named Permissions on GET Routes
  describe("5. Named Permissions on Admin GET Routes", () => {
    it("GET /api/admin/team requires team:read", async () => {
      const req = new Request("http://localhost:3000/api/admin/team", {
        method: "GET",
        headers: { cookie: supportCookie },
      });
      const res = await teamGet(req);
      expect(res.status).toBe(403);
    });

    it("GET /api/admin/settings requires settings:read", async () => {
      const req = new Request("http://localhost:3000/api/admin/settings", {
        method: "GET",
        headers: { cookie: supportCookie },
      });
      const res = await settingsGet(req);
      expect(res.status).toBe(403);
    });

    it("GET /api/admin/tax/slabs requires tax:read", async () => {
      const req = new Request("http://localhost:3000/api/admin/tax/slabs", {
        method: "GET",
        headers: { cookie: supportCookie },
      });
      const res = await taxSlabsGet(req);
      expect(res.status).toBe(403);
    });

    it("super_admin has wildcard clearance for team, settings, tax, and health", async () => {
      const teamReq = new Request("http://localhost:3000/api/admin/team", {
        method: "GET",
        headers: { cookie: superAdminCookie },
      });
      const teamRes = await teamGet(teamReq);
      expect(teamRes.status).toBe(200);

      const settingsReq = new Request("http://localhost:3000/api/admin/settings", {
        method: "GET",
        headers: { cookie: superAdminCookie },
      });
      const settingsRes = await settingsGet(settingsReq);
      expect(settingsRes.status).toBe(200);

      const taxReq = new Request("http://localhost:3000/api/admin/tax/slabs", {
        method: "GET",
        headers: { cookie: superAdminCookie },
      });
      const taxRes = await taxSlabsGet(taxReq);
      expect(taxRes.status).toBe(200);
    });
  });

  // 6. Before / After Audit Logging
  describe("6. Audit Log Before/After State Captures", () => {
    it("property status update logs before and after state", async () => {
      const [prop] = await sql`INSERT INTO properties (title, status) VALUES ('Audit test stay', 'PENDING_REVIEW') RETURNING id::text AS id`;
      const req = new Request(`http://localhost:3000/api/admin/properties/${prop.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          origin: "http://localhost:3000",
          cookie: superAdminCookie,
        },
        body: JSON.stringify({ status: "Active", adminNotes: "Approved verified heritage stay", otherListingsChecked: true }),
      });
      const res = await propertyStatusPatch(req, { params: Promise.resolve({ id: prop.id }) });
      expect(res.status).toBe(200);

      const auditLogs = getMemoryAuditLogs();
      const statusLog = auditLogs.find((l) => l.eventType === "PROPERTY_STATUS_UPDATED");
      expect(statusLog).toBeDefined();
      expect(statusLog?.metadata?.after?.status).toBe("Active");
      expect(statusLog?.metadata?.propertyId).toBe(prop.id);
      expect(statusLog?.metadata?.before?.status).toBe("PENDING_REVIEW");
    });

    it("team role update logs before and after states", async () => {
      // The member must really exist: updates to unknown members now return 404 instead of "success".
      await sql`
        INSERT INTO admin_team_members (name, email, admin_role, status)
        VALUES ('Support Agent', 'support@payana.in', 'support', 'ACTIVE')
        ON CONFLICT (email) DO UPDATE SET status = 'ACTIVE';
      `;
      const req = new Request("http://localhost:3000/api/admin/team", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          origin: "http://localhost:3000",
          cookie: superAdminCookie,
        },
        body: JSON.stringify({ id: "support@payana.in", admin_role: "FINANCE_CONTROLLER" }),
      });
      const res = await teamPatch(req);
      expect(res.status).toBe(200);

      const auditLogs = getMemoryAuditLogs();
      const roleLog = auditLogs.find((l) => l.eventType === "ADMIN_ROLE_UPDATED");
      expect(roleLog).toBeDefined();
      expect(roleLog?.metadata?.before).toBeDefined();
      expect(roleLog?.metadata?.after?.role).toBe("FINANCE_CONTROLLER");
    });

    it("platform settings update logs before and after values", async () => {
      const req = new Request("http://localhost:3000/api/admin/settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: "http://localhost:3000",
          cookie: superAdminCookie,
        },
        body: JSON.stringify({
          hostFeeRate: 0.05,
          guestFeeRate: 0.07,
          broadcastActive: false,
        }),
      });
      const res = await settingsPost(req);
      expect(res.status).toBe(200);

      const auditLogs = getMemoryAuditLogs();
      const settingsLog = auditLogs.find((l) => l.eventType === "PLATFORM_SETTINGS_UPDATED");
      expect(settingsLog).toBeDefined();
      expect(settingsLog?.metadata?.before).toBeDefined();
      expect(settingsLog?.metadata?.after?.hostFeeRate).toBe(0.05);
      expect(settingsLog?.metadata?.after?.guestFeeRate).toBe(0.07);
    });

    it("GST slab versioning logs before and after slabs", async () => {
      const newSlabs = [
        {
          slab_name: "Nil",
          min_paise: 0,
          max_paise: 100000,
          rate_bps: 0,
          itc_allowed: false,
        },
        {
          slab_name: "Standard Slabs",
          min_paise: 100001,
          max_paise: null,
          rate_bps: 1200,
          itc_allowed: true,
        },
      ];
      const created = await createNewSlabsVersion({
        slabs: newSlabs,
        actorEmail: "superadmin@payana.in",
      });

      try {
        const auditLogs = getMemoryAuditLogs();
        const slabLog = auditLogs.find((l) => l.eventType === "GST_SLABS_VERSION_CREATED");
        expect(slabLog).toBeDefined();
        expect(slabLog?.metadata?.before).toBeDefined();
        expect(slabLog?.metadata?.after).toBeDefined();
        expect(slabLog?.metadata?.after.length).toBe(2);
      } finally {
        // This version becomes the ACTIVE slab set in a real test database; remove it so later
        // test files (gst-slabs) see the seeded slabs regardless of file order.
        const ids = created.map((s) => s.id).filter(Boolean);
        if (sql && ids.length > 0) {
          await sql`DELETE FROM gst_slabs WHERE id = ANY(${ids}::uuid[]);`;
        }
      }
    });
  });

  // 7. Payout UTR validation (full PAID lifecycle is covered on real PostgreSQL in payout-lifecycle.test.ts)
  describe("7. Payout UTR Validation", () => {
    it("refuses to mark a payout paid with a malformed UTR (400) and writes no PAID audit entry", async () => {
      for (const badUtr of ["", "SHORT1", "HAS SPACE 123456", "UTR-WITH-DASH-1234", "A".repeat(23)]) {
        const req = new Request("http://localhost:3000/api/admin/finance/payouts/00000000-0000-4000-8000-000000000001/mark-paid", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: "http://localhost:3000",
            cookie: superAdminCookie,
          },
          body: JSON.stringify({ utr: badUtr }),
        });
        const res = await markPaidPost(req, { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000001" }) });
        expect(res.status).toBe(400);
        const data = await res.json();
        expect(data.code).toBe("INVALID_UTR");
      }
      expect(getMemoryAuditLogs().some((l) => l.eventType === "PAYOUT_MARKED_PAID")).toBe(false);
    });
  });

  // 8. MFA Decryption Failure Security (No Auto-Deletion)
  describe("8. MFA Decryption Failure Security (Fail Closed)", () => {
    it("strictly preserves user_mfa record and returns 401 when decryption fails, refusing auto-reset", async () => {
      const adminId = "00000000-0000-0000-0000-000000000099";
      const adminEmail = "corrupted-mfa@payana.in";

      // Register admin in memory store
      getMemoryAdminUserStore().set(adminEmail, {
        id: adminId,
        email: adminEmail,
        name: "Test Admin",
        role: "super_admin",
        admin_role: "super_admin",
        status: "ACTIVE",
      });

      // Register un-decryptable MFA record (corrupted cipher)
      getMemoryMfaStore().set(adminId, {
        userId: adminId,
        totpSecretEncrypted: "corrupted_bad_hex_cipher_data_cannot_decrypt",
        iv: "1234567890123456",
        authTag: "1234567890123456",
        recoveryHashes: [],
        lastUsedStep: 0,
        verified: true,
      });

      // Seed valid email OTP via unified createAuthOtp
      const otpRecord = await createAuthOtp({
        identifier: adminEmail,
        purpose: "admin_login",
        expiryMinutes: 10,
      });

      const req = new Request("http://localhost:3000/api/admin/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: adminEmail,
          otp: otpRecord.code,
          totp: "123456",
        }),
      });

      const res = await adminLoginPost(req);
      // Must fail closed with 401
      expect(res.status).toBe(401);

      // Invariant: Must NOT delete the MFA record
      const mfaRecordStillExists = getMemoryMfaStore().has(adminId);
      expect(mfaRecordStillExists).toBe(true);

      // Invariant: Must log ADMIN_LOGIN_FAILURE audit event noting server decryption failure
      const auditLogs = getMemoryAuditLogs();
      const failureLog = auditLogs.find((l) => l.eventType === "ADMIN_LOGIN_FAILURE");
      expect(failureLog).toBeDefined();
      expect(failureLog?.description).toContain("TOTP secret decryption failed on server");
    });
  });
});
