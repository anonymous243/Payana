import { describe, it, expect, beforeEach } from "vitest";
import crypto from "crypto";
import { PATCH as teamPatch, POST as teamPost } from "@/app/api/admin/team/route";
import { sql } from "@/lib/db";
import { checkTeamChange } from "@/lib/adminTeam";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * Team changes are guarded on the server: nobody changes their own role/status, the last active
 * super admin can never be removed, and one request changes exactly one member.
 */

describe("checkTeamChange rules", () => {
  const sa = { email: "a@payana.in", admin_role: "SUPER_ADMIN", status: "ACTIVE" };
  const ops = { email: "b@payana.in", admin_role: "OPS_INSPECTOR", status: "ACTIVE" };

  it("no change is always fine", () => {
    expect(checkTeamChange({ actorEmail: "a@payana.in", target: sa, newRole: "super_admin", otherActiveSuperAdmins: 0 })).toBeNull();
  });

  it("refuses changing yourself", () => {
    expect(checkTeamChange({ actorEmail: "A@payana.in", target: sa, newRole: "FINANCE_CONTROLLER", otherActiveSuperAdmins: 3 })?.status).toBe(400);
    expect(checkTeamChange({ actorEmail: "a@payana.in", target: sa, newStatus: "DEACTIVATED", otherActiveSuperAdmins: 3 })?.status).toBe(400);
  });

  it("refuses removing the last active super admin, by demotion or deactivation", () => {
    expect(checkTeamChange({ actorEmail: "x@payana.in", target: sa, newRole: "READ_ONLY", otherActiveSuperAdmins: 0 })?.status).toBe(409);
    expect(checkTeamChange({ actorEmail: "x@payana.in", target: sa, newStatus: "DEACTIVATED", otherActiveSuperAdmins: 0 })?.status).toBe(409);
    expect(checkTeamChange({ actorEmail: "x@payana.in", target: sa, newRole: "READ_ONLY", otherActiveSuperAdmins: 1 })).toBeNull();
  });

  it("other members can be changed freely", () => {
    expect(checkTeamChange({ actorEmail: "a@payana.in", target: ops, newRole: "SUPPORT_AGENT", otherActiveSuperAdmins: 0 })).toBeNull();
    expect(checkTeamChange({ actorEmail: "a@payana.in", target: ops, newStatus: "DEACTIVATED", otherActiveSuperAdmins: 0 })).toBeNull();
  });
});

function cookieFor(email: string) {
  const payload: any = {
    id: crypto.randomUUID(),
    email,
    full_name: "Admin",
    role: "super_admin",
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

function call(fn: typeof teamPatch, method: string, cookie: string, body: unknown) {
  return fn(
    new Request("http://localhost:3000/api/admin/team", {
      method,
      headers: { "Content-Type": "application/json", Host: "localhost:3000", Origin: "http://localhost:3000", cookie },
      body: JSON.stringify(body),
    })
  );
}

describe.skipIf(!sql)("Team guards (real PostgreSQL)", () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const meEmail = `me-${tag}@payana.in`;
  const me = cookieFor(meEmail);

  beforeEach(() => clearMemoryAuditLogs());

  async function member(email: string, role: string) {
    const [m] = await sql`
      INSERT INTO admin_team_members (name, email, admin_role, status)
      VALUES ('Team Person', ${email}, ${role}, 'ACTIVE')
      ON CONFLICT (email) DO UPDATE SET admin_role = EXCLUDED.admin_role, status = 'ACTIVE'
      RETURNING id::text AS id;
    `;
    return m.id as string;
  }
  const row = async (id: string) => (await sql`SELECT admin_role, status FROM admin_team_members WHERE id::text = ${id}`)[0];

  it("a super admin cannot demote or deactivate themselves (PATCH)", async () => {
    const myId = await member(meEmail, "SUPER_ADMIN");
    const demote = await call(teamPatch, "PATCH", me, { id: myId, admin_role: "READ_ONLY" });
    expect(demote.status).toBe(400);
    const deact = await call(teamPatch, "PATCH", me, { id: myId, status: "DEACTIVATED" });
    expect(deact.status).toBe(400);
    expect(await row(myId)).toMatchObject({ admin_role: "SUPER_ADMIN", status: "ACTIVE" });
    expect(getMemoryAuditLogs().some((l: any) => l.eventType === "ADMIN_ROLE_CHANGE_REFUSED")).toBe(true);
  });

  it("re-inviting yourself with another role is refused too (POST)", async () => {
    const myId = await member(meEmail, "SUPER_ADMIN");
    const res = await call(teamPost as any, "POST", me, { name: "Me", email: meEmail.toUpperCase(), admin_role: "READ_ONLY" });
    expect(res.status).toBe(400);
    expect((await row(myId)).admin_role).toBe("SUPER_ADMIN");
  });

  it("changes exactly the member named by id, even if a different email is also sent", async () => {
    const a = await member(`a-${tag}@payana.in`, "OPS_INSPECTOR");
    const b = await member(`b-${tag}@payana.in`, "OPS_INSPECTOR");
    const res = await call(teamPatch, "PATCH", me, { id: a, email: `b-${tag}@payana.in`, admin_role: "SUPPORT_AGENT" });
    expect(res.status).toBe(200);
    expect((await row(a)).admin_role).toBe("SUPPORT_AGENT");
    expect((await row(b)).admin_role).toBe("OPS_INSPECTOR");
  });

  it("rejects unknown statuses and missing members", async () => {
    const a = await member(`c-${tag}@payana.in`, "OPS_INSPECTOR");
    expect((await call(teamPatch, "PATCH", me, { id: a, status: "SUPERUSER" })).status).toBe(400);
    expect((await call(teamPatch, "PATCH", me, { id: crypto.randomUUID(), admin_role: "READ_ONLY" })).status).toBe(404);
  });

  it("another super admin can still be demoted while others remain", async () => {
    await member(meEmail, "SUPER_ADMIN");
    const other = await member(`sa-${tag}@payana.in`, "SUPER_ADMIN");
    const res = await call(teamPatch, "PATCH", me, { id: other, admin_role: "READ_ONLY" });
    expect(res.status).toBe(200);
    expect((await row(other)).admin_role).toBe("READ_ONLY");
  });
});
