import { NextResponse } from "next/server";
import crypto from "crypto";
import { expireStaleHolds } from "@/lib/payments/service";
import { createErrorResponse } from "@/lib/errors";
import { recordCronHeartbeat } from "@/lib/cronHeartbeat";
import { purgeExpiredRateLimits } from "@/lib/rateLimit";

function timingSafeCompare(a: string, b: string): boolean {
  if (!a || !b) return false;
  // Requirement 8: Hash both values with SHA-256 before timingSafeEqual (zero length leak)
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// Requirement: POST only. Automated cron executions must not accept GET requests (reject with 405).
export async function GET() {
  return NextResponse.json(
    { error: "Method Not Allowed: Cron endpoints accept POST requests only." },
    { status: 405, headers: { Allow: "POST" } }
  );
}

export async function POST(req: Request) {
  const startedAt = Date.now();
  try {
    // Headers only (Authorization: Bearer <secret> or x-cron-secret: <secret>)
    // Zero admin session fallback allowed.
    const expectedSecret = process.env.CRON_SECRET;
    const authHeader = req.headers.get("authorization") || "";
    const xCronSecret = req.headers.get("x-cron-secret") || "";

    let providedSecret = "";
    if (authHeader.startsWith("Bearer ")) {
      providedSecret = authHeader.slice(7).trim();
    } else if (xCronSecret) {
      providedSecret = xCronSecret.trim();
    }

    const isSecretValid =
      Boolean(expectedSecret) &&
      Boolean(providedSecret) &&
      timingSafeCompare(providedSecret, expectedSecret as string);

    if (!isSecretValid) {
      return NextResponse.json(
        { error: "Unauthorized: Invalid or missing CRON_SECRET token." },
        { status: 401 }
      );
    }

    const result = await expireStaleHolds();

    // Housekeeping; must never fail the hold sweep.
    let purgedRateLimits = 0;
    try {
      purgedRateLimits = await purgeExpiredRateLimits();
    } catch {
      console.warn("expire-holds: rate limit cleanup skipped");
    }

    await recordCronHeartbeat({
      jobName: "expire-holds",
      status: "success",
      durationMs: Date.now() - startedAt,
      recordsProcessed: result.expiredBookingsCount,
    });

    return NextResponse.json({
      success: true,
      message: `Hold expiration sweep complete: ${result.expiredBookingsCount} bookings expired, ${result.releasedAllocationsCount} allocations released.`,
      expiredBookingsCount: result.expiredBookingsCount,
      releasedAllocationsCount: result.releasedAllocationsCount,
      expiredBookingIds: result.expiredBookingIds,
      purgedRateLimits,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    await recordCronHeartbeat({
      jobName: "expire-holds",
      status: "failed",
      durationMs: Date.now() - startedAt,
      errorMessage: err?.message || "Unknown error",
    });
    return createErrorResponse(500, "Failed to execute hold expiration sweep.", err);
  }
}
