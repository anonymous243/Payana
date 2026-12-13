import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { listTicketsForStaff, type StaffFilter } from "@/lib/support/service";

export const dynamic = "force-dynamic";

const FILTERS: StaffFilter[] = ["open", "waiting", "resolved", "mine", "all"];

/** GET /api/admin/support?filter=open|waiting|resolved|mine|all (messages:read). */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "messages:read");
    if (auth.errorResponse) return auth.errorResponse;
    const requested = (new URL(req.url).searchParams.get("filter") || "open") as StaffFilter;
    if (!FILTERS.includes(requested)) return NextResponse.json({ error: "Unknown filter." }, { status: 400 });
    const tickets = await listTicketsForStaff(requested, String(auth.user.id));
    return NextResponse.json({ tickets, me: String(auth.user.id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load support tickets.", err);
  }
}
