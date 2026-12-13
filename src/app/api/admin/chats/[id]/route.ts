import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { getThreadForReview } from "@/lib/chat/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/chats/:id (chats:review): the full conversation as written. Only reported
 * conversations or those on disputed bookings; every view is written to the audit log.
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission(req, "chats:review");
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await context.params;
    const result = await getThreadForReview(id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_CHAT_VIEWED",
      actor: auth.user.email || String(auth.user.id),
      referenceId: result.chat.bookingRef,
      description: `Staff opened the guest-host conversation for ${result.chat.bookingRef}`,
      req,
      metadata: { conversation_id: result.chat.conversationId, reported: Boolean(result.chat.reportedAt) },
    });

    const { ok: _ok, ...thread } = result;
    return NextResponse.json(thread, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load the conversation.", err);
  }
}
