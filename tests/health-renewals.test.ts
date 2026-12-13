import { describe, it, expect, beforeEach } from "vitest";
import crypto from "crypto";
import { GET, POST } from "@/app/api/admin/health/renewals/route";
import { POST as settingsPost } from "@/app/api/admin/settings/route";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/settings/store";
import { daysUntil, renewalState, sanitizeRenewal } from "@/lib/settings/renewals";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/** System Health renewals tracker: admin-entered dates, days left, safe input, audited. */
function cookieFor(role: string) {
  const payload: any = { id: crypto.randomUUID(), email: `${role}@payana.in`, full_name: "A", role, verified: true, mfa_enrolled: true };
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: payload.id, expiresAt: Date.now() + 3600000, created_at: Date.now(), last_active_at: Date.now(), revoked: false, user: payload,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}
const h = (cookie: string) => ({ "Content-Type": "application/json", Host: "localhost:3000", Origin: "http://localhost:3000", cookie });
const get = (cookie: string) => GET(new Request("http://localhost:3000/api/admin/health/renewals", { headers: h(cookie) }));
const post = (cookie: string, body: unknown) =>
  POST(new Request("http://localhost:3000/api/admin/health/renewals", { method: "POST", headers: h(cookie), body: JSON.stringify(body) }));

describe("Service renewals on System Health", () => {
  const admin = cookieFor("super_admin");
  const readOnly = cookieFor("read_only");

  beforeEach(async () => {
    clearMemoryAuditLogs();
    await updatePlatformSettings({ service_renewals: [] }, "test");
  });

  it("counts days in IST and flags expired / urgent / soon", () => {
    const now = new Date("2026-12-08T20:00:00Z"); // 9 Dec, 01:30 IST
    expect(daysUntil("2026-12-09", now)).toBe(0);
    expect(daysUntil("2026-12-08", now)).toBe(-1);
    expect(renewalState(-1)).toBe("expired");
    expect(renewalState(3)).toBe("urgent");
    expect(renewalState(20)).toBe("soon");
    expect(renewalState(90)).toBe("ok");
  });

  it("rejects bad input and strips markup", () => {
    expect("error" in sanitizeRenewal({ name: "Railway", renewsOn: "2026-13-45" })).toBe(true);
    expect("error" in sanitizeRenewal({ name: "", renewsOn: "2027-01-01" })).toBe(true);
    const ok = sanitizeRenewal({ name: "<b>Railway</b>", renewsOn: "2027-01-01", amountInr: "450" });
    expect("value" in ok && ok.value.name).toBe("bRailway/b");
  });

  it("adds, edits and removes a renewal; audited; read_only can view but not change", async () => {
    const add = await post(admin, { action: "save", renewal: { name: "Railway", plan: "Hobby", renewsOn: "2027-01-05", billing: "monthly", amountInr: 450, autoRenew: true } });
    expect(add.status).toBe(200);
    const [r] = (await add.json()).renewals;
    expect(r.name).toBe("Railway");
    expect(typeof r.daysLeft).toBe("number");

    expect((await post(readOnly, { action: "save", renewal: { name: "X", renewsOn: "2027-01-05" } })).status).toBe(403);
    expect((await get(readOnly)).status).toBe(200);

    const edit = await post(admin, { action: "save", renewal: { ...r, renewsOn: "2027-02-05" } });
    expect((await edit.json()).renewals).toHaveLength(1);
    expect((await getPlatformSettings()).service_renewals?.[0].renewsOn).toBe("2027-02-05");

    expect((await post(admin, { action: "delete", id: r.id })).status).toBe(200);
    expect((await getPlatformSettings()).service_renewals).toEqual([]);
    const events = getMemoryAuditLogs().map((l: any) => l.eventType);
    expect(events).toEqual(expect.arrayContaining(["SERVICE_RENEWAL_ADDED", "SERVICE_RENEWAL_UPDATED", "SERVICE_RENEWAL_DELETED"]));
  });

  it("the general settings save cannot overwrite the list", async () => {
    await post(admin, { action: "save", renewal: { name: "Railway", renewsOn: "2027-01-05" } });
    await settingsPost(new Request("http://localhost:3000/api/admin/settings", { method: "POST", headers: h(admin), body: JSON.stringify({ service_renewals: [] }) }));
    expect((await getPlatformSettings()).service_renewals).toHaveLength(1);
  });
});
