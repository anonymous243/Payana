import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  getRazorpayClient,
  RAZORPAY_KEY_ID,
  isRazorpayLive,
} from "@/lib/payments/razorpay";
import { calculateServerPricing } from "@/lib/pricing/engine";
import { validateCouponCode } from "@/lib/coupons/store";
import {
  createTransactionalBooking,
  InventoryConflictError,
  BookingValidationError,
} from "@/lib/bookings/service";
import { BookingsPausedError } from "@/lib/settings/maintenance";
import { isProduction } from "@/lib/config";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { verifyLiveTaxReadiness, getActiveGstSlabs } from "@/lib/pricing/gst";
import { getPlatformSettings } from "@/lib/settings/store";
import { bookingsPausedResponse } from "@/lib/settings/maintenance";
import { newBookingRef } from "@/lib/bookings/ref";

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const user = await getAuthenticatedUser(req);
    const clientIp = extractClientIp(req);

    // Rate-limit per IP and user in Postgres rate_limits table
    const rateCheck = await checkRateLimit({
      key: `rate_create_order_${user?.id || clientIp}`,
      limit: 15,
      windowSeconds: 60,
    });

    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many payment order attempts. Please wait a minute." },
        { status: 429 }
      );
    }

    // Maintenance mode: refuse before any Razorpay order or inventory hold is created.
    const pausedResponse = await bookingsPausedResponse();
    if (pausedResponse) return pausedResponse;

    // A signed-in guest is required: payment verify needs the same session, and the hold
    // must belong to someone.
    if (!user) {
      return NextResponse.json(
        { error: "Please sign in to complete your reservation." },
        { status: 401 }
      );
    }

    if (!sql) {
      return NextResponse.json({ error: "Booking service is unavailable." }, { status: 503 });
    }

    // Requirement 3: Live-Key Gate inside create-order
    // Refuses order creation if live Razorpay keys are active and any slab or tax setting is unconfirmed
    if (isRazorpayLive || (RAZORPAY_KEY_ID && RAZORPAY_KEY_ID.startsWith("rzp_live_"))) {
      const taxReadiness = await verifyLiveTaxReadiness();
      if (!taxReadiness.ready) {
        return NextResponse.json(
          {
            error:
              taxReadiness.reason ||
              "Live payment checkout is blocked: GST slabs and tax settings must be confirmed by a Chartered Accountant.",
            code: "TAX_UNCONFIRMED_LIVE_GATE_BLOCKED",
            unconfirmedSlabs: taxReadiness.unconfirmedSlabs,
            unconfirmedTaxSettings: taxReadiness.unconfirmedTaxSettings,
          },
          { status: 403 }
        );
      }
    }

    const body = await req.json();

    const {
      stayId,
      propertyId,
      checkIn,
      rawCheckIn,
      checkOut,
      rawCheckOut,
      guests = 2,
      guestName,
      guestEmail,
      guestPhone,
      couponCode,
      specialRequests,
      mealPlan,
      idType = "Aadhaar Card",
      idNumber,
    } = body;

    const effectiveCheckIn = (rawCheckIn || checkIn || "").trim();
    const effectiveCheckOut = (rawCheckOut || checkOut || "").trim();

    if (!effectiveCheckIn || !effectiveCheckOut) {
      return NextResponse.json(
        { error: "Check-in and check-out dates are required." },
        { status: 400 }
      );
    }

    const effectiveGuests = Math.max(1, parseInt(String(guests), 10) || 1);

    // Resolve Property & Pricing
    let basePricePerNight = 4500;
    let cleaningFee = 0;
    let propertyTitle = "Payana Heritage Stay";
    let targetPropertyUuid: string | null = null;
    let propertyState = "Karnataka";
    let hostProfile: { gst_registered?: boolean; gstin?: string } | null = null;

    {
      // Only the exact, Active property the guest chose. Never fall back to another listing
      // or to default prices.
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const requestedId = String(propertyId || stayId || "");
      if (!uuidRegex.test(requestedId)) {
        return NextResponse.json({ error: "This stay could not be found." }, { status: 404 });
      }
      {
        const matchedProps = await sql`
          SELECT * FROM properties WHERE id = ${requestedId} AND status = 'Active' LIMIT 1
        `;

        if (!matchedProps || matchedProps.length === 0) {
          return NextResponse.json({ error: "This stay is not available for booking." }, { status: 404 });
        }
        {
          const prop = matchedProps[0];
          targetPropertyUuid = prop.id;
          propertyTitle = prop.title || propertyTitle;
          propertyState = prop.state || propertyState;
          basePricePerNight = parseFloat(prop.nightly_price) || basePricePerNight;
          const parsedPropCleaning = parseFloat(prop.cleaning_fee);
          cleaningFee = Number.isFinite(parsedPropCleaning) ? parsedPropCleaning : 0;

          // Lookup host profile for GST registration and GSTIN
          const hostUserId = prop.host_id || prop.owner_id;
          if (hostUserId) {
            try {
              const hpRows = await sql`
                SELECT gstin, gst_registered, composite_scheme
                FROM host_profiles
                WHERE host_id = ${hostUserId}
                LIMIT 1;
              `;
              if (hpRows && hpRows.length > 0) {
                hostProfile = {
                  gstin: hpRows[0].gstin || null,
                  gst_registered: Boolean(hpRows[0].gst_registered),
                };
              }
            } catch (hpErr) {
              console.warn("Host profile lookup fallback in create-order:", hpErr);
            }
          }
        }
      }
    }

    // Requirement 8: Query custom calendar overrides so order price equals quote price exactly
    const customNightlyRates: Record<string, number> = {};
    if (sql && targetPropertyUuid) {
      try {
        const overrides = await sql`
          SELECT TO_CHAR(date, 'YYYY-MM-DD') as date_str, price_override_paise
          FROM property_calendar_overrides
          WHERE (property_id = ${targetPropertyUuid} OR property_id::text = ${targetPropertyUuid})
            AND date >= ${effectiveCheckIn}::date
            AND date < ${effectiveCheckOut}::date
            AND price_override_paise IS NOT NULL
            AND is_blocked = false;
        `;
        for (const ov of overrides) {
          if (ov.price_override_paise) {
            customNightlyRates[ov.date_str] = ov.price_override_paise / 100;
          }
        }
      } catch (err) {
        console.warn("Calendar overrides lookup fallback in create-order:", err);
      }
    }

    // Load active GST slabs and platform settings
    const [slabs, settings] = await Promise.all([
      getActiveGstSlabs(),
      getPlatformSettings(),
    ]);

    // Server-authoritative pricing snapshot
    const pricing = calculateServerPricing({
      nightlyPrice: basePricePerNight,
      checkIn: effectiveCheckIn,
      checkOut: effectiveCheckOut,
      guests: effectiveGuests,
      cleaningFee,
      customNightlyRates,
      slabs,
      pricesIncludeGst: Boolean(settings.prices_include_gst),
      cleaningFeeInGstTariff: Boolean(settings.cleaning_fee_in_gst_tariff),
      discountsAffectGstSlab: Boolean(settings.discounts_affect_gst_slab),
      hostProfile,
      propertyState,
      platformFeeGstRateBps: settings.platform_fee_gst_rate_bps || 1800,
      tds194oRateBps: settings.tds_194o_rate_bps,
      gstTcsRateBps: settings.gst_tcs_rate_bps,
      taxSettingsConfirmedByCa: Boolean(settings.tax_settings_confirmed_by_ca),
    });

    let couponDiscount = 0;

    if (couponCode) {
      const couponValidation = await validateCouponCode(couponCode, pricing.total_paid);
      if (couponValidation.valid) {
        couponDiscount = couponValidation.discountAmount || 0;
      }
    }

    const finalPayableInINR = Math.max(1, pricing.total_paid - couponDiscount);
    const amountInPaise = Math.round(finalPayableInINR * 100);

    // One reference for both the Razorpay order (receipt/notes) and the booking row.
    const bookingRef = newBookingRef();

    // Create Razorpay Order
    let razorpayOrderId = `order_demo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    if (!isRazorpayLive && isProduction()) {
      return NextResponse.json({ error: "Online payments are not available right now." }, { status: 503 });
    }

    if (isRazorpayLive) {
      try {
        const razorpay = getRazorpayClient();
        const order = await razorpay.orders.create({
          amount: amountInPaise,
          currency: "INR",
          receipt: bookingRef,
          notes: {
            bookingRef,
            propertyTitle,
            guestEmail: guestEmail || user?.email || "guest@payana.in",
            guestPhone: guestPhone || user?.phone || null,
            couponCode: couponCode || "NONE",
            platform: "payana.in",
          },
        });
        razorpayOrderId = order.id;
      } catch (rzpErr: any) {
        console.warn("Razorpay order creation failed:", rzpErr?.statusCode || rzpErr?.error?.code || "unknown");
        return NextResponse.json(
          { error: "Could not start the payment. Please try again in a moment." },
          { status: 502 }
        );
      }
    }

    // Create a transactional reservation with status "Pending Payment"
    // The hold must exist before the guest is sent to Razorpay. If it cannot be created, the
    // Razorpay order is simply never shown (unpaid orders expire on their own).
    let dbBooking: any = null;
    {
      try {
        const result = await createTransactionalBooking({
          booking_ref: bookingRef,
          property_id: targetPropertyUuid as string,
          units_booked: 1,
          guest_id: user?.id ? String(user.id) : null,
          guest_name: guestName || user?.full_name || "Traveler",
          guest_email: guestEmail || user?.email || null,
          guest_phone: guestPhone || user?.phone || null,
          check_in: effectiveCheckIn,
          check_out: effectiveCheckOut,
          guests: effectiveGuests,
          special_requests: specialRequests || null,
          meal_plan: mealPlan || null,
          id_type: idType,
          id_number: idNumber || null,
          payment_method: "RAZORPAY_UPI_CARDS",
          idempotency_key: `RZP-ORD-${razorpayOrderId}`,
          price_breakdown: pricing.price_breakdown,
          instant_confirm: false, // Keep in Pending Payment state until payment signature is verified
        });
        dbBooking = result.booking;
      } catch (bookingErr: any) {
        if (bookingErr instanceof InventoryConflictError) {
          return NextResponse.json(
            { error: "The selected dates are no longer available. Please select different dates." },
            { status: 409 }
          );
        }
        if (bookingErr instanceof BookingsPausedError) {
          const paused = await bookingsPausedResponse();
          if (paused) return paused;
        }
        if (bookingErr instanceof BookingValidationError) {
          return createErrorResponse(400, "These booking details are not valid for this stay.", bookingErr);
        }
        return createErrorResponse(500, "Could not reserve these dates. Please try again.", bookingErr);
      }

      if (!dbBooking?.id) {
        return createErrorResponse(500, "Could not reserve these dates. Please try again.");
      }

      // Link the Razorpay order (the webhook finds bookings by razorpay_order_id only) and
      // record the exact amount charged, so verify/webhook can check it to the paisa.
      await sql`
        UPDATE bookings
        SET razorpay_order_id = ${razorpayOrderId},
            total_amount = ${amountInPaise / 100},
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${dbBooking.id};
      `;
    }

    return NextResponse.json({
      success: true,
      orderId: razorpayOrderId,
      amount: amountInPaise,
      amountInINR: finalPayableInINR,
      currency: "INR",
      keyId: RAZORPAY_KEY_ID,
      bookingRef: dbBooking.booking_ref,
      propertyTitle,
      pricing: {
        basePrice: pricing.base_price,
        roomGst: pricing.room_gst || 0,
        cleaningFee: pricing.cleaning_fee,
        guestFee: pricing.guest_fee,
        guestFeeGst: pricing.guest_fee_gst,
        couponDiscount,
        total: finalPayableInINR,
      },
      priceBreakdown: pricing.price_breakdown,
      isLive: isRazorpayLive,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to initialize payment gateway order.", err);
  }
}
