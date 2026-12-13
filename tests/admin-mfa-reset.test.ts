import { describe, it, expect, beforeEach } from "vitest";
import crypto from "crypto";
import { PATCH as teamPatch } from "@/app/api/admin/team/route";
import { sql } from "@/lib/db";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * Reset an admin's 2FA from the Team page: super admin + step-up, only admin team members,
 * never yourself, all their sessions end, and a database failure is not reported as success.
 */
function cookieFor(email: string, role = "super_admin") {
  const payload: any = {
    id: crypto.randomUUID(),
    email,
    full_name: "Admin",
    role,
    verified: true,
    mfa_enrolled: true,
    step_up_verified_at: Date.now(),
  };
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: payload.id,
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at: Date.now(),
    revoked: false,
    user: payload,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function patch(cookie: string, body: unknown) {
  return teamPatch(
    new Request("http://localhost:3000/api/admin/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Host: "localhost:3000", Origin: "http://localhost:3000", cookie },
      body: JSON.stringify(body),
    })
  );
}

describe.skipIf(!sql)("Admin 2FA reset (real PostgreSQL)", () => {
  const meEmail = `owner-${crypto.randomUUID().slice(0, 6)}@payana.in`;
  const me = cookieFor(meEmail);

  beforeEach(() => clearMemoryAuditLogs());

  async function makeAdmin() {
    const email = `ops-${crypto.randomUUID().slice(0, 8)}@payana.in`;
    const [u] = await sql`
      INSERT INTO users (full_name, email, role, verified) VALUES ('Ops Person', ${email}, 'ops_inspector', true)
      RETURNING id::text AS id;
    `;
    const [m] = await sql`
      INSERT INTO admin_team_members (name, email, admin_role, status)
      VALUES ('Ops Person', ${email}, 'OPS_INSPECTOR', 'ACTIVE')
      RETURNING id::text AS id;
    `;
    await sql`
      INSERT INTO user_mfa (user_id, totp_secret_encrypted, iv, auth_tag, recovery_hashes, verified)
      VALUES (${u.id}, 'x', 'x', 'x', ARRAY[]::text[], true);
    `;
    await sql`
      INSERT INTO sessions (user_id, token, expires_at) VALUES (${u.id}, ${"t-" + crypto.randomUUID()}, now() + interval '1 hour');
    `;
    return { email, userId: u.id, memberId: m.id };
  }

  it("removes the authenticator and ends every session; audited", async () => {
    const target = await makeAdmin();
    const res = await patch(me, { id: target.memberId, email: target.email, action: "RESET_MFA" });
    expect(res.status).toBe(200);
    expect((await sql`SELECT count(*)::int AS n FROM user_mfa WHERE user_id = ${target.userId}`)[0].n).toBe(0);
    expect((await sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${target.userId}`)[0].n).toBe(0);
    expect(getMemoryAuditLogs().some((l: any) => l.eventType === "ADMIN_MFA_RESET")).toBe(true);
  });

  it("refuses non-team accounts and your own account", async () => {
    const res = await patch(me, { email: `nobody-${Date.now()}@example.com`, action: "RESET_MFA" });
    expect(res.status).toBe(404);

    await sql`
      INSERT INTO admin_team_members (name, email, admin_role, status)
      VALUES ('Me', ${meEmail}, 'SUPER_ADMIN', 'ACTIVE') ON CONFLICT DO NOTHING;
    `;
    const self = await patch(me, { email: meEmail, action: "RESET_MFA" });
    expect(self.status).toBe(400);
  });
});
