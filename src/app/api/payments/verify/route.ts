import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { verifyPaymentSignature, getRazorpayClient, isRazorpayLive } from "@/lib/payments/razorpay";
import { processPaymentCapture } from "@/lib/payments/service";
import { recordCouponUsage } from "@/lib/coupons/store";
import { sendBookingConfirmationEmail, sendHostNewBookingEmail } from "@/lib/resend";
import { sendBookingSmsAlerts } from "@/lib/sms";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { sql } from "@/lib/db";

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized: Active session required to verify payment." },
        { status: 401 }
      );
    }
    const clientIp = extractClientIp(req);

    // Rate-limit per IP and user in Postgres rate_limits table
    const rateCheck = await checkRateLimit({
      key: `rate_verify_payment_${user?.id || clientIp}`,
      limit: 20,
      windowSeconds: 60,
    });

    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many payment verification attempts. Please wait a minute." },
        { status: 429 }
      );
    }
    const body = await req.json();

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      bookingRef,
      couponCode,
      discountAmount = 0,
      paymentMethod = "UPI",
    } = body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return NextResponse.json(
        { error: "Payment verification parameters missing (order_id, payment_id, signature required)." },
        { status: 400 }
      );
    }

    // 1. Verify Cryptographic HMAC-SHA256 Signature (timingSafeEqual)
    const isValid = verifyPaymentSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    });

    if (!isValid) {
      return NextResponse.json(
        { error: "Cryptographic signature verification failed. Payment cannot be confirmed." },
        { status: 400 }
      );
    }

    // 2. Ownership check BEFORE processPaymentCapture (admins excepted)
    const userRole = String(user.role || "").toLowerCase();
    if (userRole !== "super_admin" && sql) {
      const idempotencyKey = `RZP-ORD-${razorpay_order_id}`;
      const existingRows = await sql`
        SELECT id, guest_id, guest_email, guest_phone
        FROM bookings
        WHERE booking_ref = ${bookingRef || ""}
           OR idempotency_key = ${idempotencyKey}
           OR razorpay_order_id = ${razorpay_order_id}
        LIMIT 1;
      `;
      if (existingRows && existingRows.length > 0) {
        const b = existingRows[0];
        const matchesUser =
          (b.guest_id && String(b.guest_id) === String(user.id)) ||
          (b.guest_email && user.email && b.guest_email.toLowerCase() === user.email.toLowerCase()) ||
          (b.guest_phone && user.phone && b.guest_phone === user.phone);
        if (!matchesUser) {
          return NextResponse.json(
            { error: "Forbidden: You are not authorized to confirm payments for this reservation." },
            { status: 403 }
          );
        }
      }
    }

    // 3. Ignore any client-supplied amount/currency: fetch authoritative values from Razorpay when live,
    //    or leave undefined so processPaymentCapture enforces the server-stored booking total.
    let verifiedAmountPaise: number | undefined = undefined;
    let verifiedCurrency = "INR";

    if (isRazorpayLive) {
      const rzpPayment = await getRazorpayClient().payments.fetch(razorpay_payment_id);
      if (rzpPayment && typeof rzpPayment.amount === "number") {
        verifiedAmountPaise = rzpPayment.amount;
      }
      if (rzpPayment?.currency) {
        verifiedCurrency = String(rzpPayment.currency);
      }
    }

    // 4. Atomically and Idempotently Process Payment Capture in PostgreSQL
    const captureResult = await processPaymentCapture({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      bookingRef,
      paymentMethod: `RAZORPAY_${paymentMethod.toUpperCase()}`,
      amountInPaise: verifiedAmountPaise,
      currency: verifiedCurrency,
    });

    if (!captureResult.success) {
      if (captureResult.refundRequired) {
        return NextResponse.json(
          {
            error: captureResult.refundReason || "Hold expired and dates are no longer available. Initiated refund review.",
            refundRequired: true,
            booking: captureResult.booking,
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: captureResult.error || "Failed to confirm reservation in database." },
        { status: 500 }
      );
    }

    const updatedBooking = captureResult.booking;

    // 5. If this was an idempotent replay (already confirmed), return without duplicating emails or coupon usage
    if (captureResult.alreadyConfirmed) {
      return NextResponse.json({
        success: true,
        is_idempotent_replay: true,
        message: "Payment already verified and reservation confirmed.",
        bookingRef,
        paymentId: razorpay_payment_id,
        orderId: razorpay_order_id,
        status: "Confirmed",
        escrowStatus: updatedBooking?.escrow_status || "Holding (24h Window)",
        booking: updatedBooking,
      });
    }

    // 4. Trigger asynchronous branded confirmation emails to guest and host (first confirmation only)
    if (updatedBooking) {
      try {
        const guestEmail = updatedBooking.guest_email || user?.email;
        // Show the saved server price breakdown, never guessed amounts.
        let pb: any = updatedBooking.price_breakdown;
        if (typeof pb === "string") {
          try {
            pb = JSON.parse(pb);
          } catch {
            pb = null;
          }
        }
        const rupeesFrom = (paise: unknown) =>
          Number.isFinite(Number(paise)) ? Math.round(Number(paise)) / 100 : undefined;
        const breakdownFields = pb && typeof pb === "object"
          ? {
              roomRate: rupeesFrom(pb.room_tariff_paise),
              roomGst: rupeesFrom(pb.room_gst_paise),
              cleaningFee: rupeesFrom(pb.cleaning_fee_paise) ?? 0,
              guestFee: rupeesFrom(pb.guest_fee_paise),
              guestFeeGst: rupeesFrom(pb.guest_fee_gst_paise),
            }
          : { cleaningFee: Number(updatedBooking.cleaning_fee) || 0 };
        if (guestEmail) {
          sendBookingConfirmationEmail({
            to: guestEmail,
            guestName: updatedBooking.guest_name || "Traveler",
            bookingId: updatedBooking.booking_ref || updatedBooking.id,
            propertyTitle: updatedBooking.property_title || "Payana Stay",
            propertyAddress: updatedBooking.property_address || updatedBooking.address || "Karnataka, India",
            propertyCity: updatedBooking.property_city || updatedBooking.city || "Karnataka",
            propertyCoverPhoto: updatedBooking.property_cover_photo || updatedBooking.cover_image,
            checkIn: updatedBooking.check_in,
            checkOut: updatedBooking.check_out,
            nights: Number(updatedBooking.nights) || 1,
            guests: Number(updatedBooking.guests) || 1,
            hostName: updatedBooking.host_name || "Payana Homestay Host",
            hostPhone: updatedBooking.host_phone || "",
            // total_amount is what Razorpay actually charged (after any coupon).
            totalPaid: Number(updatedBooking.total_amount || updatedBooking.total_paid) || 0,
            ...breakdownFields,
            paymentMethod,
          }).catch((err) => console.error("Guest confirmation email error:", err));
        }

        if (updatedBooking.host_email) {
          sendHostNewBookingEmail({
            to: updatedBooking.host_email,
            hostName: updatedBooking.host_name || "Host",
            propertyTitle: updatedBooking.property_title || "Payana Stay",
            bookingId: updatedBooking.booking_ref || updatedBooking.id,
            guestName: updatedBooking.guest_name || "Traveler",
            guestPhone: updatedBooking.guest_phone || "",
            checkIn: updatedBooking.check_in,
            checkOut: updatedBooking.check_out,
            nights: Number(updatedBooking.nights) || 1,
            guests: Number(updatedBooking.guests) || 1,
            hostPayout: Number(updatedBooking.net_host_payout) || 0,
          }).catch((err) => console.error("Host alert email error:", err));
        }

        // SMS alerts (Fast2SMS, DLT templates). Best-effort: skipped until the templates are set.
        sendBookingSmsAlerts({
          bookingRef: String(updatedBooking.booking_ref || updatedBooking.id),
          propertyTitle: updatedBooking.property_title || "Payana Stay",
          checkIn: String(updatedBooking.check_in || ""),
          nights: Number(updatedBooking.nights) || 1,
          guestName: updatedBooking.guest_name,
          guestPhone: updatedBooking.guest_phone,
          hostPhone: updatedBooking.host_phone,
        }).catch(() => console.error("Booking SMS alert error"));
      } catch (emailErr) {
        console.warn("Async email dispatch notice:", emailErr);
      }
    }

    // 5. Increment coupon usage once if promo code was used
    if (couponCode && discountAmount > 0) {
      try {
        await recordCouponUsage(couponCode, discountAmount);
      } catch (couponErr) {
        console.warn("Could not record coupon usage:", couponErr);
      }
    }

    return NextResponse.json({
      success: true,
      message: "Payment successfully verified and reservation confirmed.",
      bookingRef,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      status: "Confirmed",
      escrowStatus: "Holding (24h Window)",
      booking: updatedBooking,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to verify payment.", err);
  }
}
