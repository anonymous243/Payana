import { NextResponse } from "next/server";
import { requireAuth, verifyCsrfOrigin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { reportConversation } from "@/lib/chat/service";

/** POST /api/chat/:ref/report { reason }: the guest or host flags the conversation for Payana staff. */
export async function POST(req: Request, context: { params: Promise<{ ref: string }> }) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;

    const limit = await checkRateLimit({ key: `chat_report_${auth.user.id}`, limit: 5, windowSeconds: 3600 });
    if (!limit.allowed) return NextResponse.json({ error: "Too many reports. Please try again later." }, { status: 429 });

    const { ref } = await context.params;
    const payload = await req.json().catch(() => ({}));
    const result = await reportConversation(ref, auth.user, payload?.reason);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    if (!result.alreadyReported) {
      // The reason is not copied into the audit log (it may contain personal details).
      await logAuditEvent({
        category: "dispute",
        eventType: "CHAT_REPORTED",
        actor: String(auth.user.id),
        referenceId: result.bookingRef,
        description: `Conversation for ${result.bookingRef} reported to Payana staff`,
        req,
      });
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to report the conversation.", err);
  }
}
