import { describe, it, expect, beforeEach } from "vitest";
import crypto from "crypto";
import { POST as setStatus } from "@/app/api/admin/users/[id]/status/route";
import { POST as verifyOtp } from "@/app/api/auth/verify-otp/route";
import { sql } from "@/lib/db";
import { createAuthOtp, resetMemoryAuthOtpStore } from "@/lib/otp";
import { resetRateLimits } from "@/lib/rateLimit";
import { resetInMemorySettings, setInMemorySettings } from "@/lib/settings/store";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import {
  signSessionToken,
  SESSION_COOKIE_NAME,
  getMemorySessionStore,
  createPersistentSession,
  getAuthenticatedUser,
} from "@/lib/auth";

/**
 * Admin can suspend a host or block a guest: login refused, signed out everywhere,
 * a host's listings come off the site and come back as they were on reinstate.
 */
function adminCookie(role: string, stepUp = true) {
  const payload: any = {
    id: crypto.randomUUID(),
    email: `${role}-${Date.now()}@payana.in`,
    full_name: role,
    role,
    verified: true,
    mfa_enrolled: true,
    step_up_verified_at: stepUp ? Date.now() : undefined,
  };
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: payload.id,
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at: stepUp ? Date.now() : null,
    revoked: false,
    user: payload,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function statusReq(userId: string, cookie: string, body: unknown, extra: Record<string, string> = {}) {
  return new Request(`http://localhost:3000/api/admin/users/${userId}/status`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "localhost:3000",
      Origin: "http://localhost:3000",
      cookie,
      ...extra,
    },
    body: JSON.stringify(body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function makeUser(role: "host" | "guest") {
  const email = `${role}-suspend-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const rows = await sql`
    INSERT INTO users (full_name, email, role, verified) VALUES (${"Test " + role}, ${email}, ${role}, true)
    RETURNING id::text AS id, email;
  `;
  return rows[0] as { id: string; email: string };
}

describe.skipIf(!sql)("Admin suspend / reinstate users (real PostgreSQL)", () => {
  const superAdmin = adminCookie("super_admin");

  beforeEach(() => {
    resetRateLimits();
    resetMemoryAuthOtpStore();
    resetInMemorySettings();
    setInMemorySettings({ phone_login_enabled: false });
    clearMemoryAuditLogs();
  });

  it("suspending a host signs them out, blocks login, hides listings; reinstating restores them", async () => {
    const host = await makeUser("host");
    const active = crypto.randomUUID();
    const snoozed = crypto.randomUUID();
    await sql`
      INSERT INTO properties (id, title, nightly_price, status, host_id)
      VALUES (${active}, 'Suspend Test Active', 3000, 'Active', ${host.id}),
             (${snoozed}, 'Suspend Test Snoozed', 3000, 'Snoozed', ${host.id});
    `;
    const session = await createPersistentSession({
      id: host.id,
      email: host.email,
      full_name: "Test host",
      role: "host",
      verified: true,
    } as any);
    const hostReq = new Request("http://localhost:3000/api/auth/me", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session}` },
    });
    expect(await getAuthenticatedUser(hostReq)).toBeTruthy();

    const res = await setStatus(statusReq(host.id, superAdmin, { action: "suspend", reason: "Fake listing photos" }), ctx(host.id));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.accountStatus).toBe("SUSPENDED");
    expect(data.listingsChanged).toBe(2);

    const props = await sql`SELECT id::text AS id, status, status_before_suspension FROM properties WHERE host_id = ${host.id} ORDER BY title`;
    expect(props.map((p: any) => p.status)).toEqual(["Suspended", "Suspended"]);

    // Signed out everywhere.
    getMemorySessionStore().delete(session);
    expect(await getAuthenticatedUser(hostReq)).toBeNull();

    // Login refused, even with a valid code.
    const { code } = await createAuthOtp({ identifier: host.email, purpose: "host_auth", expiryMinutes: 10 });
    const login = await verifyOtp(
      new Request("http://localhost:3000/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Host: "localhost:3000", Origin: "http://localhost:3000" },
        body: JSON.stringify({ identifier: host.email, code, role: "host" }),
      })
    );
    expect(login.status).toBe(403);
    expect((await login.json()).code).toBe("ACCOUNT_SUSPENDED");

    const audit = getMemoryAuditLogs().find((l: any) => l.eventType === "USER_SUSPENDED");
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).toContain("Fake listing photos");

    // Reinstate restores each listing's previous status.
    const back = await setStatus(statusReq(host.id, superAdmin, { action: "reinstate", reason: "Photos verified on call" }), ctx(host.id));
    expect(back.status).toBe(200);
    const after = await sql`SELECT id::text AS id, status, status_before_suspension FROM properties WHERE host_id = ${host.id}`;
    const byId = Object.fromEntries(after.map((p: any) => [p.id, p]));
    expect(byId[active].status).toBe("Active");
    expect(byId[snoozed].status).toBe("Snoozed");
    expect(byId[active].status_before_suspension).toBeNull();
    expect((await sql`SELECT account_status FROM users WHERE id = ${host.id}`)[0].account_status).toBe("ACTIVE");
  });

  it("blocking a guest works the same way", async () => {
    const guest = await makeUser("guest");
    const res = await setStatus(statusReq(guest.id, superAdmin, { action: "suspend", reason: "Payment fraud attempt" }), ctx(guest.id));
    expect(res.status).toBe(200);
    expect((await sql`SELECT account_status FROM users WHERE id = ${guest.id}`)[0].account_status).toBe("SUSPENDED");
    // Suspending twice is refused.
    const again = await setStatus(statusReq(guest.id, superAdmin, { action: "suspend", reason: "Again again" }), ctx(guest.id));
    expect(again.status).toBe(409);
  });

  it("only super admins, with a reason and a fresh authenticator code", async () => {
    const guest = await makeUser("guest");
    const finance = adminCookie("finance");
    expect((await setStatus(statusReq(guest.id, finance, { action: "suspend", reason: "Not allowed" }), ctx(guest.id))).status).toBe(403);

    expect((await setStatus(statusReq(guest.id, superAdmin, { action: "suspend", reason: "no" }), ctx(guest.id))).status).toBe(400);
    expect((await setStatus(statusReq(guest.id, superAdmin, { action: "delete", reason: "Wrong action" }), ctx(guest.id))).status).toBe(400);

    const noStepUp = adminCookie("super_admin", false);
    const res = await setStatus(
      statusReq(guest.id, noStepUp, { action: "suspend", reason: "Needs step up" }, { "x-require-stepup": "1" }),
      ctx(guest.id)
    );
    expect(res.status).toBe(403);
    expect((await sql`SELECT account_status FROM users WHERE id = ${guest.id}`)[0].account_status).toBe("ACTIVE");
  });

  it("admin accounts cannot be suspended here; unknown ids are 404", async () => {
    const adminRow = await sql`
      INSERT INTO users (full_name, email, role, verified) VALUES ('Ops', ${`ops-${Date.now()}@payana.in`}, 'support', true)
      RETURNING id::text AS id;
    `;
    const res = await setStatus(statusReq(adminRow[0].id, superAdmin, { action: "suspend", reason: "Should not work" }), ctx(adminRow[0].id));
    expect(res.status).toBe(409);
    const missing = crypto.randomUUID();
    expect((await setStatus(statusReq(missing, superAdmin, { action: "suspend", reason: "Nobody here" }), ctx(missing))).status).toBe(404);
  });
});
