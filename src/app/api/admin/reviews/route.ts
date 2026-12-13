import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { getReviewsFromDb, AdminReview } from "@/lib/reviews/store";
import { createErrorResponse } from "@/lib/errors";

export type { AdminReview };

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "reviews:read");
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") || undefined;

    const result = await getReviewsFromDb(status);

    return NextResponse.json({
      success: true,
      reviews: result.reviews,
      counts: result.counts,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch reviews.", err);
  }
}
