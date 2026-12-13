import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requireAdmin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";

export async function GET(req: Request) {
  try {
    // Requirement 10: /api/health/db is admin-only and rate-limited.
    // Public status-only check remains at /api/health.
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      "127.0.0.1";

    const rateLimit = await checkRateLimit({
      key: `health_db_${clientIp}`,
      limit: 30,
      windowSeconds: 60,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many health check requests. Rate limit exceeded." },
        { status: 429 }
      );
    }

    if (!sql) {
      return NextResponse.json(
        { status: "error" },
        { status: 503 }
      );
    }

    // Ping PostgreSQL without leaking table names, postgres version, or database names
    await sql`SELECT 1;`;

    return NextResponse.json({
      status: "connected",
    });
  } catch {
    return NextResponse.json(
      { status: "error" },
      { status: 503 }
    );
  }
}
