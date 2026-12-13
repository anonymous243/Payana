import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import {
  MONTH_PATTERN,
  currentIstMonth,
  getHostPayoutStatement,
  hostStatementCsv,
} from "@/lib/finance/hostStatement";

export const dynamic = "force-dynamic";

/**
 * GET /api/host/payouts?month=YYYY-MM[&format=csv]
 * The signed-in host's own payout statement for a month (India time). JSON by default,
 * CSV download with format=csv. Never another host's data: host id comes from the session.
 */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "payout:view_own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const url = new URL(req.url);
    const month = url.searchParams.get("month") || currentIstMonth();
    if (!MONTH_PATTERN.test(month)) {
      return NextResponse.json({ error: "Month must look like 2026-12." }, { status: 400 });
    }

    const statement = await getHostPayoutStatement(String(user.id), month);

    if (url.searchParams.get("format") === "csv") {
      return new Response(hostStatementCsv(statement), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="payana-payout-statement-${month}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json(statement, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load payout statement.", err);
  }
}
