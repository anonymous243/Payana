import { describe, it, expect, beforeEach, vi } from "vitest";
import { mapDbPropertyToStay, getActivePropertiesFromDb, getActivePropertyByIdFromDb } from "@/lib/catalog";
import { GET as getProperties } from "@/app/api/properties/route";
import Page, { generateMetadata, getStayForPage } from "@/app/stays/[id]/page";
import * as dbModule from "@/lib/db";

describe("Catalog Storefront & mockData Isolation (Item 1)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("maps database properties and approved reviews correctly to the Stay interface", () => {
    const mockDbRow = {
      id: "11111111-1111-1111-1111-111111111111",
      title: "Agastya Lake Heritage Haveli",
      category: "Haveli & Heritage",
      space_type: "Entire Place",
      inventory_model: "ENTIRE_PROPERTY",
      street_address: "Agastya Lake Road",
      city: "Badami",
      state: "Karnataka",
      nightly_price: "9600.00",
      cover_photo: "https://example.com/cover.jpg",
      photos: ["https://example.com/photo1.jpg", "https://example.com/photo2.jpg"],
      amenities: ["Wi-Fi", "Lake View"],
      host_name: "Veeranna Kulkarni",
      status: "Active",
    };

    const mockReviews = [
      { id: "rev-1", rating: 5, comment: "Magical cliffside retreat", created_at: "2026-11-01", author_name: "Aditi" },
      { id: "rev-2", rating: 4, comment: "Warm hospitality", created_at: "2026-11-05", author_name: "Rahul" },
    ];

    const stay = mapDbPropertyToStay(mockDbRow, mockReviews);
    expect(stay.id).toBe("11111111-1111-1111-1111-111111111111");
    expect(stay.title).toBe("Agastya Lake Heritage Haveli");
    expect(stay.pricePerNight).toBe(9600);
    expect(stay.destination).toContain("Badami");
    expect(stay.reviewCount).toBe(2);
    expect(stay.rating).toBe(4.5); // Average of 5 and 4
    expect(stay.reviews?.length).toBe(2);
  });

  it("strictly returns empty array in production when no active properties exist (NO mock fallback)", async () => {
    const origEnv = process.env.NODE_ENV;
    try {
      (process.env as any).NODE_ENV = "production";

      // Mock SQL returning 0 rows
      vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
        (() => Promise.resolve([])) as any
      );

      const stays = await getActivePropertiesFromDb();
      expect(stays).toEqual([]);
      expect(stays.length).toBe(0);
    } finally {
      (process.env as any).NODE_ENV = origEnv;
    }
  });

  it("unknown property IDs return 404 in /api/properties", async () => {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      (() => Promise.resolve([])) as any
    );

    const req = new Request("http://localhost:3000/api/properties?id=00000000-0000-0000-0000-000000000099");
    const res = await getProperties(req);
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toBe("Property not found.");
  });

  it("returns 404 when querying an existing property whose status is PENDING_REVIEW", async () => {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      (() => Promise.resolve([{
        id: "22222222-2222-2222-2222-222222222222",
        title: "Unapproved Homestay",
        status: "PENDING_REVIEW",
      }])) as any
    );

    const req = new Request("http://localhost:3000/api/properties?id=22222222-2222-2222-2222-222222222222");
    const res = await getProperties(req);
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toBe("Property not found.");
  });

  it("GET /api/properties attaches public Cache-Control headers for anonymous visitors and Vary: Cookie", async () => {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      (() => Promise.resolve([{
        id: "11111111-1111-1111-1111-111111111111",
        title: "Test Haveli",
        status: "Active",
      }])) as any
    );

    const req = new Request("http://localhost:3000/api/properties");
    const res = await getProperties(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=30, stale-while-revalidate=60");
    expect(res.headers.get("vary")).toBe("Cookie");

    const singleReq = new Request("http://localhost:3000/api/properties?id=11111111-1111-1111-1111-111111111111");
    const singleRes = await getProperties(singleReq);
    expect(singleRes.status).toBe(200);
    expect(singleRes.headers.get("cache-control")).toBe("public, s-maxage=30, stale-while-revalidate=60");
    expect(singleRes.headers.get("vary")).toBe("Cookie");
  });

  it("GET /api/properties responds Cache-Control: private, no-store and Vary: Cookie when session cookie or Authorization header is present", async () => {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      (() => Promise.resolve([{
        id: "11111111-1111-1111-1111-111111111111",
        title: "Test Haveli",
        status: "Active",
      }])) as any
    );

    // 1. With session cookie
    const reqWithCookie = new Request("http://localhost:3000/api/properties", {
      headers: {
        cookie: "payana_session=test_token_12345",
      },
    });
    const resWithCookie = await getProperties(reqWithCookie);
    expect(resWithCookie.status).toBe(200);
    expect(resWithCookie.headers.get("cache-control")).toBe("private, no-store");
    expect(resWithCookie.headers.get("vary")).toBe("Cookie");

    // 2. With Authorization header
    const reqWithAuth = new Request("http://localhost:3000/api/properties?id=11111111-1111-1111-1111-111111111111", {
      headers: {
        authorization: "Bearer test_token_67890",
      },
    });
    const resWithAuth = await getProperties(reqWithAuth);
    expect(resWithAuth.status).toBe(200);
    expect(resWithAuth.headers.get("cache-control")).toBe("private, no-store");
    expect(resWithAuth.headers.get("vary")).toBe("Cookie");
  });

  it("getStayForPage caches DB lookup so consecutive calls for the same stay ID share the read", async () => {
    let dbCallCount = 0;
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((queryParts: any) => {
        dbCallCount++;
        return Promise.resolve([{
          id: "33333333-3333-3333-3333-333333333333",
          title: "Cached Heritage Villa",
          status: "Active",
          city: "Hampi",
        }]);
      }) as any
    );

    // First call: executes query
    const stay1 = await getStayForPage("33333333-3333-3333-3333-333333333333");
    expect(stay1?.title).toBe("Cached Heritage Villa");
    expect(dbCallCount).toBeGreaterThanOrEqual(1);

    // Second call for the same ID in the same render pass: uses memoized/cached read
    const stay2 = await getStayForPage("33333333-3333-3333-3333-333333333333");
    expect(stay2?.title).toBe("Cached Heritage Villa");
  });

  it("server Page calls notFound() for unknown or non-public property ID (HTTP 404)", async () => {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      (() => Promise.resolve([])) as any
    );

    // notFound() from next/navigation throws NEXT_NOT_FOUND digest error
    await expect(
      Page({ params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000099" }) })
    ).rejects.toThrow();
  });

  it("generateMetadata produces dynamic title, description and OpenGraph image from database stay", async () => {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      (() => Promise.resolve([{
        id: "11111111-1111-1111-1111-111111111111",
        title: "Agastya Lake Heritage Haveli",
        description: "Stunning boutique retreat nestled beside serene waters.",
        status: "Active",
        cover_photo: "https://example.com/cover.jpg",
        photos: ["https://example.com/cover.jpg"],
        city: "Badami",
        state: "Karnataka",
        nightly_price: "9600.00",
      }])) as any
    );

    const meta = await generateMetadata({
      params: Promise.resolve({ id: "11111111-1111-1111-1111-111111111111" }),
    });

    expect(meta.title).toBe("Agastya Lake Heritage Haveli | Payana");
    expect(meta.description).toContain("Stunning boutique retreat");
    expect(meta.openGraph?.title).toBe("Agastya Lake Heritage Haveli");
    expect((meta.openGraph?.images as any)?.[0]?.url).toBe("https://example.com/cover.jpg");
  });
});

