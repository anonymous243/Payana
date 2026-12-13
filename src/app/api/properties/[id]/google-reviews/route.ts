import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { createErrorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

export interface GoogleReviewItem {
  authorName: string;
  authorPhotoUrl?: string;
  rating: number;
  relativeTime: string;
  text: string;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const apiKey =
      process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";

    if (!apiKey) {
      return NextResponse.json({ enabled: false, reviews: [] });
    }

    if (!sql) {
      return NextResponse.json({ enabled: false, reviews: [] });
    }

    const rows = await sql`
      SELECT id, title, city, state, google_place_id
      FROM properties
      WHERE id::text = ${id}
      LIMIT 1;
    `;
    if (rows.length === 0) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }

    const prop = rows[0];
    let placeId: string = prop.google_place_id || "";

    // Resolve Place ID via Places API (New) Text Search if not saved yet
    if (!placeId) {
      const textQuery = [prop.title, prop.city, prop.state, "India"].filter(Boolean).join(", ");
      const searchRes = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "places.id",
        },
        body: JSON.stringify({ textQuery, maxResultCount: 1 }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);

      if (searchRes && searchRes.ok) {
        const searchData = await searchRes.json().catch(() => ({}));
        placeId = searchData?.places?.[0]?.id || "";
        if (placeId) {
          await sql`
            UPDATE properties SET google_place_id = ${placeId} WHERE id = ${prop.id};
          `.catch(() => {});
        }
      }
    }

    if (!placeId) {
      return NextResponse.json({ enabled: true, placeId: null, reviews: [] });
    }

    const detailsRes = await fetch(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
      {
        headers: {
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "rating,userRatingCount,googleMapsUri,reviews",
        },
        signal: AbortSignal.timeout(5000),
      }
    ).catch(() => null);

    if (!detailsRes || !detailsRes.ok) {
      return NextResponse.json({ enabled: true, placeId, reviews: [] });
    }

    const details = await detailsRes.json().catch(() => ({}));
    const rawReviews: any[] = Array.isArray(details.reviews) ? details.reviews : [];
    const reviews: GoogleReviewItem[] = rawReviews.slice(0, 5).map((r: any) => ({
      authorName: r.authorAttribution?.displayName || "Google Reviewer",
      authorPhotoUrl: r.authorAttribution?.photoUri || undefined,
      rating: Number(r.rating) || 5,
      relativeTime: r.relativePublishTimeDescription || "",
      text: r.text?.text || r.originalText?.text || "",
    }));

    return NextResponse.json(
      {
        enabled: true,
        placeId,
        rating: typeof details.rating === "number" ? details.rating : null,
        userRatingCount:
          typeof details.userRatingCount === "number" ? details.userRatingCount : null,
        googleMapsUri: details.googleMapsUri || null,
        reviews,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=7200",
        },
      }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load Google Reviews.", err);
  }
}
