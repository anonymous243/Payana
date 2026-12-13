import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { POST as sendOtpPost } from "@/app/api/auth/send-otp/route";
import { POST as verifyOtpPost, getMemoryVerifyOtpStore, getMemoryVerifyUsersStore } from "@/app/api/auth/verify-otp/route";
import { POST as settingsPost } from "@/app/api/admin/settings/route";
import { getPlatformSettings, updatePlatformSettings, setInMemorySettings, resetInMemorySettings, isPhoneLoginEnabled } from "@/lib/settings/store";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import { sql } from "@/lib/db";

describe("Piece D1: Dual-Path Phone Login Feature Flag & Security Invariants", () => {
  const superAdminUser = {
    id: "00000000-0000-0000-0000-000000000001",
    full_name: "Super Administrator",
    email: "superadmin@payana.in",
    role: "super_admin",
    verified: true,
    mfa_enrolled: true,
  };

  let validAdminCookie: string;
  let consoleSpy: any;

  beforeEach(() => {
    resetInMemorySettings();
    clearMemoryAuditLogs();
    getMemorySessionStore().clear();
    getMemoryVerifyOtpStore().clear();
    getMemoryVerifyUsersStore().clear();

    const now = Date.now();
    const token = signSessionToken({
      ...superAdminUser,
      step_up_verified_at: now,
    });
    getMemorySessionStore().set(token, {
      token,
      user_id: superAdminUser.id,
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      step_up_verified_at: now,
      revoked: false,
      user: {
        ...superAdminUser,
        step_up_verified_at: now,
      },
    });
    validAdminCookie = `${SESSION_COOKIE_NAME}=${token}`;

    consoleSpy = {
      log: vi.spyOn(console, "log"),
      info: vi.spyOn(console, "info"),
      debug: vi.spyOn(console, "debug"),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. phone_login_enabled defaults to false", async () => {
    const settings = await getPlatformSettings();
    expect(settings.phone_login_enabled).toBe(false);
    expect(await isPhoneLoginEnabled()).toBe(false);
  });

  it("2. POST /api/auth/send-otp strictly rejects phone numbers when flag is false with generic error and ZERO side effects", async () => {
    const candidatePhones = ["+919999900001", "+919999900002", "+91 99999 00003"];

    for (const phone of candidatePhones) {
      const cleanPhone = phone.trim().toLowerCase();
      let initialCount = 0;
      if (sql) {
        const rows = await sql`SELECT count(*) FROM otps WHERE identifier = ${cleanPhone};`;
        initialCount = Number(rows[0]?.count || 0);
      }

      const req = new Request("http://localhost:3000/api/auth/send-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({ identifier: phone }),
      });

      const res = await sendOtpPost(req);
      expect(res.status).toBe(400);

      const body = await res.json();
      expect(body.error).toBe("Phone sign-in is not available. Please sign in using your email address.");

      // Check DB side effects if sql is connected
      if (sql) {
        const rows = await sql`SELECT count(*) FROM otps WHERE identifier = ${cleanPhone};`;
        expect(Number(rows[0]?.count || 0)).toBe(initialCount);
      }

      // Assert zero console leaks of numbers or OTP codes
      for (const call of consoleSpy.log.mock.calls) {
        const loggedText = call.join(" ");
        expect(loggedText).not.toContain(phone);
        expect(loggedText).not.toMatch(/\b\d{6}\b/);
      }
    }
  });

  it("3. POST /api/auth/verify-otp strictly rejects phone numbers when flag is false with generic error and ZERO side effects", async () => {
    const candidatePhones = ["+919999900001", "+919999900002", "+919999900003"];

    for (const phone of candidatePhones) {
      const cleanPhone = phone.trim().toLowerCase();
      let initialCount = 0;
      if (sql) {
        const rows = await sql`SELECT count(*) FROM users WHERE phone = ${cleanPhone};`;
        initialCount = Number(rows[0]?.count || 0);
      }

      const req = new Request("http://localhost:3000/api/auth/verify-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          identifier: phone,
          code: "123456",
        }),
      });

      const res = await verifyOtpPost(req);
      expect(res.status).toBe(400);

      const body = await res.json();
      expect(body.error).toBe("Phone sign-in is not available. Please sign in using your email address.");

      // Check DB side effects if sql is connected
      if (sql) {
        const rows = await sql`SELECT count(*) FROM users WHERE phone = ${cleanPhone};`;
        expect(Number(rows[0]?.count || 0)).toBe(initialCount);
      }
    }
  });

  it("4. POST /api/admin/settings strictly REFUSES toggling phone_login_enabled to true (gated until Piece D2)", async () => {
    const req = new Request("http://localhost:3000/api/admin/settings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        phone_login_enabled: true,
      }),
    });

    const res = await settingsPost(req);
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error).toBe(
      "Phone authentication cannot be enabled: SMS provider (MSG91) is not configured or validated. Provider implementation scheduled for Piece D2."
    );

    // Verify security audit log entry
    const auditLog = getMemoryAuditLogs().find((l) => l.eventType === "PHONE_LOGIN_ENABLE_REFUSED");
    expect(auditLog).toBeDefined();
    expect(auditLog?.category).toBe("settings");
    expect(auditLog?.actor).toBe(superAdminUser.email);

    // Ensure settings remained false
    expect(await isPhoneLoginEnabled()).toBe(false);
  });

  it("5. Allows valid email addresses to request and receive OTPs normally", async () => {
    const validEmail = "traveler@example.com";
    const req = new Request("http://localhost:3000/api/auth/send-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ identifier: validEmail }),
    });

    const res = await sendOtpPost(req);
    // 200 or 503 depending on sql connection, but NEVER 400 'Phone sign-in is not available'
    expect(res.status).not.toBe(400);
    const body = await res.json();
    expect(body.error).not.toBe("Phone sign-in is not available. Please sign in using your email address.");
  });
});
