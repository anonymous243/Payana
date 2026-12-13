import { NextResponse } from "next/server";
import { requireAuth, verifyCsrfOrigin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { createTicket, listMyTickets, TICKET_CATEGORIES } from "@/lib/support/service";
import { notifySupportTeam } from "@/lib/support/emails";

export const dynamic = "force-dynamic";

/** GET /api/support/tickets: the signed-in guest's or host's tickets, plus the category list. */
export async function GET(req: Request) {
  try {
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;
    const tickets = await listMyTickets(auth.user);
    return NextResponse.json({ tickets, categories: TICKET_CATEGORIES }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load your support requests.", err);
  }
}

/** POST /api/support/tickets { category, subject, body, bookingRef? }: open a ticket. 5 per hour. */
export async function POST(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;
    const auth = await requireAuth(req);
    if (auth.errorResponse) return auth.errorResponse;

    const limit = await checkRateLimit({
      key: `support_create_${auth.user.id}_${extractClientIp(req)}`,
      limit: 5,
      windowSeconds: 3600,
    });
    if (!limit.allowed) {
      return NextResponse.json({ error: "You have opened several requests recently. Please reply on an existing one or try later." }, { status: 429 });
    }

    const payload = await req.json().catch(() => ({}));
    const result = await createTicket(auth.user, payload || {});
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await notifySupportTeam({ ticketRef: result.ticketRef, subject: String(payload?.subject || "").slice(0, 150), isReply: false });
    return NextResponse.json({ success: true, ticketRef: result.ticketRef });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to open the support request.", err);
  }
}
