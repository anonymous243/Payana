import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  getAppEnv,
  isProduction,
  isStaging,
  isDevelopment,
  validateProductionConfig,
  validateStagingConfig,
  verifyStagingDatabaseTarget,
} from "@/lib/config";
import { filterStagingEmailRecipient } from "@/lib/resend";
import { POST as adminLoginPost } from "@/app/api/admin/auth/login/route";
import { validateStagingAdminEmail } from "../scripts/seed-staging";

describe("Piece F: Staging Environment Architecture & Security Invariants", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe("APP_ENV Resolution & Graceful Deprecation Warning", () => {
    it("resolves valid APP_ENV values correctly", () => {
      process.env.APP_ENV = "staging";
      expect(getAppEnv()).toBe("staging");
      expect(isStaging()).toBe(true);
      expect(isProduction()).toBe(false);

      process.env.APP_ENV = "production";
      expect(getAppEnv()).toBe("production");
      expect(isProduction()).toBe(true);
      expect(isStaging()).toBe(false);

      process.env.APP_ENV = "development";
      expect(getAppEnv()).toBe("development");
      expect(isDevelopment()).toBe(true);
    });

    it("falls back to NODE_ENV when APP_ENV is unset and logs loud deprecation warning in production", () => {
      delete process.env.APP_ENV;
      process.env.NODE_ENV = "production";
      delete process.env.NEXT_PHASE;

      const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const resolved = getAppEnv();
      expect(resolved).toBe("production");
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining("[DEPRECATION / CONFIG WARNING] APP_ENV is unset!")
      );

      consoleWarnSpy.mockRestore();
    });
  });

  describe("Configuration Validation Invariants", () => {
    const validBaseConfig = {
      SESSION_SECRET: "A_VERY_SECURE_SESSION_SECRET_OF_AT_LEAST_32_CHARS!",
      MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
      PII_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString("base64"),
      HASH_SALT: "A_LONG_AND_SECURE_HASH_SALT_VAL",
      CRON_SECRET: "A_LONG_CRON_SECRET_STRING_32_CHARS",
      RAZORPAY_KEY_ID: "rzp_test_SampleTestKey123",
      RAZORPAY_KEY_SECRET: "ValidSecret12345678",
      RAZORPAY_WEBHOOK_SECRET: "ValidWebhookSecret123",
    };

    it("allows production to boot with rzp_test_ keys with a loud warning (still in test mode)", () => {
      process.env = {
        ...originalEnv,
        ...validBaseConfig,
        APP_ENV: "production",
        NODE_ENV: "production",
        RAZORPAY_KEY_ID: "rzp_test_ValidTestKey",
      };
      delete process.env.NEXT_PHASE;

      const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      expect(() => validateProductionConfig()).not.toThrow();
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining("RAZORPAY_KEY_ID is in TEST MODE")
      );

      consoleWarnSpy.mockRestore();
    });

    it("refuses to activate live Razorpay credentials in production without LIVE_PAYMENTS_ENABLED", () => {
      process.env = {
        ...originalEnv,
        ...validBaseConfig,
        APP_ENV: "production",
        NODE_ENV: "production",
        RAZORPAY_KEY_ID: "rzp_live_ProductionKey123",
        // LIVE_PAYMENTS_ENABLED intentionally omitted
      };
      delete process.env.NEXT_PHASE;

      expect(() => validateProductionConfig()).toThrowError(
        /LIVE_PAYMENTS_ENABLED must be set to '1' or 'true' before live Razorpay credentials/
      );
    });

    it("boots cleanly in production with rzp_live_ keys when LIVE_PAYMENTS_ENABLED is set", () => {
      process.env = {
        ...originalEnv,
        ...validBaseConfig,
        APP_ENV: "production",
        NODE_ENV: "production",
        RAZORPAY_KEY_ID: "rzp_live_ProductionKey123",
        LIVE_PAYMENTS_ENABLED: "1",
      };
      delete process.env.NEXT_PHASE;

      expect(() => validateProductionConfig()).not.toThrow();
    });

    it("refuses to boot in production if ALLOW_DEV_LOGIN or dev flags are set", () => {
      process.env = {
        ...originalEnv,
        ...validBaseConfig,
        APP_ENV: "production",
        NODE_ENV: "production",
        ALLOW_DEV_LOGIN: "1",
      };
      delete process.env.NEXT_PHASE;

      expect(() => validateProductionConfig()).toThrowError(
        /Forbidden environment variable detected in production: ALLOW_DEV_LOGIN/
      );
    });

    it("requires STAGING_DB_HOST in staging and verifies positive match against DATABASE_URL", () => {
      process.env = {
        ...originalEnv,
        APP_ENV: "staging",
        RAZORPAY_KEY_ID: "rzp_test_ValidStagingKey",
        DATABASE_URL: "postgres://postgres:secret@staging-db.internal:5432/railway",
        STAGING_DB_HOST: "staging-db.internal:5432/railway",
      };

      expect(() => validateStagingConfig()).not.toThrow();

      const verification = verifyStagingDatabaseTarget(
        process.env.DATABASE_URL!,
        process.env.STAGING_DB_HOST!
      );
      expect(verification.valid).toBe(true);
    });

    it("refuses to start staging if STAGING_DB_HOST does not match DATABASE_URL exactly", () => {
      process.env = {
        ...originalEnv,
        APP_ENV: "staging",
        RAZORPAY_KEY_ID: "rzp_test_ValidStagingKey",
        DATABASE_URL: "postgres://postgres:secret@wrong-host.internal:5432/railway",
        STAGING_DB_HOST: "staging-db.internal:5432/railway",
      };

      expect(() => validateStagingConfig()).toThrowError(
        /DATABASE_URL target does not match STAGING_DB_HOST/
      );
    });

    it("refuses to start staging if live Razorpay credentials are used", () => {
      process.env = {
        ...originalEnv,
        APP_ENV: "staging",
        RAZORPAY_KEY_ID: "rzp_live_AccidentalProdKey",
        DATABASE_URL: "postgres://postgres:secret@staging-db.internal:5432/railway",
        STAGING_DB_HOST: "staging-db.internal:5432/railway",
      };

      expect(() => validateStagingConfig()).toThrowError(
        /Live Razorpay credentials \(rzp_live_\*\) detected in staging/
      );
    });
  });

  describe("Staging Email Allowlist & Sink Gatekeeper", () => {
    it("allows allowlisted email and wildcard domains in staging", () => {
      process.env.APP_ENV = "staging";
      process.env.STAGING_EMAIL_ALLOWLIST = "admin@payana.in,*@zorvak.com,sanju87921@gmail.com";

      const r1 = filterStagingEmailRecipient("admin@payana.in");
      expect(r1.allowed).toBe(true);
      expect(r1.redirected).toBe(false);

      const r2 = filterStagingEmailRecipient("operations@zorvak.com");
      expect(r2.allowed).toBe(true);
      expect(r2.redirected).toBe(false);

      const r3 = filterStagingEmailRecipient("sanju87921@gmail.com");
      expect(r3.allowed).toBe(true);
      expect(r3.redirected).toBe(false);
    });

    it("suppresses emails to arbitrary non-allowlisted recipients in staging when no sink is configured", () => {
      process.env.APP_ENV = "staging";
      process.env.STAGING_EMAIL_ALLOWLIST = "admin@payana.in";
      delete process.env.STAGING_EMAIL_SINK;

      const res = filterStagingEmailRecipient("traveler.stranger@random-domain.com");
      expect(res.allowed).toBe(false);
      expect(res.reason).toContain("Suppressed in staging: recipient is not in STAGING_EMAIL_ALLOWLIST");
    });

    it("redirects non-allowlisted emails to STAGING_EMAIL_SINK when configured", () => {
      process.env.APP_ENV = "staging";
      process.env.STAGING_EMAIL_ALLOWLIST = "admin@payana.in";
      process.env.STAGING_EMAIL_SINK = "staging.sink@payana.in";

      const res = filterStagingEmailRecipient("traveler.stranger@random-domain.com");
      expect(res.allowed).toBe(true);
      expect(res.redirected).toBe(true);
      expect(res.target).toBe("staging.sink@payana.in");
    });

    it("passes through all recipients without filtering when in production", () => {
      process.env.APP_ENV = "production";
      process.env.STAGING_EMAIL_ALLOWLIST = "admin@payana.in"; // Even if present, ignored in prod

      const res = filterStagingEmailRecipient("real.guest@gmail.com");
      expect(res.allowed).toBe(true);
      expect(res.target).toBe("real.guest@gmail.com");
      expect(res.redirected).toBe(false);
    });
  });

  describe("Staging Dev Login Endpoint Security", () => {
    it("strictly rejects dev_login in /api/admin/auth/login when APP_ENV=production or NODE_ENV=production", async () => {
      process.env.APP_ENV = "production";
      process.env.NODE_ENV = "production";
      process.env.ALLOW_DEV_LOGIN = "1"; // Prohibited, but test if bypass attempt fails

      const fakeReq = new Request("https://payana.in/api/admin/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://payana.in",
          Host: "payana.in",
        },
        body: JSON.stringify({
          email: "admin@payana.in",
          dev_login: true,
        }),
      });

      const res = await adminLoginPost(fakeReq);
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.error).toContain("Invalid credentials or authentication code.");
    });
  });

  describe("Staging Admin Seed Email Validation (STAGING_ADMIN_EMAIL)", () => {
    it("refuses to seed staging admin if STAGING_ADMIN_EMAIL is unset", () => {
      delete process.env.STAGING_ADMIN_EMAIL;
      const check = validateStagingAdminEmail(undefined, "admin@payana.in");
      expect(check.valid).toBe(false);
      expect(check.error).toContain("STAGING_ADMIN_EMAIL environment variable is required");
    });

    it("refuses to seed staging admin if STAGING_ADMIN_EMAIL is a .invalid address", () => {
      const check = validateStagingAdminEmail("admin@staging.payana.invalid", "admin@payana.in");
      expect(check.valid).toBe(false);
      expect(check.error).toContain("cannot use a .invalid address");
    });

    it("refuses to seed staging admin if STAGING_ADMIN_EMAIL is not on STAGING_EMAIL_ALLOWLIST", () => {
      const check = validateStagingAdminEmail(
        "unauthorized.admin@other-domain.com",
        "admin@payana.in,*@payana.in"
      );
      expect(check.valid).toBe(false);
      expect(check.error).toContain("not present on STAGING_EMAIL_ALLOWLIST");
    });

    it("accepts valid staging admin email when allowlisted directly or via wildcard", () => {
      const directCheck = validateStagingAdminEmail(
        "sanju87921@gmail.com",
        "admin@payana.in,sanju87921@gmail.com"
      );
      expect(directCheck.valid).toBe(true);

      const wildcardCheck = validateStagingAdminEmail(
        "ops.staging@payana.in",
        "*@payana.in,sanju87921@gmail.com"
      );
      expect(wildcardCheck.valid).toBe(true);
    });
  });
});
