import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { listReviewableChats } from "@/lib/chat/service";

export const dynamic = "force-dynamic";

/** GET /api/admin/chats (chats:review): reported conversations and those on disputed bookings. No message text. */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "chats:review");
    if (auth.errorResponse) return auth.errorResponse;
    const chats = await listReviewableChats();
    return NextResponse.json({ chats }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load conversations.", err);
  }
}
