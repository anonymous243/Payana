import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { checkAvailability } from "@/lib/inventory/availability";
import { calculateServerPricing } from "@/lib/pricing/engine";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { getAuthenticatedUser } from "@/lib/auth";
import { createErrorResponse } from "@/lib/errors";
import { getActiveGstSlabs } from "@/lib/pricing/gst";
import { getPlatformSettings } from "@/lib/settings/store";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const clientIp = extractClientIp(req);
    const user = await getAuthenticatedUser(req);

    // Rate-limit per IP and user in Postgres rate_limits table
    const rateCheck = await checkRateLimit({
      key: `rate_quote_${user?.id || clientIp}`,
      limit: 60,
      windowSeconds: 60,
    });

    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many quote requests. Please wait a minute." },
        { status: 429 }
      );
    }
    const { id } = await params;
    const body = await req.json();

    const {
      checkIn,
      checkOut,
      roomTypeId,
      unitsBooked = 1,
      guests = 1,
      discount = 0,
    } = body;

    if (!checkIn || !checkOut) {
      return NextResponse.json(
        { error: "checkIn and checkOut (YYYY-MM-DD) are required." },
        { status: 400 }
      );
    }

    // 1. Fetch Property Details
    const propRows = await sql`
      SELECT id, title, inventory_model, nightly_price, cleaning_fee, max_guests, status
      FROM properties
      WHERE id = ${id};
    `;

    if (!propRows || propRows.length === 0) {
      return NextResponse.json({ error: `Property not found with ID '${id}'.` }, { status: 404 });
    }

    const property = propRows[0];
    const inventoryModel = property.inventory_model || "ENTIRE_PROPERTY";

    let nightlyPrice = parseFloat(property.nightly_price) || 0;
    const parsedPropCleaning = parseFloat(property.cleaning_fee);
    let cleaningFee = Number.isFinite(parsedPropCleaning) ? parsedPropCleaning : 0;

    // 2. Fetch Room Type if Room-Based
    if (inventoryModel === "ROOM_BASED") {
      if (!roomTypeId) {
        const activeRooms = await sql`
          SELECT id FROM room_types WHERE property_id = ${id} AND active = true LIMIT 1;
        `;
        if (activeRooms && activeRooms.length > 0) {
          return NextResponse.json(
            { error: "roomTypeId is required for room-based property price quotes." },
            { status: 400 }
          );
        }
        // Legacy room-based listing with no room_types rows yet: fall back to property-level base price.
      } else {
        const roomRows = await sql`
          SELECT id, name, base_price, cleaning_fee, total_inventory, active
          FROM room_types
          WHERE id = ${roomTypeId} AND property_id = ${id};
        `;

        if (!roomRows || roomRows.length === 0) {
          return NextResponse.json(
            { error: `Room type '${roomTypeId}' not found for property '${id}'.` },
            { status: 404 }
          );
        }

        const roomType = roomRows[0];
        nightlyPrice = parseFloat(roomType.base_price) || 0;
        const parsedRoomCleaning = parseFloat(roomType.cleaning_fee);
        cleaningFee = Number.isFinite(parsedRoomCleaning) ? parsedRoomCleaning : 0;
      }
    }

    // 3. Evaluate Real-Time Availability
    const availability = await checkAvailability({
      propertyId: id,
      roomTypeId,
      checkIn,
      checkOut,
      unitsRequested: unitsBooked,
    });

    // 4. Query custom rate overrides from database
    const customNightlyRates: Record<string, number> = {};
    if (sql) {
      try {
        const overrides = await sql`
          SELECT TO_CHAR(date, 'YYYY-MM-DD') as date_str, price_override_paise
          FROM property_calendar_overrides
          WHERE (property_id = ${id} OR property_id::text = ${id})
            AND date >= ${checkIn}::date
            AND date < ${checkOut}::date
            AND price_override_paise IS NOT NULL
            AND is_blocked = false;
        `;
        for (const ov of overrides) {
          if (ov.price_override_paise) {
            customNightlyRates[ov.date_str] = ov.price_override_paise / 100;
          }
        }
      } catch {}
    }

    // 5. Load active GST slabs and platform settings
    const [slabs, settings] = await Promise.all([
      getActiveGstSlabs(),
      getPlatformSettings(),
    ]);

    // 6. Calculate Server-Authoritative Price Breakdown
    const quote = calculateServerPricing({
      nightlyPrice,
      checkIn,
      checkOut,
      unitsBooked,
      guests,
      cleaningFee,
      discount,
      customNightlyRates,
      slabs,
      pricesIncludeGst: Boolean(settings.prices_include_gst),
      cleaningFeeInGstTariff: Boolean(settings.cleaning_fee_in_gst_tariff),
      discountsAffectGstSlab: Boolean(settings.discounts_affect_gst_slab),
      propertyState: property.state || "Karnataka",
      platformFeeGstRateBps: settings.platform_fee_gst_rate_bps || 1800,
      tds194oRateBps: settings.tds_194o_rate_bps,
      gstTcsRateBps: settings.gst_tcs_rate_bps,
      taxSettingsConfirmedByCa: Boolean(settings.tax_settings_confirmed_by_ca),
    });

    return NextResponse.json({
      success: true,
      available: availability.available,
      availability_reason: availability.reason,
      property_id: id,
      inventory_model: inventoryModel,
      room_type_id: roomTypeId || null,
      quote,
      priceBreakdown: quote.price_breakdown,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to generate price quote.", err);
  }
}

