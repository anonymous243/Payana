import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { validateProductionConfig } from "@/lib/config";
import { createErrorResponse } from "@/lib/errors";
import { getSessionSecret } from "@/lib/auth";
import { getMfaEncryptionKey } from "@/lib/totp";
import { getMemoryRateLimits, checkRateLimit } from "@/lib/rateLimit";
import { POST as postQuote } from "@/app/api/stays/[id]/quote/route";
import { GET as getAvailability } from "@/app/api/stays/[id]/availability/route";
import { POST as postBooking } from "@/app/api/bookings/route";
import { POST as postCreateOrder } from "@/app/api/payments/create-order/route";

describe("Production Configuration Hardening & Error Sanitization (Requirements 3, 5, 6)", () => {
  it("refuses to start in production when SESSION_SECRET is missing or under 32 characters", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalSecret = process.env.SESSION_SECRET;

    try {
      (process.env as any).NODE_ENV = "production";
      process.env.SESSION_SECRET = "too_short_secret";

      expect(() => validateProductionConfig()).toThrow(/SESSION_SECRET must be configured with at least 32 characters/);
      expect(() => getSessionSecret()).toThrow(/SESSION_SECRET must be at least 32 characters/);
    } finally {
      (process.env as any).NODE_ENV = originalEnv;
      process.env.SESSION_SECRET = originalSecret;
    }
  });

  it("refuses to start in production when MFA_ENCRYPTION_KEY is missing or not 32 bytes", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalKey = process.env.MFA_ENCRYPTION_KEY;

    try {
      (process.env as any).NODE_ENV = "production";
      process.env.SESSION_SECRET = "valid_long_session_secret_32_characters_ok";
      process.env.MFA_ENCRYPTION_KEY = Buffer.from("short").toString("base64"); // 5 bytes

      expect(() => validateProductionConfig()).toThrow(/MFA_ENCRYPTION_KEY must decode to exactly 32 bytes/);
      expect(() => getMfaEncryptionKey()).toThrow(/MFA_ENCRYPTION_KEY must be exactly 32 bytes/);
    } finally {
      (process.env as any).NODE_ENV = originalEnv;
      process.env.MFA_ENCRYPTION_KEY = originalKey;
    }
  });

  it("refuses to start in production when CRON_SECRET is missing or under 16 characters", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalCron = process.env.CRON_SECRET;

    try {
      (process.env as any).NODE_ENV = "production";
      process.env.SESSION_SECRET = "valid_long_session_secret_32_characters_ok";
      process.env.MFA_ENCRYPTION_KEY = Buffer.from("01234567890123456789012345678901").toString("base64");
      process.env.CRON_SECRET = "short";

      expect(() => validateProductionConfig()).toThrow(/CRON_SECRET must be configured with at least 16 characters/);
    } finally {
      (process.env as any).NODE_ENV = originalEnv;
      process.env.CRON_SECRET = originalCron;
    }
  });

  it("refuses to start in production when RAZORPAY credentials are missing or demo fallbacks", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalKeyId = process.env.RAZORPAY_KEY_ID;
    const originalNextKeyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const originalSecret = process.env.RAZORPAY_KEY_SECRET;
    const originalWebhook = process.env.RAZORPAY_WEBHOOK_SECRET;

    try {
      (process.env as any).NODE_ENV = "production";
      process.env.SESSION_SECRET = "valid_long_session_secret_32_characters_ok";
      process.env.MFA_ENCRYPTION_KEY = Buffer.from("01234567890123456789012345678901").toString("base64");
      process.env.CRON_SECRET = "production_cron_secret_123456";

      delete process.env.RAZORPAY_KEY_ID;
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = "rzp_test_payanaDemoKey";
      process.env.RAZORPAY_KEY_SECRET = "payanaDemoSecret";
      process.env.RAZORPAY_WEBHOOK_SECRET = "payanaWebhookSecret";

      expect(() => validateProductionConfig()).toThrow(/RAZORPAY_KEY_ID must be configured with valid production credentials/);
    } finally {
      (process.env as any).NODE_ENV = originalEnv;
      process.env.RAZORPAY_KEY_ID = originalKeyId;
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = originalNextKeyId;
      process.env.RAZORPAY_KEY_SECRET = originalSecret;
      process.env.RAZORPAY_WEBHOOK_SECRET = originalWebhook;
    }
  });

  it("refuses to start in production if ALLOW_DEV_LOGIN, ADMIN_PASSKEY or any bypass env var is set", () => {
    const originalEnv = process.env.NODE_ENV;
    const originalSecret = process.env.SESSION_SECRET;
    const originalMfa = process.env.MFA_ENCRYPTION_KEY;
    const originalCron = process.env.CRON_SECRET;
    const originalRzp = process.env.RAZORPAY_KEY_ID;
    const originalRzpSec = process.env.RAZORPAY_KEY_SECRET;
    const originalRzpWeb = process.env.RAZORPAY_WEBHOOK_SECRET;

    try {
      (process.env as any).NODE_ENV = "production";
      process.env.SESSION_SECRET = "valid_long_session_secret_32_characters_ok";
      process.env.MFA_ENCRYPTION_KEY = Buffer.from("01234567890123456789012345678901").toString("base64");
      process.env.CRON_SECRET = "production_cron_secret_123456";
      process.env.RAZORPAY_KEY_ID = "rzp_live_realKey123456";
      process.env.RAZORPAY_KEY_SECRET = "realSecret1234567890";
      process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_realWebhookSecret123456";

      const forbiddenVars = [
        "ALLOW_DEV_LOGIN",
        "ADMIN_PASSKEY",
        "ADMIN_PASSWORD",
        "BYPASS_ADMIN_AUTH",
        "DEV_ADMIN_LOGIN",
        "ALLOW_ADMIN_BYPASS",
        "ADMIN_EMAILS",
        "ADMIN_BYPASS",
        "RAZORPAYX_KEY_ID",
        "RAZORPAYX_KEY_SECRET",
      ];

      for (const v of forbiddenVars) {
        process.env[v] = "1";
        expect(() => validateProductionConfig()).toThrow(
          new RegExp(`Forbidden environment variable detected in production: ${v}`)
        );
        delete process.env[v];
      }
    } finally {
      (process.env as any).NODE_ENV = originalEnv;
      process.env.SESSION_SECRET = originalSecret;
      process.env.MFA_ENCRYPTION_KEY = originalMfa;
      process.env.CRON_SECRET = originalCron;
      process.env.RAZORPAY_KEY_ID = originalRzp;
      process.env.RAZORPAY_KEY_SECRET = originalRzpSec;
      process.env.RAZORPAY_WEBHOOK_SECRET = originalRzpWeb;
    }
  });

  it("createErrorResponse strips stack traces and internal error messages from client responses", async () => {
    const internalSensitiveError = new Error("FATAL SQL ERROR: SELECT * FROM users WHERE password_hash = '123' at /srv/app/db.ts:42");
    
    const res = createErrorResponse(500, "An internal server error occurred while processing your request.", internalSensitiveError);
    expect(res.status).toBe(500);

    const body = await res.json();
    // 1. Returns sanitized generic message
    expect(body.error).toBe("An internal server error occurred while processing your request.");
    // 2. Contains UUID request_id
    expect(body.request_id).toBeDefined();
    expect(body.request_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    // 3. ZERO internal leak of database queries, stack traces, or raw error messages
    expect(JSON.stringify(body)).not.toContain("FATAL SQL ERROR");
    expect(JSON.stringify(body)).not.toContain("password_hash");
    expect(JSON.stringify(body)).not.toContain("db.ts");
    expect(body.stack).toBeUndefined();
  });

  it("enforces rate limits on /api/stays/[id]/quote, availability, bookings, and create-order", async () => {
    getMemoryRateLimits().clear();

    // 1. Quote rate limit
    getMemoryRateLimits().set("rate_quote_127.0.0.1", { count: 60, resetAt: Date.now() + 60000 });
    const quoteReq = new Request("http://localhost:3000/api/stays/stay-1/quote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ checkIn: "2026-12-01", checkOut: "2026-12-03", guests: 2 }),
    });
    const quoteRes = await postQuote(quoteReq, { params: Promise.resolve({ id: "stay-1" }) });
    expect(quoteRes.status).toBe(429);
    const quoteData = await quoteRes.json();
    expect(quoteData.error).toContain("Too many quote requests");

    // 2. Availability rate limit
    getMemoryRateLimits().set("rate_avail_127.0.0.1", { count: 60, resetAt: Date.now() + 60000 });
    const availReq = new Request("http://localhost:3000/api/stays/stay-1/availability?checkIn=2026-12-01&checkOut=2026-12-03");
    const availRes = await getAvailability(availReq, { params: Promise.resolve({ id: "stay-1" }) });
    expect(availRes.status).toBe(429);
    const availData = await availRes.json();
    expect(availData.error).toContain("Too many availability requests");

    // 3. Bookings create rate limit
    const { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } = await import("@/lib/auth");
    const testUser = { id: "user-rate-uuid-1", full_name: "Rate Limit User", role: "guest", verified: true };
    const userToken = signSessionToken(testUser);
    getMemorySessionStore().set(userToken, {
      token: userToken,
      user_id: testUser.id,
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: testUser,
    });

    getMemoryRateLimits().set(`rate_booking_post_${testUser.id}_127.0.0.1`, { count: 15, resetAt: Date.now() + 60000 });
    const bookReq = new Request("http://localhost:3000/api/bookings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${userToken}`,
      },
      body: JSON.stringify({}),
    });
    const bookRes = await postBooking(bookReq);
    expect(bookRes.status).toBe(429);
    const bookData = await bookRes.json();
    expect(bookData.error).toContain("Too many reservation attempts");

    // 4. Create Order rate limit
    getMemoryRateLimits().set("rate_create_order_127.0.0.1", { count: 15, resetAt: Date.now() + 60000 });
    const orderReq = new Request("http://localhost:3000/api/payments/create-order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({}),
    });
    const orderRes = await postCreateOrder(orderReq);
    expect(orderRes.status).toBe(429);
    const orderData = await orderRes.json();
    expect(orderData.error).toContain("Too many payment order attempts");
  });

  it("scans all src/app/api route files to assert zero responses leak error.message, err.message, or stack traces", () => {
    const apiDir = path.resolve(process.cwd(), "src/app/api");
    const violations: string[] = [];

    function scanDir(dir: string) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(fullPath);
        } else if (entry.name.endsWith(".ts")) {
          const content = fs.readFileSync(fullPath, "utf-8");
          const lines = content.split("\n");
          lines.forEach((line, idx) => {
            if (
              (line.includes("error: err.message") ||
                line.includes("error: error.message") ||
                line.includes("error: err?.message") ||
                line.includes("error: error?.message") ||
                line.includes("stack: err.stack") ||
                line.includes("stack: error.stack")) &&
              !line.trim().startsWith("//") &&
              !line.trim().startsWith("*")
            ) {
              violations.push(`${fullPath}:${idx + 1}: ${line.trim()}`);
            }
          });
        }
      }
    }

    scanDir(apiDir);
    expect(violations).toEqual([]);
  });

  it("rate limiter fails closed in production when database is unavailable (never in-memory)", async () => {
    const origEnv = process.env.NODE_ENV;
    const origFail = process.env.TEST_FAIL_CLOSED;
    try {
      (process.env as any).NODE_ENV = "production";
      process.env.TEST_FAIL_CLOSED = "1";
      await expect(checkRateLimit({ key: "prod_fail_closed_test" })).rejects.toThrow(
        /Rate limiting service unavailable/
      );
    } finally {
      (process.env as any).NODE_ENV = origEnv;
      process.env.TEST_FAIL_CLOSED = origFail;
    }
  });
});
