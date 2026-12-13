import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import nextConfig from "../next.config";
import { GET as googleReviewsGet } from "@/app/api/properties/[id]/google-reviews/route";
import * as dbModule from "@/lib/db";

describe("Google Maps, Places & Reviews Integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  });
  it("allows Google Maps Embed and Places scripts in CSP headers", async () => {
    const headerRules = await nextConfig.headers!();
    const csp = headerRules.find((r) => r.source === "/:path*")!.headers.find((h) => h.key === "Content-Security-Policy")?.value || "";
    expect(csp).toContain("https://www.google.com");
    expect(csp).toContain("https://maps.googleapis.com");
  });

  it("renders GoogleStayMap on StayDetailClient with NEXT_PUBLIC_GOOGLE_MAPS_API_KEY support", () => {
    const mapSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/GoogleStayMap.tsx"),
      "utf8"
    );
    expect(mapSrc).toContain("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY");
    expect(mapSrc).toContain("https://www.google.com/maps/embed/v1/place");
    expect(mapSrc).toContain("https://www.google.com/maps/search/?api=1&query=");

    const detailSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/stays/[id]/StayDetailClient.tsx"),
      "utf8"
    );
    expect(detailSrc).toContain("<GoogleStayMap");
  });

  it("wires GoogleAddressAutocomplete in host onboarding", () => {
    const autoSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/GoogleAddressAutocomplete.tsx"),
      "utf8"
    );
    expect(autoSrc).toContain("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY");
    expect(autoSrc).toContain("maps.googleapis.com/maps/api/js");
    expect(autoSrc).toContain('country: "in"');

    const onboardSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/host/onboard/page.tsx"),
      "utf8"
    );
    expect(onboardSrc).toContain("<GoogleAddressAutocomplete");
  });

  it("returns enabled=false when Google Maps API key is unset, and fetches Place reviews when configured", async () => {
    const propId = "11111111-1111-4111-8111-111111111111";

    const disabledRes = await googleReviewsGet(
      new Request(`http://localhost:3000/api/properties/${propId}/google-reviews`),
      { params: Promise.resolve({ id: propId }) }
    );
    expect(disabledRes.status).toBe(200);
    const disabledData = await disabledRes.json();
    expect(disabledData.enabled).toBe(false);
    expect(disabledData.reviews).toEqual([]);

    process.env.GOOGLE_MAPS_API_KEY = "test_maps_key";
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any) => {
        const q = strings.join(" ");
        if (q.includes("FROM properties")) {
          return Promise.resolve([
            {
              id: propId,
              title: "Coorg Coffee Estate",
              city: "Coorg",
              state: "Karnataka",
              google_place_id: "ChIJTestPlaceId",
            },
          ]);
        }
        return Promise.resolve([]);
      }) as any
    );

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          rating: 4.9,
          userRatingCount: 42,
          googleMapsUri: "https://maps.google.com/?cid=123",
          reviews: [
            {
              rating: 5,
              relativePublishTimeDescription: "2 weeks ago",
              text: { text: "Wonderful estate stay!" },
              authorAttribution: { displayName: "Aarav", photoUri: "https://example.com/a.jpg" },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const enabledRes = await googleReviewsGet(
      new Request(`http://localhost:3000/api/properties/${propId}/google-reviews`),
      { params: Promise.resolve({ id: propId }) }
    );
    expect(enabledRes.status).toBe(200);
    const enabledData = await enabledRes.json();
    expect(enabledData.enabled).toBe(true);
    expect(enabledData.rating).toBe(4.9);
    expect(enabledData.userRatingCount).toBe(42);
    expect(enabledData.reviews[0].authorName).toBe("Aarav");
    expect(enabledData.reviews[0].text).toBe("Wonderful estate stay!");
  });
});
