import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { sql } from "@/lib/db";
import { getMemoryAuthOtpStore, resetMemoryAuthOtpStore } from "@/lib/otp";
import { resetRateLimits } from "@/lib/rateLimit";
import { POST as adminSendOtp } from "@/app/api/admin/auth/send-otp/route";

vi.mock("@/lib/resend", () => ({ sendOtpEmail: vi.fn(async () => ({ success: true })) }));

function sendOtpRequest(email: string, ip: string): Request {
  return new Request("http://localhost:3000/api/admin/auth/send-otp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "localhost:3000",
      Origin: "http://localhost:3000",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify({ email }),
  });
}

async function adminOtpIssued(email: string): Promise<boolean> {
  if (sql) {
    const rows = await sql`
      SELECT count(*)::int AS n FROM auth_otps WHERE identifier = ${email} AND purpose = 'admin_login';
    `;
    return Number(rows[0]?.n || 0) > 0;
  }
  return getMemoryAuthOtpStore().has(`${email}:admin_login`);
}

describe("Admin send-otp: no environment-dependent admin fallback", () => {
  beforeEach(() => {
    resetRateLimits();
    resetMemoryAuthOtpStore();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetRateLimits();
    resetMemoryAuthOtpStore();
  });

  it("issues NO admin OTP for arbitrary emails containing 'admin' (any NODE_ENV)", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "");
    // Unique addresses that are guaranteed not to be ACTIVE admin_team_members rows
    // (the fixed seed addresses may legitimately exist in a shared real-PostgreSQL test DB).
    const s = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const probes = [
      `admin_${s}@payana.in`,
      `admin-probe-${s}@attacker.test`,
      `superadmin_${s}@evil.test`,
      `not.an.admin_${s}@payana.in`,
      `testadmin_${s}@payana.in`,
      `ops_admin_${s}@payana.in`,
    ];

    let i = 0;
    for (const email of probes) {
      const res = await adminSendOtp(sendOtpRequest(email, `10.9.0.${++i}`));
      // Uniform response (no enumeration) ...
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      // ... but no code is created.
      expect(await adminOtpIssued(email)).toBe(false);
    }
  });

  it("SUPER_ADMIN_EMAILS and the former hardcoded owner email grant NO admin OTP", async () => {
    const listed = `listed_admin_${Date.now()}@payana.test`;
    vi.stubEnv("SUPER_ADMIN_EMAILS", listed);
    const res = await adminSendOtp(sendOtpRequest(listed, "10.9.1.1"));
    expect(res.status).toBe(200);
    expect(await adminOtpIssued(listed)).toBe(false);

    const src = fs.readFileSync(path.join(process.cwd(), "src/app/api/admin/auth/send-otp/route.ts"), "utf8");
    expect(src).not.toMatch(/SUPER_ADMIN_EMAILS\s*\|\||process\.env\.SUPER_ADMIN_EMAILS/);
    expect(src).not.toMatch(/@gmail\.com/);
  });

  it.runIf(Boolean(sql))("issues an admin OTP only for an ACTIVE admin_team_members row with a known role", async () => {
    const s = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const active = `team_active_${s}@payana.test`;
    const inactive = `team_inactive_${s}@payana.test`;
    const unknownRole = `team_unknown_${s}@payana.test`;
    await sql`
      INSERT INTO admin_team_members (name, email, admin_role, status) VALUES
        ('Active', ${active}, 'FINANCE_CONTROLLER', 'ACTIVE'),
        ('Inactive', ${inactive}, 'SUPER_ADMIN', 'DEACTIVATED'),
        ('Unknown', ${unknownRole}, 'GOD_MODE', 'ACTIVE');
    `;
    try {
      await adminSendOtp(sendOtpRequest(active, "10.9.2.1"));
      await adminSendOtp(sendOtpRequest(inactive, "10.9.2.2"));
      await adminSendOtp(sendOtpRequest(unknownRole, "10.9.2.3"));
      expect(await adminOtpIssued(active)).toBe(true);
      expect(await adminOtpIssued(inactive)).toBe(false);
      expect(await adminOtpIssued(unknownRole)).toBe(false);
    } finally {
      await sql`DELETE FROM admin_team_members WHERE email IN (${active}, ${inactive}, ${unknownRole});`;
    }
  });

  it("send-otp source has no NODE_ENV / VITEST dependent authorization", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/admin/auth/send-otp/route.ts"),
      "utf8"
    );
    expect(src).not.toMatch(/process\.env\.NODE_ENV/);
    expect(src).not.toMatch(/process\.env\.VITEST/);
    expect(src).not.toMatch(/includes\(\s*["']admin["']\s*\)/);
  });
});
