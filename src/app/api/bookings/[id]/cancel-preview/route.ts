import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/apiAuth";
import { previewBookingCancellation } from "@/lib/cancellation/service";
import { createErrorResponse } from "@/lib/errors";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await context.params;

    const result = await previewBookingCancellation({
      bookingId: id,
      actorUserId: user.id ? String(user.id) : null,
      actorEmail: user.email || null,
      actorRole: user.role || "guest",
    });

    return NextResponse.json({
      success: true,
      preview: result,
    });
  } catch (err: any) {
    if (err.message?.includes("Forbidden")) {
      return createErrorResponse(403, "Forbidden: You are not authorized to preview cancellation for this booking.", err);
    }
    if (err.message?.includes("not found")) {
      return createErrorResponse(404, "Booking not found.", err);
    }
    return createErrorResponse(500, "Failed to preview cancellation.", err);
  }
}
