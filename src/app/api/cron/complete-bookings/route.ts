import { NextResponse } from "next/server";
import crypto from "crypto";
import { sql } from "@/lib/db";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { recordCronHeartbeat } from "@/lib/cronHeartbeat";
import { schedulePayoutsForCompletedBookings } from "@/lib/finance/payouts";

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
    // 1. Authorize: Header secret (Authorization: Bearer <secret> or x-cron-secret) ONLY.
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

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    // 2. Query and update confirmed bookings past check_out date (Idempotent update)
    // Marks 'Confirmed' or 'Checked-in' bookings where check_out date has passed as 'Completed'
    const updatedRows = await sql`
      UPDATE bookings
      SET 
        status = 'Completed',
        updated_at = CURRENT_TIMESTAMP
      WHERE 
        status IN ('Confirmed', 'confirmed', 'Checked-in', 'CheckedIn')
        AND check_out <= CURRENT_DATE
        AND COALESCE(cancellation_status, '') <> 'CANCELLATION_REVIEW'
      RETURNING id, booking_ref, property_id, guest_name, check_in, check_out;
    `;

    const completedCount = updatedRows.length;
    const completedIds = updatedRows.map((b: any) => b.id);

    // 3. Record lifecycle events for completed bookings
    for (const b of updatedRows) {
      try {
        await sql`
          INSERT INTO booking_events (
            booking_id,
            property_id,
            event_type,
            old_status,
            new_status,
            created_at
          ) VALUES (
            ${b.id},
            ${b.property_id},
            'BOOKING_COMPLETED',
            'Confirmed',
            'Completed',
            CURRENT_TIMESTAMP
          );
        `;
      } catch {
        // Continue even if booking_events table doesn't exist
      }
    }

    // 4. Audit Log completion sweep
    if (completedCount > 0) {
      await logAuditEvent({
        category: "financial",
        eventType: "BOOKINGS_AUTO_COMPLETED",
        actor: "cron/complete-bookings",
        referenceId: `cron_${Date.now()}`,
        description: `Automated checkout sweep marked ${completedCount} booking(s) as Completed.`,
        req,
        metadata: {
          completedCount,
          completedIds,
        },
      }).catch(() => {});
    }

    // 5. Schedule host payouts for Completed bookings (amount from the stored price snapshot)
    const payoutResult = await schedulePayoutsForCompletedBookings();
    if (payoutResult.scheduled + payoutResult.onHold + payoutResult.skippedNoSnapshot.length > 0) {
      await logAuditEvent({
        category: "financial",
        eventType: "PAYOUTS_SCHEDULED",
        actor: "cron/complete-bookings",
        referenceId: `cron_${Date.now()}`,
        description: `Scheduled ${payoutResult.scheduled} payout(s), ${payoutResult.onHold} on hold. ${payoutResult.skippedNoSnapshot.length} Completed booking(s) have no payout amount in their price snapshot and need manual handling.`,
        req,
        metadata: payoutResult as unknown as Record<string, unknown>,
      }).catch(() => {});
    }

    await recordCronHeartbeat({
      jobName: "complete-bookings",
      status: "success",
      durationMs: Date.now() - startedAt,
      recordsProcessed: completedCount + payoutResult.scheduled + payoutResult.onHold,
    });

    return NextResponse.json({
      success: true,
      message: `Completed bookings sweep finished: ${completedCount} booking(s) transitioned to Completed.`,
      completedCount,
      completedIds,
      payouts: {
        scheduled: payoutResult.scheduled,
        onHold: payoutResult.onHold,
        skippedNoSnapshot: payoutResult.skippedNoSnapshot,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    await recordCronHeartbeat({
      jobName: "complete-bookings",
      status: "failed",
      durationMs: Date.now() - startedAt,
      errorMessage: err?.message || "Unknown error",
    });
    return createErrorResponse(500, "Failed to execute complete bookings cron.", err);
  }
}
