import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { logAuditEvent } from "@/lib/auditLog";
import { sql } from "@/lib/db";
import { processAdminRefund } from "@/lib/payments/refunds";
import { resolvePaymentProblem, ResolveError } from "@/lib/finance/paymentProblems";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/finance/payment-problems/action
 * { bookingRef, action: "refund" | "cancel" | "keep", amountPaise?, reason }
 *  - refund: refund:create + step-up. Uses the normal refund pipeline (locked, capped at what is left).
 *  - cancel / keep: finance:write + step-up. Rules re-checked under lock (see resolvePaymentProblem).
 * Only for bookings that are actually in the queue. Every action is audited with the reason.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    if (!["refund", "cancel", "keep"].includes(action)) {
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
    const auth =
      action === "refund" ? await requirePermission(req, "refund:create") : await requirePermission(req, "finance:write");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;
    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const bookingRef = typeof body.bookingRef === "string" ? body.bookingRef.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!bookingRef) return NextResponse.json({ error: "bookingRef is required." }, { status: 400 });
    if (reason.length < 5) return NextResponse.json({ error: "Write a short reason (it goes in the audit log)." }, { status: 400 });
    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const [b] = await sql`
      SELECT b.id::text AS id, b.booking_ref, b.payment_review_required, b.refund_required, b.status,
             EXISTS (
               SELECT 1 FROM refunds r WHERE r.booking_id = b.id
                 AND (r.status = 'FAILED' OR (r.status IN ('PENDING', 'PROCESSING') AND r.created_at < now() - interval '1 hour'))
             ) AS bad_refund
      FROM bookings b
      WHERE b.booking_ref = ${bookingRef} OR b.id::text = ${bookingRef}
      LIMIT 1;
    `;
    if (!b) return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    const inQueue = b.payment_review_required || b.refund_required || b.status === "NEEDS_REVIEW" || b.bad_refund;
    if (!inQueue) {
      return NextResponse.json({ error: "This booking has no open payment problem." }, { status: 409 });
    }

    if (action === "refund") {
      const amountPaise = Number(body.amountPaise);
      if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
        return NextResponse.json({ error: "Enter a refund amount above zero." }, { status: 400 });
      }
      let result;
      try {
        result = await processAdminRefund({
          bookingId: b.id,
          amountInINR: amountPaise / 100,
          reason: `Payment problem: ${reason}`,
          actor: user.email || "admin",
        });
      } catch (e: any) {
        if (/exceeds available balance/i.test(String(e?.message))) {
          return NextResponse.json({ error: "That is more than is left to refund on this booking." }, { status: 409 });
        }
        if (/razorpay refund failed/i.test(String(e?.message))) {
          await logAuditEvent({
            category: "financial",
            eventType: "PAYMENT_PROBLEM_REFUND_FAILED",
            actor: user.email || "admin",
            referenceId: b.booking_ref,
            description: "Razorpay refused a refund from the payment problems queue.",
            req,
            metadata: { bookingId: b.id, amountPaise, reason },
          });
          return NextResponse.json(
            { error: "Razorpay refused the refund. It is recorded as failed; check the Razorpay dashboard." },
            { status: 502 }
          );
        }
        throw e;
      }
      await logAuditEvent({
        category: "financial",
        eventType: "PAYMENT_PROBLEM_REFUND",
        actor: user.email || "admin",
        referenceId: b.booking_ref,
        description: `Refund of ₹${(amountPaise / 100).toFixed(2)} from the payment problems queue.`,
        req,
        metadata: { bookingId: b.id, amountPaise, reason, refundId: result.refundId || null, refundStatus: result.status },
      });
      return NextResponse.json({
        success: true,
        refundStatus: result.status,
        message:
          result.status === "REFUNDED"
            ? "Refund sent to Razorpay."
            : result.status === "PENDING"
            ? "Refund recorded. The refund job will send it to Razorpay."
            : "Refund was recorded but Razorpay refused it. It shows as failed in the queue.",
      });
    }

    let outcome;
    try {
      outcome = await resolvePaymentProblem(b.booking_ref, action);
    } catch (e) {
      if (e instanceof ResolveError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
    await logAuditEvent({
      category: "financial",
      eventType: action === "cancel" ? "PAYMENT_PROBLEM_CANCELLED" : "PAYMENT_PROBLEM_RESOLVED",
      actor: user.email || "admin",
      referenceId: b.booking_ref,
      description: action === "cancel" ? "Booking closed as cancelled after refund." : "Payment problem marked resolved; booking kept.",
      req,
      metadata: { bookingId: b.id, reason, before: outcome.before, after: outcome.after },
    });
    return NextResponse.json({
      success: true,
      message: action === "cancel" ? "Booking cancelled and its nights released." : "Marked resolved. The booking stays active.",
    });
  } catch (err: any) {
    return createErrorResponse(500, "Payment problem action failed.", err);
  }
}
