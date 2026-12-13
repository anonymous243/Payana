import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createAuthOtp } from "@/lib/otp";
import { createPersistentSession } from "@/lib/auth";
import { mapTeamRoleToAdminRole } from "@/lib/adminTeam";
import { POST as adminLogin } from "@/app/api/admin/auth/login/route";
import { POST as verifyOtp } from "@/app/api/auth/verify-otp/route";
import { POST as teamPost } from "@/app/api/admin/team/route";

/**
 * Admin identity and role come ONLY from an ACTIVE admin_team_members row:
 * no dev login, no hardcoded owner email, no SUPER_ADMIN_EMAILS shortcut, no plain-text
 * legacy `otps` codes, no runtime seeding of admin accounts. Real PostgreSQL.
 */
const run = pool ? describe : describe.skip;

describe("team role mapping", () => {
  it("maps team roles to permission roles; unknown roles get nothing", () => {
    expect(mapTeamRoleToAdminRole("SUPER_ADMIN")).toBe("super_admin");
    expect(mapTeamRoleToAdminRole("FINANCE_CONTROLLER")).toBe("finance");
    expect(mapTeamRoleToAdminRole("OPS_INSPECTOR")).toBe("ops_inspector");
    expect(mapTeamRoleToAdminRole("SUPPORT_AGENT")).toBe("support");
    expect(mapTeamRoleToAdminRole("read_only")).toBe("read_only");
    expect(mapTeamRoleToAdminRole("ADMIN")).toBeNull();
    expect(mapTeamRoleToAdminRole("")).toBeNull();
    expect(mapTeamRoleToAdminRole(undefined)).toBeNull();
  });

  it("source has no hardcoded admin emails, no runtime seeding and no plain-text OTP table use", () => {
    const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
    for (const p of ["src/app/api/admin/auth/login/route.ts", "src/app/api/admin/auth/send-otp/route.ts"]) {
      const src = read(p);
      expect(src).not.toMatch(/@gmail\.com/);
      expect(src).not.toMatch(/process\.env\.SUPER_ADMIN_EMAILS/);
      expect(src).not.toMatch(/dev_login|ALLOW_DEV_LOGIN/);
      expect(src).not.toMatch(/\bFROM otps\b|\bINTO otps\b|\bUPDATE otps\b/);
    }
    for (const p of ["src/app/api/auth/send-otp/route.ts", "src/app/api/auth/verify-otp/route.ts"]) {
      expect(read(p)).not.toMatch(/\bFROM otps\b|\bINTO otps\b|\bUPDATE otps\b/);
    }
    const team = read("src/app/api/admin/team/route.ts");
    expect(team).not.toMatch(/finance@payana\.in|operations@payana\.in|CREATE TABLE/);
  });
});

run("Admin login: admin_team_members is the only authority (real PostgreSQL)", () => {
  const tag = `${Date.now()}${crypto.randomBytes(2).toString("hex")}`;
  const emails = {
    finance: `fin_${tag}@payana.test`,
    inactive: `off_${tag}@payana.test`,
    demoted: `demoted_${tag}@payana.test`,
    usersOnly: `usersonly_${tag}@payana.test`,
    listed: `listed_${tag}@payana.test`,
    guest: `guest_${tag}@payana.test`,
    newMember: `new_${tag}@payana.test`,
  };
  let client: any;
  let ip = 0;

  async function login(email: string, otp: string) {
    return adminLogin(
      new Request("http://localhost:3000/api/admin/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "cf-connecting-ip": `10.88.${Math.floor(++ip / 250)}.${ip % 250}`,
        },
        body: JSON.stringify({ email, otp }),
      })
    );
  }
  async function adminCode(email: string) {
    return (await createAuthOtp({ identifier: email, purpose: "admin_login" })).code;
  }

  beforeAll(async () => {
    client = await pool.connect();
    await client.query(
      `INSERT INTO admin_team_members (name, email, admin_role, status) VALUES
         ('Finance', $1, 'FINANCE_CONTROLLER', 'ACTIVE'),
         ('Inactive', $2, 'SUPER_ADMIN', 'DEACTIVATED'),
         ('Demoted', $3, 'SUPPORT_AGENT', 'ACTIVE');`,
      [emails.finance, emails.inactive, emails.demoted]
    );
    // Existing users rows claiming super_admin: must not override the team table.
    await client.query(
      `INSERT INTO users (full_name, email, role, verified) VALUES
         ('Demoted', $1, 'super_admin', true),
         ('Users Only', $2, 'super_admin', true);`,
      [emails.demoted, emails.usersOnly]
    );
  });

  afterAll(async () => {
    await client?.query(`DELETE FROM admin_team_members WHERE email = ANY($1);`, [Object.values(emails)]);
    client?.release();
  });

  it("an ACTIVE FINANCE_CONTROLLER logs in with role finance (not a zero-permission role)", async () => {
    const res = await login(emails.finance, await adminCode(emails.finance));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.user.role).toBe("finance");
    expect(data.requiresMfaEnrollment).toBe(true);
  });

  it("a deactivated team member is refused even with a valid code", async () => {
    const res = await login(emails.inactive, await adminCode(emails.inactive));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("the team role wins over a stale users.role (super_admin -> support)", async () => {
    const res = await login(emails.demoted, await adminCode(emails.demoted));
    expect(res.status).toBe(200);
    expect((await res.json()).user.role).toBe("support");
    const row = await client.query(`SELECT role FROM users WHERE email = $1;`, [emails.demoted]);
    expect(row.rows[0].role).toBe("support");
  });

  it("a users row with role super_admin but no team row cannot log in", async () => {
    const res = await login(emails.usersOnly, await adminCode(emails.usersOnly));
    expect(res.status).toBe(401);
  });

  it("SUPER_ADMIN_EMAILS grants nothing at login", async () => {
    const before = process.env.SUPER_ADMIN_EMAILS;
    process.env.SUPER_ADMIN_EMAILS = emails.listed;
    try {
      const res = await login(emails.listed, await adminCode(emails.listed));
      expect(res.status).toBe(401);
      const u = await client.query(`SELECT role FROM users WHERE email = $1;`, [emails.listed]);
      expect(u.rows.length).toBe(0);
    } finally {
      process.env.SUPER_ADMIN_EMAILS = before;
    }
  });

  it("guest login never accepts a plain-text code from the legacy otps table", async () => {
    await client.query(
      `INSERT INTO otps (identifier, code, expires_at, verified, attempts) VALUES ($1, '424242', NOW() + interval '10 minutes', false, 0);`,
      [emails.guest]
    );
    const res = await verifyOtp(
      new Request("http://localhost:3000/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", "cf-connecting-ip": "10.88.200.1" },
        body: JSON.stringify({ identifier: emails.guest, code: "424242" }),
      })
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("the Team page refuses unknown roles and never seeds accounts", async () => {
    const token = await createPersistentSession({
      id: crypto.randomUUID(),
      full_name: "Owner",
      email: `owner_${tag}@payana.test`,
      role: "super_admin",
      verified: true,
      mfa_enrolled: true,
    } as any);
    const res = await teamPost(
      new Request("http://localhost:3000/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: `payana_session=${token}` },
        body: JSON.stringify({ name: "New", email: emails.newMember, admin_role: "GOD_MODE" }),
      })
    );
    expect(res.status).toBe(400);
    const seeded = await client.query(
      `SELECT count(*)::int AS n FROM admin_team_members WHERE email IN ('finance@payana.in', 'operations@payana.in', $1);`,
      [emails.newMember]
    );
    expect(seeded.rows[0].n).toBe(0);
  });
});
