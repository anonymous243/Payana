import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Public uptime check for an external monitor (e.g. UptimeRobot / Better Stack), polled about
 * once a minute. 200 {"status":"ok"} when the app can reach PostgreSQL; 503 {"status":"down"}
 * otherwise, so a database outage pages the owner too. Status only: no versions, timings,
 * error text or names (detailed checks stay behind admin auth at /api/admin/health).
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  if (!sql) return NextResponse.json({ status: "down" }, { status: 503, headers });
  try {
    await Promise.race([
      sql`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);
    return NextResponse.json({ status: "ok" }, { headers });
  } catch {
    return NextResponse.json({ status: "down" }, { status: 503, headers });
  }
}
