import { describe, it, expect, beforeEach } from "vitest";
import crypto from "crypto";
import { GET as listGet } from "@/app/api/admin/properties/route";
import { GET as detailGet } from "@/app/api/admin/properties/[id]/route";
import { PATCH as statusPatch } from "@/app/api/admin/properties/[id]/status/route";
import { sql } from "@/lib/db";
import { clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

/**
 * Admin stays review: admins see listings in every status (new host listings were invisible
 * because the page used the public Active-only API), and the status route refuses unknown
 * statuses, missing listings and suspended listings instead of reporting success.
 */
function cookieFor(role: string) {
  const payload: any = {
    id: crypto.randomUUID(),
    email: `${role}-${crypto.randomUUID().slice(0, 6)}@payana.in`,
    full_name: "Admin",
    role,
    verified: true,
    mfa_enrolled: true,
  };
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: payload.id,
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    revoked: false,
    user: payload,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const headers = (cookie: string) => ({
  "Content-Type": "application/json",
  Host: "localhost:3000",
  Origin: "http://localhost:3000",
  cookie,
});

describe.skipIf(!sql)("Admin stays review (real PostgreSQL)", () => {
  const admin = cookieFor("super_admin");
  const support = cookieFor("support");
  const guest = cookieFor("guest");

  beforeEach(() => clearMemoryAuditLogs());

  async function makeListing(status: string) {
    const [host] = await sql`
      INSERT INTO users (full_name, email, role, verified)
      VALUES ('Listing Host', ${`host-${crypto.randomUUID().slice(0, 8)}@example.com`}, 'host', true)
      RETURNING id::text AS id;
    `;
    const [p] = await sql`
      INSERT INTO properties (title, status, host_id, owner_id, city, state, nightly_price, photos)
      VALUES (${"Stay " + crypto.randomUUID().slice(0, 6)}, ${status}, ${host.id}, ${host.id}, 'Hampi', 'Karnataka', 4200,
              ARRAY['https://media.example/a.jpg', 'https://media.example/b.jpg'])
      RETURNING id::text AS id;
    `;
    return p.id as string;
  }

  const list = (cookie: string, filter: string) =>
    listGet(new Request(`http://localhost:3000/api/admin/properties?filter=${filter}`, { headers: headers(cookie) }));
  const detail = (cookie: string, id: string) =>
    detailGet(new Request(`http://localhost:3000/api/admin/properties/${id}`, { headers: headers(cookie) }), {
      params: Promise.resolve({ id }),
    });
  const setStatus = (id: string, status: unknown) =>
    statusPatch(
      new Request(`http://localhost:3000/api/admin/properties/${id}/status`, {
        method: "PATCH",
        headers: headers(admin),
        body: JSON.stringify({ status, adminNotes: "test", otherListingsChecked: true }),
      }),
      { params: Promise.resolve({ id }) }
    );

  it("lists new host listings waiting for approval (not only Active ones)", async () => {
    const pending = await makeListing("PENDING_REVIEW");
    const live = await makeListing("Active");

    const res = await list(admin, "pending");
    expect(res.status).toBe(200);
    const ids = (await res.json()).properties.map((p: any) => p.id);
    expect(ids).toContain(pending);
    expect(ids).not.toContain(live);

    const activeIds = (await (await list(admin, "active")).json()).properties.map((p: any) => p.id);
    expect(activeIds).toContain(live);
    expect(activeIds).not.toContain(pending);
  });

  it("returns one listing with its photos and host; 404 for unknown ids", async () => {
    const id = await makeListing("PENDING_REVIEW");
    const res = await detail(support, id);
    expect(res.status).toBe(200);
    const { property } = await res.json();
    expect(property.gallery).toHaveLength(2);
    expect(property.host.name).toBe("Listing Host");
    expect(property.bucket).toBe("pending");

    expect((await detail(admin, crypto.randomUUID())).status).toBe(404);
    expect((await detail(admin, "not-a-uuid")).status).toBe(404);
  });

  it("needs stays:read (guests are refused); bad filter is 400", async () => {
    expect((await list(guest, "pending")).status).toBe(403);
    expect((await list(admin, "everything")).status).toBe(400);
  });

  it("approves a pending listing", async () => {
    const id = await makeListing("PENDING_REVIEW");
    const res = await setStatus(id, "Active");
    expect(res.status).toBe(200);
    const [row] = await sql`SELECT status FROM properties WHERE id = ${id}::uuid`;
    expect(row.status).toBe("Active");
  });

  it("refuses an unknown status instead of publishing the listing", async () => {
    const id = await makeListing("PENDING_REVIEW");
    const res = await setStatus(id, "banana");
    expect(res.status).toBe(400);
    const [row] = await sql`SELECT status FROM properties WHERE id = ${id}::uuid`;
    expect(row.status).toBe("PENDING_REVIEW");
  });

  it("returns 404 (not success) for a listing that does not exist", async () => {
    const res = await setStatus(crypto.randomUUID(), "Active");
    expect(res.status).toBe(404);
  });

  it("will not re-publish a listing suspended with its host", async () => {
    const id = await makeListing("Suspended");
    const res = await setStatus(id, "Active");
    expect(res.status).toBe(409);
    const [row] = await sql`SELECT status FROM properties WHERE id = ${id}::uuid`;
    expect(row.status).toBe("Suspended");
  });
});
