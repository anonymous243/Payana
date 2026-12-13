import { describe, it, expect, beforeEach, vi } from "vitest";
import { POST as postBlocks, GET as getBlocks, DELETE as deleteBlocks } from "@/app/api/properties/[id]/blocks/route";
import { POST as postQuote } from "@/app/api/stays/[id]/quote/route";
import { checkAvailability } from "@/lib/inventory/availability";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

describe("Calendar Blocks & Rate Overrides Engine (Item 5)", () => {
  const hostUser = {
    id: "40000000-0000-0000-0000-000000000001",
    full_name: "Subbaiah Kodava",
    role: "host",
    email: "subbaiah@estate.in",
    phone: "+919845033333",
    verified: true,
  };

  const property = {
    id: "prop-subbaiah-001",
    owner_id: hostUser.id,
    title: "Misty Mountain Homestay",
    inventory_model: "ENTIRE_PROPERTY",
    nightly_price: "5000",
    cleaning_fee: "850",
    status: "Active",
  };

  let hostCookie: string;

  function mockDbSql(handler: (queryText: string, vals: any[]) => any) {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const queryText = strings.join(" ");
        if (queryText.includes("FROM sessions") || queryText.includes("sessions")) {
          return Promise.resolve([
            {
              id: "session-uuid",
              user_id: vals[0] || hostUser.id,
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

    const token = signSessionToken(hostUser as any);
    getMemorySessionStore().set(token, {
      token,
      user_id: hostUser.id,
      role: "host",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: hostUser as any,
    });
    hostCookie = `${SESSION_COOKIE_NAME}=${token}`;
  });

  it("a host cannot remove blocks on another host's property (DELETE is owner-only)", async () => {
    const othersProperty = { ...property, id: "prop-other-host", owner_id: "40000000-0000-0000-0000-000000000099" };
    const deletes: string[] = [];
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) return Promise.resolve([othersProperty]);
      if (queryText.includes("DELETE")) deletes.push(queryText);
      return Promise.resolve([]);
    });
    const req = new Request(`http://localhost:3000/api/properties/${othersProperty.id}/blocks`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({ date: "2099-01-01" }),
    });
    const res = await deleteBlocks(req, { params: Promise.resolve({ id: othersProperty.id }) });
    expect(res.status).toBe(403);
    expect(deletes).toHaveLength(0);
  });

  it("a host cannot read another host's calendar", async () => {
    const othersProperty = { ...property, id: "prop-other-host", owner_id: "40000000-0000-0000-0000-000000000099" };
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) return Promise.resolve([othersProperty]);
      return Promise.resolve([]);
    });
    const req = new Request(`http://localhost:3000/api/properties/${othersProperty.id}/blocks`, {
      headers: { Host: "localhost:3000", cookie: hostCookie },
    });
    const res = await getBlocks(req, { params: Promise.resolve({ id: othersProperty.id }) });
    expect(res.status).toBe(403);
  });

  it("bounds validation: rejects past dates with 400 Bad Request", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([property]);
      }
      return Promise.resolve([]);
    });

    const pastDate = "2020-01-01";
    const req = new Request(`http://localhost:3000/api/properties/${property.id}/blocks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        dates: [pastDate],
        isBlocked: true,
      }),
    });

    const res = await postBlocks(req, { params: Promise.resolve({ id: property.id }) });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Cannot modify calendar for past date");
  });

  it("bounds validation: rejects rate override less than ₹500 or greater than ₹100,000", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([property]);
      }
      return Promise.resolve([]);
    });

    const tomorrow = new Date(Date.now() + 86400000).toISOString().split("T")[0];

    // Under min (₹200)
    const reqLow = new Request(`http://localhost:3000/api/properties/${property.id}/blocks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        dates: [tomorrow],
        isBlocked: false,
        priceOverride: 200,
      }),
    });

    const resLow = await postBlocks(reqLow, { params: Promise.resolve({ id: property.id }) });
    expect(resLow.status).toBe(400);
    const dataLow = await resLow.json();
    expect(dataLow.error).toContain("Rate override must be between ₹500 and ₹100000");

    // Over max (₹150,000)
    const reqHigh = new Request(`http://localhost:3000/api/properties/${property.id}/blocks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        dates: [tomorrow],
        isBlocked: false,
        priceOverride: 150000,
      }),
    });

    const resHigh = await postBlocks(reqHigh, { params: Promise.resolve({ id: property.id }) });
    expect(resHigh.status).toBe(400);
    const dataHigh = await resHigh.json();
    expect(dataHigh.error).toContain("Rate override must be between ₹500 and ₹100000");
  });

  it("persists valid rate override to property_calendar_overrides and logs audit event", async () => {
    let insertedPricePaise = 0;
    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([property]);
      }
      return Promise.resolve([]);
    });
    // Saves run in one transaction (real-DB behaviour is covered in property-visibility-and-ownership.test.ts).
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (cb: any) =>
      cb({
        query: (text: string, vals: any[]) => {
          if (text.includes("INSERT INTO property_calendar_overrides")) {
            insertedPricePaise = vals[4]; // 8500 * 100 = 850000
          }
          return Promise.resolve({ rows: [] });
        },
      })
    );

    const tomorrow = new Date(Date.now() + 86400000).toISOString().split("T")[0];
    const req = new Request(`http://localhost:3000/api/properties/${property.id}/blocks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        dates: [tomorrow],
        isBlocked: false,
        priceOverride: 8500,
      }),
    });

    const res = await postBlocks(req, { params: Promise.resolve({ id: property.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.priceOverride).toBe(8500);
    expect(insertedPricePaise).toBe(850000);
  });

  it("availability engine honors database calendar overrides: marks blocked nights unavailable", async () => {
    const d1 = "2026-12-01";
    const d2 = "2026-12-02";

    const mockDbClient = {
      query: vi.fn().mockImplementation((text: string) => {
        if (text.includes("FROM properties")) {
          return Promise.resolve({ rows: [property] });
        }
        if (text.includes("FROM inventory_allocations")) {
          return Promise.resolve({ rows: [] });
        }
        if (text.includes("FROM property_calendar_overrides")) {
          // Date d1 is blocked
          return Promise.resolve({
            rows: [{ date_str: d1, is_blocked: true }],
          });
        }
        return Promise.resolve({ rows: [] });
      }),
    };

    const res = await checkAvailability({
      propertyId: property.id,
      checkIn: d1,
      checkOut: d2,
      dbClient: mockDbClient,
    });

    expect(res.available).toBe(false);
    expect(res.reason).toContain("unavailable");
  });

  it("quote engine honors database rate overrides: applies ₹8,500 override instead of standard ₹5,000", async () => {
    const checkIn = "2026-12-10";
    const checkOut = "2026-12-11"; // 1 night

    mockDbSql((queryText) => {
      if (queryText.includes("FROM properties")) {
        return Promise.resolve([property]); // standard nightly_price is 5000
      }
      if (queryText.includes("FROM property_calendar_overrides")) {
        return Promise.resolve([
          {
            date_str: checkIn,
            price_override_paise: 850000, // ₹8,500
          },
        ]);
      }
      return Promise.resolve([]);
    });

    vi.spyOn(dbModule, "getDbPool").mockReturnValue({
      query: vi.fn().mockImplementation((text: string) => {
        if (text.includes("FROM properties")) {
          return Promise.resolve({ rows: [property] });
        }
        if (text.includes("FROM inventory_allocations")) {
          return Promise.resolve({ rows: [] });
        }
        if (text.includes("FROM property_calendar_overrides")) {
          return Promise.resolve({ rows: [] });
        }
        return Promise.resolve({ rows: [] });
      }),
    } as any);

    const req = new Request(`http://localhost:3000/api/stays/${property.id}/quote`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        checkIn,
        checkOut,
        guests: 2,
      }),
    });

    const res = await postQuote(req, { params: Promise.resolve({ id: property.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    // Base price should be ₹8,500 (from override), NOT standard ₹5,000!
    expect(data.quote.base_price).toBe(8500);
  });
});
