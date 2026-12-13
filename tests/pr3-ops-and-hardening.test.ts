import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import nextConfig from "../next.config";
import { PATCH as teamPatch } from "@/app/api/admin/team/route";
import { GET as healthGet } from "@/app/api/admin/health/route";
import { scrubPii } from "@/lib/sentry";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

function makeCookie(payload: Parameters<typeof signSessionToken>[0]) {
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: String(payload.id || ""),
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at:
      typeof payload.step_up_verified_at === "number" ? payload.step_up_verified_at : null,
    revoked: false,
    user: payload as any,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

describe("PR 3: Enforcing CSP/Headers, Cancellation Queue, RESET_MFA, Sentry Scrubbing, Cron Heartbeats, Cleanup", () => {
  const superAdminCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000001",
    email: "superadmin@payana.in",
    full_name: "Super Admin",
    role: "super_admin",
    verified: true,
    mfa_enrolled: true,
    step_up_verified_at: Date.now(),
  });

  const superAdminNoStepUpCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000001",
    email: "superadmin@payana.in",
    full_name: "Super Admin",
    role: "super_admin",
    verified: true,
    mfa_enrolled: true,
  });

  const financeCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000003",
    email: "finance@payana.in",
    full_name: "Finance Admin",
    role: "finance",
    verified: true,
    mfa_enrolled: true,
    step_up_verified_at: Date.now(),
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces Content-Security-Policy, HSTS, X-Frame-Options, and X-Content-Type-Options in next.config.ts", async () => {
    const headerRules = await nextConfig.headers!();
    const headers = headerRules.find((r) => r.source === "/:path*")!.headers;
    const keys = headers.map((h) => h.key);
    expect(keys).toContain("Content-Security-Policy");
    expect(keys).not.toContain("Content-Security-Policy-Report-Only");
    expect(keys).toContain("Strict-Transport-Security");
    expect(keys).toContain("X-Frame-Options");
    expect(keys).toContain("X-Content-Type-Options");
    expect(headers.find((h) => h.key === "X-Frame-Options")?.value).toBe("DENY");
    expect(headers.find((h) => h.key === "X-Content-Type-Options")?.value).toBe("nosniff");
  });

  it("includes CANCELLATION_REVIEW queue filter in /admin/bookings UI", () => {
    const bookingsUi = fs.readFileSync(
      path.join(process.cwd(), "src/app/admin/bookings/page.tsx"),
      "utf8"
    );
    expect(bookingsUi).toContain("CANCELLATION_REVIEW");
    expect(bookingsUi).toContain("cancellation review");
  });

  it("enforces super_admin + step-up MFA + audit logging for RESET_MFA in /api/admin/team", async () => {
    // 1. Finance admin cannot RESET_MFA
    const resForbidden = await teamPatch(
      new Request("http://localhost:3000/api/admin/team", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          cookie: financeCookie,
        },
        body: JSON.stringify({ action: "RESET_MFA", email: "ops@payana.in" }),
      })
    );
    expect(resForbidden.status).toBe(403);

    // 2. Super admin without step-up gets 403 STEP_UP_REQUIRED
    const resNoStepUp = await teamPatch(
      new Request("http://localhost:3000/api/admin/team", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          "x-require-stepup": "1",
          cookie: superAdminNoStepUpCookie,
        },
        body: JSON.stringify({ action: "RESET_MFA", email: "ops@payana.in" }),
      })
    );
    expect(resNoStepUp.status).toBe(403);
    const noStepUpBody = await resNoStepUp.json();
    expect(noStepUpBody.code).toBe("STEP_UP_REQUIRED");

    // 3. The successful reset runs on real PostgreSQL: tests/admin-mfa-reset.test.ts
  });

  it("scrubs PII (email, phone, PAN, Aadhaar, sensitive keys) in Sentry payloads", () => {
    const scrubbed = scrubPii({
      message: "Failed for ananya@example.com phone 9876543210 PAN ABCDE1234F",
      authorization: "Bearer secret_jwt_token",
      otp: "123456",
      nested: { guest_phone: "9811122233", note: "Aadhaar 1234 5678 9012" },
    }) as any;

    expect(scrubbed.message).not.toContain("ananya@example.com");
    expect(scrubbed.message).not.toContain("9876543210");
    expect(scrubbed.message).not.toContain("ABCDE1234F");
    expect(scrubbed.authorization).toBe("[REDACTED]");
    expect(scrubbed.otp).toBe("[REDACTED]");
    expect(scrubbed.nested.guest_phone).toBe("[REDACTED]");
    expect(scrubbed.nested.note).not.toContain("1234 5678 9012");
  });

  it("exposes cron_runs heartbeats on /api/admin/health", async () => {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const q = strings.join(" ");
        if (q.includes("FROM sessions")) {
          return Promise.resolve([
            {
              id: "sess-1",
              user_id: "00000000-0000-0000-0000-000000000001",
              token: vals[0],
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        if (q.includes("FROM cron_runs")) {
          return Promise.resolve([
            {
              job_name: "expire-holds",
              status: "success",
              duration_ms: 42,
              records_processed: 3,
              ran_at: new Date().toISOString(),
            },
          ]);
        }
        return Promise.resolve([]);
      }) as any
    );

    const res = await healthGet(
      new Request("http://localhost:3000/api/admin/health", {
        headers: { cookie: superAdminCookie },
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.services.cronJobs.status).toBe("healthy");
    expect(data.services.cronJobs.jobs).toHaveLength(1);
    expect(data.services.cronJobs.jobs[0].job_name).toBe("expire-holds");
  });

  it("removes duplicate coupon_redemptions DDL, legacy migration scripts, and empty admin/migrate folder", () => {
    const migrateTs = fs.readFileSync(path.join(process.cwd(), "scripts/migrate.ts"), "utf8");
    const matches = migrateTs.match(/CREATE TABLE IF NOT EXISTS coupon_redemptions/g) || [];
    expect(matches).toHaveLength(1);
    expect(migrateTs).toContain("cron_runs");

    expect(fs.existsSync(path.join(process.cwd(), "scripts/migrate.js"))).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), "scripts/migrate.mjs"))).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), "scripts/phase2-migration.mjs"))).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), "migrations/001_payment_safety.sql"))).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), "src/app/api/admin/migrate"))).toBe(false);
  });
});
