import { NextResponse } from "next/server";
import crypto from "crypto";
import { reconcileStalePendingRefunds } from "@/lib/payments/refunds";
import { createErrorResponse } from "@/lib/errors";
import { recordCronHeartbeat } from "@/lib/cronHeartbeat";

function timingSafeCompare(a: string, b: string): boolean {
  if (!a || !b) return false;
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

    const result = await reconcileStalePendingRefunds();

    await recordCronHeartbeat({
      jobName: "reconcile-refunds",
      status: "success",
      durationMs: Date.now() - startedAt,
      recordsProcessed: result.reconciledCount,
    });

    return NextResponse.json({
      success: true,
      message: `Refund reconciliation sweep complete: ${result.reconciledCount} pending refunds reconciled.`,
      reconciledCount: result.reconciledCount,
      reconciledRefundIds: result.reconciledRefundIds,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    await recordCronHeartbeat({
      jobName: "reconcile-refunds",
      status: "failed",
      durationMs: Date.now() - startedAt,
      errorMessage: err?.message || "Unknown error",
    });
    return createErrorResponse(500, "Internal server error during refund reconciliation cron.", err);
  }
}

