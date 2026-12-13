import { describe, it, expect, beforeEach, vi } from "vitest";
import { PATCH as patchProperty } from "@/app/api/properties/[id]/route";
import { PATCH as patchAdminStatus } from "@/app/api/admin/properties/[id]/status/route";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

describe("Property PATCH Allowlist, Material Changes & Inventory Init (Items 6 & 7)", () => {
  const hostAlice = {
    id: "50000000-0000-0000-0000-000000000001",
    full_name: "Alice Host",
    role: "host",
    email: "alice@homestay.in",
    verified: true,
  };

  const hostBob = {
    id: "50000000-0000-0000-0000-000000000002",
    full_name: "Bob Host",
    role: "host",
    email: "bob@estate.in",
    verified: true,
  };

  const adminUser = {
    id: "00000000-0000-0000-0000-000000000001",
    full_name: "Admin Moderator",
    role: "super_admin",
    email: "admin@payana.in",
    verified: true,
    mfa_enrolled: true,
  };

  const liveProperty = {
    id: "prop-alice-99",
    owner_id: hostAlice.id,
    title: "Alice's Riverbank Cottage",
    street_address: "Old Bridge Road",
    city: "Chikmagalur",
    state: "Karnataka",
    pincode: "577101",
    nightly_price: 4500,
    max_guests: 4,
    bedrooms: 2,
    bathrooms: 2,
    wifi_speed_mbps: 100,
    status: "Active",
    inventory_model: "ROOM_BASED",
  };

  let aliceCookie: string;
  let bobCookie: string;
  let adminCookie: string;

  function mockDbSql(handler: (queryText: string, vals: any[]) => any) {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const queryText = strings.join(" ");
        if (queryText.includes("FROM sessions") || queryText.includes("sessions")) {
          return Promise.resolve([
            {
              id: "session-uuid",
              user_id: vals[0] || hostAlice.id,
              token: vals[0] || "token",
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        return handler(queryText, vals);
      }) as any
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    getMemorySessionStore().clear();

    const aliceToken = signSessionToken(hostAlice as any);
    getMemorySessionStore().set(aliceToken, {
      token: aliceToken,
      user_id: hostAlice.id,
      role: "host",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: hostAlice as any,
    });
    aliceCookie = `${SESSION_COOKIE_NAME}=${aliceToken}`;

    const bobToken = signSessionToken(hostBob as any);
    getMemorySessionStore().set(bobToken, {
      token: bobToken,
      user_id: hostBob.id,
      role: "host",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: hostBob as any,
    });
    bobCookie = `${SESSION_COOKIE_NAME}=${bobToken}`;

    const adminToken = signSessionToken(adminUser as any);
    getMemorySessionStore().set(adminToken, {
      token: adminToken,
      user_id: adminUser.id,
      role: "super_admin",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: adminUser as any,
    });
    adminCookie = `${SESSION_COOKIE_NAME}=${adminToken}`;
  });

  it("strictly prevents host Bob from modifying host Alice's property (ownership check)", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([liveProperty]);
      }
      return Promise.resolve([]);
    });

    const req = new Request(`http://localhost:3000/api/properties/${liveProperty.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: bobCookie, // Bob trying to modify Alice's property
      },
      body: JSON.stringify({
        title: "Hacked by Bob",
      }),
    });

    const res = await patchProperty(req, { params: Promise.resolve({ id: liveProperty.id }) });
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("You are not authorized to edit this property");
  });

  it("ignores non-allowlisted fields and rejects if no allowed fields are present", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([liveProperty]);
      }
      return Promise.resolve([]);
    });

    const req = new Request(`http://localhost:3000/api/properties/${liveProperty.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: aliceCookie,
      },
      body: JSON.stringify({
        owner_id: "attacker-id",
        bank_verified: true,
        admin_approved: true,
        status: "Active",
      }),
    });

    const res = await patchProperty(req, { params: Promise.resolve({ id: liveProperty.id }) });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("No valid or allowed property fields provided");
  });

  it("non-material update (e.g. wifi_speed_mbps) keeps Active status intact", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([liveProperty]);
      }
      return Promise.resolve([]);
    });

    vi.spyOn(dbModule, "getDbPool").mockReturnValue({
      query: vi.fn().mockResolvedValue({
        rows: [{ ...liveProperty, wifi_speed_mbps: 300, status: "Active" }],
      }),
    } as any);

    const req = new Request(`http://localhost:3000/api/properties/${liveProperty.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: aliceCookie,
      },
      body: JSON.stringify({
        wifiSpeedMbps: 300,
      }),
    });

    const res = await patchProperty(req, { params: Promise.resolve({ id: liveProperty.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("Active");
    expect(data.reQueuedForReview).toBe(false);
  });

  it("price updates take effect without unpublishing active listings (Requirement 7)", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([liveProperty]);
      }
      return Promise.resolve([]);
    });

    vi.spyOn(dbModule, "getDbPool").mockReturnValue({
      query: vi.fn().mockImplementation(() => {
        return Promise.resolve({
          rows: [{ ...liveProperty, nightly_price: 6500, status: "Active" }],
        });
      }),
    } as any);

    const req = new Request(`http://localhost:3000/api/properties/${liveProperty.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: aliceCookie,
      },
      body: JSON.stringify({
        nightlyPrice: 6500,
      }),
    });

    const res = await patchProperty(req, { params: Promise.resolve({ id: liveProperty.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("Active");
    expect(data.reQueuedForReview).toBe(false);
  });

  it("rejects nightly price updates outside configurable bounds (Requirement 8)", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([liveProperty]);
      }
      return Promise.resolve([]);
    });

    const req = new Request(`http://localhost:3000/api/properties/${liveProperty.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: aliceCookie,
      },
      body: JSON.stringify({
        nightlyPrice: 250, // Below min bound 500
      }),
    });

    const res = await patchProperty(req, { params: Promise.resolve({ id: liveProperty.id }) });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Nightly price must be between");
  });

  it("material changes (location, capacity, photos, title) automatically re-queue review to PENDING_REVIEW (Requirement 7)", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([liveProperty]);
      }
      return Promise.resolve([]);
    });

    let executedSql = "";
    let executedValues: any[] = [];
    vi.spyOn(dbModule, "getDbPool").mockReturnValue({
      query: vi.fn().mockImplementation((sqlText: string, params: any[]) => {
        executedSql = sqlText;
        executedValues = params;
        return Promise.resolve({
          rows: [{ ...liveProperty, max_guests: 10, status: "PENDING_REVIEW" }],
        });
      }),
    } as any);

    const req = new Request(`http://localhost:3000/api/properties/${liveProperty.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: aliceCookie,
      },
      body: JSON.stringify({
        maxGuests: 10, // Material capacity change
      }),
    });

    const res = await patchProperty(req, { params: Promise.resolve({ id: liveProperty.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("PENDING_REVIEW");
    expect(data.reQueuedForReview).toBe(true);
    expect(executedSql).toContain("status = $2");
    expect(executedValues).toContain("PENDING_REVIEW");
  });

  it("on admin approval, initializes inventory and activates room types", async () => {
    let roomTypesActivated = false;
    mockDbSql((queryText) => {
      if (queryText.includes("UPDATE properties")) {
        return Promise.resolve([liveProperty]);
      }
      if (queryText.includes("SELECT id, inventory_model FROM properties")) {
        return Promise.resolve([{ id: liveProperty.id, inventory_model: "ROOM_BASED" }]);
      }
      if (queryText.includes("UPDATE room_types")) {
        roomTypesActivated = true;
        return Promise.resolve([{ count: 2 }]);
      }
      return Promise.resolve([]);
    });

    const req = new Request(`http://localhost:3000/api/admin/properties/${liveProperty.id}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: adminCookie,
      },
      body: JSON.stringify({
        status: "Active",
        adminNotes: "Approved listing after verification.",
      }),
    });

    const res = await patchAdminStatus(req, { params: Promise.resolve({ id: liveProperty.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("Active");
    expect(roomTypesActivated).toBe(true);
  });
});

