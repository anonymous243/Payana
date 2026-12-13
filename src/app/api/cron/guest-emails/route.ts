import { NextResponse } from "next/server";
import crypto from "crypto";
import { sql } from "@/lib/db";
import { createErrorResponse } from "@/lib/errors";
import { recordCronHeartbeat } from "@/lib/cronHeartbeat";
import { sendGuestLifecycleEmails } from "@/lib/guestLifecycleEmails";

function timingSafeCompare(a: string, b: string): boolean {
  if (!a || !b) return false;
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function GET() {
  return NextResponse.json(
    { error: "Method Not Allowed: Cron endpoints accept POST requests only." },
    { status: 405, headers: { Allow: "POST" } }
  );
}

/**
 * POST /api/cron/guest-emails (hourly): pre-arrival reminders and review requests.
 * CRON_SECRET in the Authorization (Bearer) or x-cron-secret header only.
 */
export async function POST(req: Request) {
  const startedAt = Date.now();
  try {
    const expected = process.env.CRON_SECRET;
    const authHeader = req.headers.get("authorization") || "";
    const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : (req.headers.get("x-cron-secret") || "").trim();
    if (!expected || !provided || !timingSafeCompare(provided, expected)) {
      return NextResponse.json({ error: "Unauthorized: Invalid or missing CRON_SECRET token." }, { status: 401 });
    }
    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const result = await sendGuestLifecycleEmails();
    const failed = result.preArrival.failed + result.reviewRequest.failed;

    await recordCronHeartbeat({
      jobName: "guest-emails",
      status: failed > 0 ? "failed" : "success",
      durationMs: Date.now() - startedAt,
      recordsProcessed: result.preArrival.sent + result.reviewRequest.sent,
      errorMessage: failed > 0 ? `${failed} email(s) could not be sent; they will be retried next run.` : undefined,
    });

    return NextResponse.json({ success: true, ...result, timestamp: new Date().toISOString() });
  } catch (err: any) {
    await recordCronHeartbeat({
      jobName: "guest-emails",
      status: "failed",
      durationMs: Date.now() - startedAt,
      errorMessage: err?.message || "Unknown error",
    });
    return createErrorResponse(500, "Failed to send guest emails.", err);
  }
}
