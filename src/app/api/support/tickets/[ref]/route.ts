import { NextResponse } from "next/server";
import { requireAuth, verifyCsrfOrigin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { createErrorResponse } from "@/lib/errors";
import { getMyTicket, replyAsUser } from "@/lib/support/service";
import { notifySupportTeam } from "@/lib/support/emails";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ ref: string }> };

/** GET /api/support/tickets/:ref: the user's own ticket (no internal notes). 404 if not theirs. */
export async function GET(req: Request, context: Ctx) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const { ref } = await context.params;
    const result = await getMyTicket(auth.user, ref);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const { ok: _ok, ...data } = result;
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load the support request.", err);
  }
}

/** POST /api/support/tickets/:ref { body }: the user replies (reopens a resolved ticket). */
export async function POST(req: Request, context: Ctx) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;

    const limit = await checkRateLimit({ key: `support_reply_${auth.user.id}`, limit: 30, windowSeconds: 900 });
    if (!limit.allowed) return NextResponse.json({ error: "Too many messages. Please wait a few minutes." }, { status: 429 });

    const { ref } = await context.params;
    const payload = await req.json().catch(() => ({}));
    const result = await replyAsUser(auth.user, ref, payload?.body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await notifySupportTeam({ ticketRef: result.ticketRef, subject: "User reply", isReply: true });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to send the reply.", err);
  }
}
