import { NextResponse } from "next/server";
import { requirePermission, verifyCsrfOrigin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { getTicketForStaff, staffAction } from "@/lib/support/service";
import { sendSupportReplyEmail } from "@/lib/support/emails";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/support/:id (messages:read): the ticket with internal notes. */
export async function GET(req: Request, context: Ctx) {
  try {
    const auth = await requirePermission(req, "messages:read");
    if (auth.errorResponse) return auth.errorResponse;
    const { id } = await context.params;
    const result = await getTicketForStaff(id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const { ok: _ok, ...data } = result;
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load the ticket.", err);
  }
}

/**
 * POST /api/admin/support/:id (messages:write)
 *   { action: "reply", body, resolve? } | { action: "note", body }
 *   { action: "status", status } | { action: "assign", toMe: boolean }
 * Every action is audited (without the message text).
 */
export async function POST(req: Request, context: Ctx) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;
    const auth = await requirePermission(req, "messages:write");
    if (auth.errorResponse) return auth.errorResponse;

    const staffId = String(auth.user.id);
    const limit = await checkRateLimit({ key: `support_staff_${staffId}`, limit: 120, windowSeconds: 900 });
    if (!limit.allowed) return NextResponse.json({ error: "Too many actions. Please wait a moment." }, { status: 429 });

    const { id } = await context.params;
    const p = await req.json().catch(() => ({}));
    const kind = p?.action;
    const action =
      kind === "reply"
        ? { type: "reply" as const, body: p.body, resolve: Boolean(p.resolve) }
        : kind === "note"
        ? { type: "note" as const, body: p.body }
        : kind === "status"
        ? { type: "status" as const, status: p.status }
        : kind === "assign"
        ? { type: "assign" as const, assigneeId: p.toMe ? staffId : null }
        : null;
    if (!action) return NextResponse.json({ error: "Unknown action." }, { status: 400 });

    const result = await staffAction(staffId, id, action);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await logAuditEvent({
      category: "support",
      eventType: `SUPPORT_TICKET_${String(kind).toUpperCase()}`,
      actor: auth.user.email || staffId,
      referenceId: result.ticketRef,
      description: `Support ticket ${result.ticketRef}: ${kind}`,
      req,
      metadata: { before: result.before, after: result.after },
    });

    if (result.emailUser) {
      await sendSupportReplyEmail({ ticketRef: result.ticketRef, resolved: result.after.status === "RESOLVED" }).catch(() => false);
    }
    return NextResponse.json({ success: true, status: result.after.status, assignedTo: result.after.assignedTo });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update the ticket.", err);
  }
}
