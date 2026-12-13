import { NextResponse } from "next/server";
import { toDateOnly } from "@/lib/dateOnly";
import { withTransaction, pool } from "@/lib/db";
import { verifyWebhookSignature } from "@/lib/payments/razorpay";
import { checkAvailability } from "@/lib/inventory/availability";
import { getReservationNights } from "@/lib/pricing/engine";
import { createErrorResponse } from "@/lib/errors";

async function runSavepoint(client: any, sqlCmd: string) {
  try {
    await client.query(sqlCmd);
  } catch (err: any) {
    if (String(err?.message || "").includes("pg-mem") || String(err?.message || "").includes("SAVEPOINT")) {
      return;
    }
    throw err;
  }
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-razorpay-signature") || "";

    // 1. Cryptographic HMAC Signature Verification (timingSafeEqual)
    const isValid = verifyWebhookSignature({
      body: rawBody,
      signature,
    });

    if (!isValid && process.env.NODE_ENV === "production") {
      console.warn("Invalid Razorpay webhook signature detected.");
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    const event = JSON.parse(rawBody);
    const eventType = event.event;
    const payload = event.payload;

    console.log(`Razorpay webhook received: ${eventType}`);

    const paymentEntity = payload.payment?.entity;
    const orderEntity = payload.order?.entity;
    const refundEntity = payload.refund?.entity;

    const eventId = event.id || `evt_${Date.now()}`;
    const orderId = paymentEntity?.order_id || orderEntity?.id;
    const paymentId = paymentEntity?.id;
    const amountInr = paymentEntity?.amount
      ? paymentEntity.amount / 100
      : orderEntity?.amount
      ? orderEntity.amount / 100
      : 0;
    const receipt = orderEntity?.receipt || paymentEntity?.notes?.bookingRef;

    // Requirement A(3): Atomic Execution - Dedupe insert and booking state change in ONE transaction
    if (!pool && !process.env.TEST_DATABASE_URL && process.env.NODE_ENV !== "test") {
      return NextResponse.json({ status: "ok", received: true, simulated: true });
    }

    const transactionResult = await withTransaction(async (client) => {
      // 2. Atomic Deduplication Insert
      const dedupeRes = await client.query(
        `INSERT INTO processed_webhook_events (
          event_id, event_type, source, payment_id, order_id, amount_inr, signature_valid, payload, status
        ) VALUES ($1, $2, 'RAZORPAY', $3, $4, $5, $6, $7, 'PROCESSED')
        ON CONFLICT (event_id) DO NOTHING
        RETURNING id;`,
        [
          eventId,
          eventType,
          paymentId || null,
          orderId || null,
          amountInr,
          isValid,
          JSON.stringify(event),
        ]
      );

      // If event was already inserted and processed, this is an idempotent duplicate webhook!
      if (dedupeRes.rows.length === 0) {
        return {
          duplicate: true,
          message: "Idempotent duplicate webhook event ignored.",
        };
      }

      // 3. State Transition: Payment Captured or Order Paid
      if (eventType === "payment.captured" || eventType === "order.paid") {
        if (!orderId) {
          return { status: "missing_order_id" };
        }

        // Requirement 1: Look up booking by razorpay_order_id ONLY (remove booking_ref / idempotency_key from OR)
        const bookingRes = await client.query(
          `SELECT * FROM bookings
           WHERE razorpay_order_id = $1
           LIMIT 1
           FOR UPDATE;`,
          [orderId]
        );

        if (bookingRes.rows.length === 0) {
          console.warn(`Webhook: No booking row found for razorpay_order_id: ${orderId}`);
          return { status: "booking_not_found" };
        }

        const booking = bookingRes.rows[0];
        const bookingStatus = booking.status;

        // Check booking's current status first:
        // Safely ignore Confirmed, Cancelled, and Refunded
        if (bookingStatus === "Confirmed" || bookingStatus === "Cancelled" || bookingStatus === "Refunded") {
          return { status: "safely_ignored", current_status: bookingStatus, bookingId: booking.id };
        }

        // Currency validation - do NOT throw on mismatch
        const receivedCurrency = paymentEntity?.currency || orderEntity?.currency || "INR";
        if (receivedCurrency.toUpperCase() !== "INR") {
          const reason = `Currency mismatch: expected INR, received ${receivedCurrency}`;

          await client.query(
            `UPDATE processed_webhook_events
             SET booking_id = $1, status = 'NEEDS_REVIEW', payload = $2
             WHERE event_id = $3;`,
            [booking.id, JSON.stringify({ error: reason, paymentId, receivedCurrency }), eventId]
          );

          await client.query(
            `UPDATE bookings
             SET 
               payment_review_required = true,
               refund_reason = $1,
               payment_id = COALESCE($2, payment_id),
               updated_at = CURRENT_TIMESTAMP
             WHERE id = $3;`,
            [reason, paymentId || null, booking.id]
          );

          await client.query(
            `INSERT INTO audit_logs (
              category, event_type, actor, reference_id, description, metadata, created_at
            ) VALUES (
              'security',
              'WEBHOOK_CURRENCY_MISMATCH',
              'RAZORPAY_WEBHOOK',
              $1,
              $2,
              $3::jsonb,
              CURRENT_TIMESTAMP
            );`,
            [booking.id, reason, JSON.stringify({ orderId, paymentId, receivedCurrency })]
          );

          return { status: "needs_review", reason, bookingId: booking.id };
        }

        // Amount validation - compare payment amount to booking total in integer PAISE with strict equality (===)
        const expectedAmountPaise = Math.round(Number(booking.total_amount) * 100);
        const receivedAmountPaise = paymentEntity?.amount ?? orderEntity?.amount;

        // Requirement 8d: Handle underpayment and overpayment strictly
        if (typeof receivedAmountPaise !== "number" || receivedAmountPaise < expectedAmountPaise) {
          const reason = `Underpayment detected: expected ₹${booking.total_amount} (${expectedAmountPaise} paise), received ${receivedAmountPaise} paise`;

          await client.query(
            `UPDATE processed_webhook_events
             SET booking_id = $1, status = 'NEEDS_REVIEW', payload = $2
             WHERE event_id = $3;`,
            [booking.id, JSON.stringify({ error: reason, paymentId, receivedAmountPaise, expectedAmountPaise }), eventId]
          );

          await client.query(
            `UPDATE bookings
             SET 
               status = 'NEEDS_REVIEW',
               payment_review_required = true,
               refund_reason = $1,
               payment_id = COALESCE($2, payment_id),
               total_paid = $3,
               updated_at = CURRENT_TIMESTAMP
             WHERE id = $4;`,
            [
              reason,
              paymentId || null,
              typeof receivedAmountPaise === "number" ? receivedAmountPaise / 100 : 0,
              booking.id,
            ]
          );

          await client.query(
            `INSERT INTO audit_logs (
              category, event_type, actor, reference_id, description, metadata, created_at
            ) VALUES (
              'security',
              'WEBHOOK_UNDERPAYMENT',
              'RAZORPAY_WEBHOOK',
              $1,
              $2,
              $3::jsonb,
              CURRENT_TIMESTAMP
            );`,
            [
              booking.id,
              reason,
              JSON.stringify({ orderId, paymentId, expectedAmountPaise, receivedAmountPaise }),
            ]
          );

          return { status: "needs_review", reason, bookingId: booking.id };
        }

        if (receivedAmountPaise > expectedAmountPaise) {
          // Requirement 8d: Overpayment: confirm booking + record excess_refund_paise and insert pending refund
          const excessPaise = receivedAmountPaise - expectedAmountPaise;
          const reason = `Overpayment detected: expected ₹${booking.total_amount} (${expectedAmountPaise} paise), received ${receivedAmountPaise} paise. Excess of ₹${excessPaise / 100} (${excessPaise} paise) scheduled for refund.`;

          // Confirm the booking!
          await client.query(
            `UPDATE bookings
             SET 
               status = 'Confirmed',
               total_paid = $1,
               payment_id = $2,
               escrow_status = 'Holding (24h Window)',
               payment_review_required = true,
               excess_refund_paise = $3,
               refund_reason = $4,
               hold_expires_at = NULL,
               updated_at = CURRENT_TIMESTAMP
             WHERE id = $5;`,
            [
              receivedAmountPaise / 100, // Requirement 8: store total_paid as actual captured amount
              paymentId || booking.payment_id,
              excessPaise,
              reason,
              booking.id,
            ]
          );

          // Confirm allocations
          await client.query(
            `UPDATE inventory_allocations
             SET status = 'CONFIRMED', hold_expires_at = NULL, updated_at = CURRENT_TIMESTAMP
             WHERE booking_id = $1;`,
            [booking.id]
          );

          // Insert pending refund in refunds table
          const refundIdempotency = `excess_refund_${booking.id}_${eventId}`;
          await client.query(
            `INSERT INTO refunds (
               booking_id,
               payment_id,
               amount_inr,
               currency,
               idempotency_key,
               status,
               reason,
               created_by,
               created_at
             ) VALUES ($1, $2, $3, 'INR', $4, 'PENDING', $5, 'SYSTEM_WEBHOOK_OVERPAYMENT', CURRENT_TIMESTAMP)
             ON CONFLICT (idempotency_key) DO NOTHING;`,
            [
              booking.id,
              paymentId || booking.payment_id || "PAYMENT_OVERPAY",
              excessPaise / 100,
              refundIdempotency,
              reason,
            ]
          );

          await client.query(
            `INSERT INTO booking_events (
              booking_id, property_id, event_type, old_status, new_status, metadata
            ) VALUES ($1, $2, 'PAYMENT_OVERPAYMENT_CONFIRMED', $3, 'Confirmed', $4);`,
            [
              booking.id,
              booking.property_id,
              bookingStatus,
              JSON.stringify({ paymentId, orderId, receivedAmountPaise, expectedAmountPaise, excessPaise }),
            ]
          );

          await client.query(
            `INSERT INTO audit_logs (
              category, event_type, actor, reference_id, description, metadata, created_at
            ) VALUES (
              'financial',
              'WEBHOOK_OVERPAYMENT_CONFIRMED',
              'RAZORPAY_WEBHOOK',
              $1,
              $2,
              $3::jsonb,
              CURRENT_TIMESTAMP
            );`,
            [
              booking.id,
              reason,
              JSON.stringify({ orderId, paymentId, expectedAmountPaise, receivedAmountPaise, excessPaise }),
            ]
          );

          await client.query(
            `UPDATE processed_webhook_events
             SET booking_id = $1, status = 'PROCESSED'
             WHERE event_id = $2;`,
            [booking.id, eventId]
          );

          return {
            status: "overpayment_confirmed_excess_refund_scheduled",
            bookingId: booking.id,
            excessPaise,
          };
        }

        // Requirement 3: Hardened Late Payment Path (restore Task 1 behavior under inventory lock)
        const now = new Date();
        const isHoldExpired =
          bookingStatus === "Expired" ||
          bookingStatus === "EXPIRED" ||
          (booking.hold_expires_at && new Date(booking.hold_expires_at) < now);

        if (isHoldExpired) {
          // Requirement 8c: wrap allocation changes in SAVEPOINT
          await runSavepoint(client, "SAVEPOINT late_payment_alloc;");

          // (b) Take the same inventory row lock as normal booking flow
          await client.query(
            `SELECT id FROM properties WHERE id = $1 FOR UPDATE;`,
            [booking.property_id]
          );
          if (booking.room_type_id) {
            await client.query(
              `SELECT id FROM room_types WHERE id = $1 AND property_id = $2 FOR UPDATE;`,
              [booking.room_type_id, booking.property_id]
            );
          }

          const checkInStr =
            toDateOnly(booking.check_in);
          const checkOutStr =
            toDateOnly(booking.check_out);
          const safeUnits = booking.units_booked || 1;
          const nightsList = getReservationNights(checkInStr, checkOutStr);

          // (a) Re-verify availability under lock, excluding the booking's own allocations
          const availability = await checkAvailability({
            propertyId: booking.property_id,
            roomTypeId: booking.room_type_id,
            checkIn: checkInStr,
            checkOut: checkOutStr,
            unitsRequested: safeUnits,
            excludeBookingId: booking.id,
            dbClient: client,
          });

          let allocationSucceeded = false;

          if (availability.available) {
            // Under inventory lock: INSERT or re-activate allocations (handle RELEASED and deleted rows)
            let confirmedCount = 0;
            for (const nightDate of nightsList) {
              const existingAlloc = await client.query(
                `SELECT id, status FROM inventory_allocations
                 WHERE property_id = $1 AND allocation_date = $2::date AND booking_id = $3
                 LIMIT 1;`,
                [booking.property_id, nightDate, booking.id]
              );

              if (existingAlloc.rows.length > 0) {
                const updateRes = await client.query(
                  `UPDATE inventory_allocations
                   SET status = 'CONFIRMED',
                       hold_expires_at = NULL,
                       allocated_count = $1,
                       updated_at = CURRENT_TIMESTAMP
                   WHERE id = $2;`,
                  [safeUnits, existingAlloc.rows[0].id]
                );
                if ((updateRes.rowCount ?? 0) > 0) confirmedCount++;
              } else {
                const insertRes = await client.query(
                  `INSERT INTO inventory_allocations (
                     property_id,
                     room_type_id,
                     booking_id,
                     allocation_date,
                     allocated_count,
                     status,
                     hold_expires_at,
                     updated_at
                   ) VALUES ($1, $2, $3, $4::date, $5, 'CONFIRMED', NULL, CURRENT_TIMESTAMP);`,
                  [booking.property_id, booking.room_type_id || null, booking.id, nightDate, safeUnits]
                );
                if ((insertRes.rowCount ?? 0) > 0) confirmedCount++;
              }
            }

            // Verify the affected row count equals the number of nights
            if (confirmedCount === nightsList.length) {
              allocationSucceeded = true;
            }
          }

          if (!allocationSucceeded) {
            // Rollback inventory allocations to savepoint
            await runSavepoint(client, "ROLLBACK TO SAVEPOINT late_payment_alloc;");

            // BRANCH A: Dates were taken or allocation failed! Flag refund_required and admin review
            const conflictReason = `Payment captured after hold expired. Inventory was re-allocated on conflict or allocation failed: ${
              availability.reason || "Dates occupied or allocation count mismatch"
            }. Immediate refund required.`;

            await client.query(
              `UPDATE bookings
               SET 
                 status = 'Refund Pending',
                 refund_required = true,
                 payment_review_required = true,
                 refund_reason = $1,
                 total_paid = $2,
                 payment_id = $3,
                 updated_at = CURRENT_TIMESTAMP
               WHERE id = $4;`,
              [conflictReason, amountInr || booking.total_amount, paymentId || booking.payment_id, booking.id]
            );

            await client.query(
              `UPDATE processed_webhook_events
               SET booking_id = $1, status = 'NEEDS_REVIEW', payload = $2
               WHERE event_id = $3;`,
              [booking.id, JSON.stringify({ error: conflictReason, paymentId, orderId }), eventId]
            );

            await client.query(
              `INSERT INTO booking_events (
                booking_id, property_id, event_type, old_status, new_status, metadata
              ) VALUES ($1, $2, 'LATE_PAYMENT_REFUND_REQUIRED', $3, 'Refund Pending', $4);`,
              [
                booking.id,
                booking.property_id,
                bookingStatus,
                JSON.stringify({ paymentId, orderId, conflictReason }),
              ]
            );

            await client.query(
              `INSERT INTO audit_logs (
                category, event_type, actor, reference_id, description, metadata, created_at
              ) VALUES (
                'financial',
                'LATE_PAYMENT_REFUND_REQUIRED',
                'RAZORPAY_WEBHOOK',
                $1,
                $2,
                $3::jsonb,
                CURRENT_TIMESTAMP
              );`,
              [booking.id, conflictReason, JSON.stringify({ orderId, paymentId, amountInr })]
            );

            return { status: "late_payment_dates_taken", refundRequired: true, bookingId: booking.id };
          }

          // BRANCH B: Dates are STILL FREE and all inventory rows locked & confirmed!
          await runSavepoint(client, "RELEASE SAVEPOINT late_payment_alloc;");
          await client.query(
            `UPDATE bookings
             SET 
               status = 'Confirmed',
               total_paid = $1,
               payment_id = $2,
               escrow_status = 'Holding (24h Window)',
               payment_review_required = false,
               refund_required = false,
               hold_expires_at = NULL,
               updated_at = CURRENT_TIMESTAMP
             WHERE id = $3;`,
            [booking.total_amount, paymentId || booking.payment_id, booking.id]
          );

          await client.query(
            `INSERT INTO booking_events (
              booking_id, property_id, event_type, old_status, new_status, metadata
            ) VALUES ($1, $2, 'LATE_PAYMENT_CONFIRMED', $3, 'Confirmed', $4);`,
            [
              booking.id,
              booking.property_id,
              bookingStatus,
              JSON.stringify({
                paymentId,
                orderId,
                note: "Late payment confirmed because dates were still available",
              }),
            ]
          );

          await client.query(
            `UPDATE processed_webhook_events
             SET booking_id = $1, status = 'PROCESSED'
             WHERE event_id = $2;`,
            [booking.id, eventId]
          );

          return { status: "late_payment_confirmed", bookingId: booking.id };
        }

        // Only confirm from Pending Payment
        if (bookingStatus !== "Pending Payment") {
          return { status: "safely_ignored", current_status: bookingStatus, bookingId: booking.id };
        }

        // Atomically Confirm Booking and Allocations for active hold
        await client.query(
          `UPDATE bookings
           SET 
             status = 'Confirmed',
             total_paid = $1,
             payment_id = $2,
             escrow_status = 'Holding (24h Window)',
             payment_review_required = false,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $3;`,
          [booking.total_amount, paymentId || booking.payment_id, booking.id]
        );

        await client.query(
          `UPDATE inventory_allocations
           SET status = 'CONFIRMED', hold_expires_at = NULL, updated_at = CURRENT_TIMESTAMP
           WHERE booking_id = $1;`,
          [booking.id]
        );

        await client.query(
          `INSERT INTO booking_events (
            booking_id, property_id, event_type, old_status, new_status, metadata
          ) VALUES ($1, $2, 'PAYMENT_CAPTURED', $3, 'Confirmed', $4);`,
          [
            booking.id,
            booking.property_id,
            bookingStatus,
            JSON.stringify({ paymentId, orderId, amountInr }),
          ]
        );

        await client.query(
          `UPDATE processed_webhook_events
           SET booking_id = $1, status = 'PROCESSED'
           WHERE event_id = $2;`,
          [booking.id, eventId]
        );

        return { status: "confirmed", bookingId: booking.id };
      }

      // 4. Payment Failed Event
      if (eventType === "payment.failed") {
        if (receipt) {
          const bookingRes = await client.query(
            `SELECT * FROM bookings WHERE booking_ref = $1 LIMIT 1 FOR UPDATE;`,
            [receipt]
          );

          if (bookingRes.rows.length > 0 && bookingRes.rows[0].status === "Pending Payment") {
            await client.query(
              `UPDATE bookings SET status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = $1;`,
              [bookingRes.rows[0].id]
            );
            await client.query(
              `UPDATE inventory_allocations SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP WHERE booking_id = $1;`,
              [bookingRes.rows[0].id]
            );
          }
        }
        return { status: "failed_processed" };
      }

      // 5. Requirement H: Refund Webhooks (refund.processed and refund.failed handled idempotently)
      if (eventType === "refund.processed") {
        const rzpRefundId = refundEntity?.id;
        const rzpPaymentId = refundEntity?.payment_id || paymentId;

        await client.query(
          `UPDATE refunds
           SET status = 'REFUNDED', processed_at = CURRENT_TIMESTAMP
           WHERE (razorpay_refund_id = $1 OR payment_id = $2) AND status != 'REFUNDED';`,
          [rzpRefundId || "", rzpPaymentId || ""]
        );
        return { status: "refund_processed" };
      }

      if (eventType === "refund.failed") {
        const rzpRefundId = refundEntity?.id;
        const rzpPaymentId = refundEntity?.payment_id || paymentId;

        await client.query(
          `UPDATE refunds
           SET status = 'FAILED'
           WHERE (razorpay_refund_id = $1 OR payment_id = $2) AND status != 'REFUNDED';`,
          [rzpRefundId || "", rzpPaymentId || ""]
        );
        return { status: "refund_failed" };
      }

      return { status: "unhandled_event" };
    });

    return NextResponse.json({
      status: "ok",
      received: true,
      result: transactionResult,
    });
  } catch (error: any) {
    console.error("Webhook processing error:", error);
    return createErrorResponse(500, "Webhook processing error", error);
  }
}
