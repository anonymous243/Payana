import { NextResponse } from "next/server";
import { requireAuth, verifyCsrfOrigin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { getThread, sendMessage } from "@/lib/chat/service";
import { sendNewMessageEmail } from "@/lib/chat/emails";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ ref: string }> };

/** GET /api/chat/:ref: the thread for the booking's guest or host (same 404 for "missing" and "not yours"). */
export async function GET(req: Request, context: Ctx) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;

    const limit = await checkRateLimit({ key: `chat_read_${auth.user.id}`, limit: 240, windowSeconds: 900 });
    if (!limit.allowed) return NextResponse.json({ error: "Too many requests. Please wait a moment." }, { status: 429 });

    const { ref } = await context.params;
    const result = await getThread(ref, auth.user);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const { ok: _ok, ...thread } = result;
    return NextResponse.json(thread, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load messages.", err);
  }
}

/** POST /api/chat/:ref { body }: send a message. 30 messages per 15 minutes per person. */
export async function POST(req: Request, context: Ctx) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;

    const limit = await checkRateLimit({
      key: `chat_send_${auth.user.id}_${extractClientIp(req)}`,
      limit: 30,
      windowSeconds: 900,
    });
    if (!limit.allowed) {
      return NextResponse.json({ error: "You are sending messages too quickly. Please wait a few minutes." }, { status: 429 });
    }

    const { ref } = await context.params;
    const payload = await req.json().catch(() => ({}));
    const result = await sendMessage(ref, auth.user, payload?.body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    if (result.notify) {
      await sendNewMessageEmail(result.notify).catch(() => false);
    }
    return NextResponse.json({ success: true, messageId: result.messageId });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to send the message.", err);
  }
}
