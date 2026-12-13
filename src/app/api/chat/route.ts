import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { listMyConversations } from "@/lib/chat/service";

export const dynamic = "force-dynamic";

/** GET /api/chat: the signed-in guest's or host's conversations with unread counts. */
export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const conversations = await listMyConversations(auth.user);
    const unread = conversations.reduce((n, c) => n + c.unread, 0);
    return NextResponse.json({ conversations, unread }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load messages.", err);
  }
}
