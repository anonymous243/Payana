import { NextResponse } from "next/server";
import { sql, withTransaction } from "@/lib/db";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { isValidPincode } from "@/lib/validation/pincode";
import { cleanOtherListingUrls } from "@/lib/validation/otherListings";
import { toHHMM } from "@/lib/validation/time";
import { getAuthenticatedUser } from "@/lib/auth";
import { hasUsersAvatarColumn } from "@/lib/account/profile";
import { canViewListing, viewListing, isListingStaff } from "@/lib/properties/publicView";

function getPublicPropertiesCacheHeaders(req: Request, hostId?: string | null): Record<string, string> {
  const authHeader = req.headers.get("authorization");
  const cookieHeader = req.headers.get("cookie") || "";
  const hasSessionCookie = Boolean(
    cookieHeader &&
    (/(?:^|;\s*)(?:payana_session|session|_session|token)=/i.test(cookieHeader) ||
     cookieHeader.includes("payana_session") ||
     cookieHeader.includes("session"))
  );

  if (authHeader || hasSessionCookie || hostId) {
    return {
      "Cache-Control": "private, no-store",
      "Vary": "Cookie",
    };
  }

  return {
    "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
    "Vary": "Cookie",
  };
}

export async function GET(req: Request) {
  try {
    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const { searchParams } = new URL(req.url);
    const hostId = searchParams.get("hostId");
    const id = searchParams.get("id");

    // Only signed-in callers can see more than public listings; looked up when it can matter.
    const caller = hostId || id || req.headers.get("cookie") ? await getAuthenticatedUser(req).catch(() => null) : null;

    // ?hostId= lists a host's listings in every status: only for that host or staff.
    if (hostId && !(caller && (String(caller.id) === hostId || isListingStaff(caller)))) {
      return NextResponse.json({ error: caller ? "Forbidden." : "Sign in required." }, { status: caller ? 403 : 401 });
    }

    const hasAvatar = await hasUsersAvatarColumn();

    if (id) {
      const propRows = hasAvatar
        ? await sql`
            SELECT p.*, u.full_name as host_name, u.avatar_url as host_avatar 
            FROM properties p
            LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
            WHERE p.id = ${id} OR p.id::text = ${id}
            LIMIT 1;
          `
        : await sql`
            SELECT p.*, u.full_name as host_name 
            FROM properties p
            LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
            WHERE p.id = ${id} OR p.id::text = ${id}
            LIMIT 1;
          `;
      if (propRows.length === 0) {
        return NextResponse.json({ error: "Property not found." }, { status: 404 });
      }

      const prop = propRows[0];
      // Non-public listings exist only for their host and staff (same 404 as a missing id).
      if (!canViewListing(caller, prop)) {
        return NextResponse.json({ error: "Property not found." }, { status: 404 });
      }

      if (prop.inventory_model === "ROOM_BASED") {
        const roomTypes = await sql`
          SELECT * FROM room_types WHERE property_id = ${prop.id} AND active = true ORDER BY base_price ASC;
        `;
        prop.room_types = roomTypes;
      }

      // Attach approved reviews
      let reviews: any[] = [];
      try {
        reviews = await sql`
          SELECT r.*, u.full_name as author_name
          FROM reviews r
          LEFT JOIN users u ON r.user_id = u.id
          WHERE r.property_id::text = ${String(prop.id)} AND r.status = 'APPROVED'
          ORDER BY r.created_at DESC;
        `;
      } catch {}
      prop.reviews = reviews;

      const cacheHeaders = getPublicPropertiesCacheHeaders(req, hostId);
      return NextResponse.json({ property: viewListing(caller, prop) }, { headers: cacheHeaders });
    }

    let query = hasAvatar
      ? sql`
          SELECT p.*, u.full_name as host_name, u.avatar_url as host_avatar 
          FROM properties p
          LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
          WHERE p.status ILIKE 'active' OR p.status ILIKE 'published'
          ORDER BY p.created_at DESC;
        `
      : sql`
          SELECT p.*, u.full_name as host_name 
          FROM properties p
          LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
          WHERE p.status ILIKE 'active' OR p.status ILIKE 'published'
          ORDER BY p.created_at DESC;
        `;

    if (hostId) {
      query = hasAvatar
        ? sql`
            SELECT p.*, u.full_name as host_name, u.avatar_url as host_avatar 
            FROM properties p
            LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
            WHERE p.host_id::text = ${hostId} OR p.owner_id::text = ${hostId}
            ORDER BY p.created_at DESC;
          `
        : sql`
            SELECT p.*, u.full_name as host_name 
            FROM properties p
            LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
            WHERE p.host_id::text = ${hostId} OR p.owner_id::text = ${hostId}
            ORDER BY p.created_at DESC;
          `;
    }

    const properties = await query;

    // Attach room types for room-based properties
    const roomBasedIds = properties
      .filter((p: any) => p.inventory_model === "ROOM_BASED")
      .map((p: any) => p.id);

    if (roomBasedIds.length > 0) {
      const allRoomTypes = await sql`
        SELECT * FROM room_types 
        WHERE property_id = ANY(${roomBasedIds}) AND active = true
        ORDER BY base_price ASC;
      `;
      const roomMap = new Map<string, any[]>();
      for (const rt of allRoomTypes) {
        const list = roomMap.get(rt.property_id) || [];
        list.push(rt);
        roomMap.set(rt.property_id, list);
      }
      for (const p of properties) {
        if (p.inventory_model === "ROOM_BASED") {
          p.room_types = roomMap.get(p.id) || [];
        }
      }
    }

    const cacheHeaders = getPublicPropertiesCacheHeaders(req, hostId);
    return NextResponse.json(
      { properties: properties.map((p: any) => viewListing(caller, p)) },
      { headers: cacheHeaders }
    );
  } catch (err: any) {
    console.error("GET /api/properties error:", err);
    return NextResponse.json({ error: "Failed to fetch properties." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    // 1. Mandatory Session Authentication (Host or Admin)
    const auth = await requirePermission(req, "stays:own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json();
    const {
      title,
      category,
      spaceType = "Entire Place",
      inventoryModel = "ENTIRE_PROPERTY",
      streetAddress,
      landmark,
      city,
      state,
      pincode,
      nightlyPrice,
      cleaningFee = 0,
      maxGuests = 2,
      bedrooms = 1,
      beds = 1,
      bathrooms = 1,
      amenities = [],
      coverPhoto,
      photos = [],
      description,
      checkInTime,
      checkOutTime,
      wifiSpeedMbps,
      zeroChoreGuarantee = false,
      roomTypes = [],
      listedElsewhere,
      otherListingUrls = [],
    } = body;

    if (!title || !category || !city || !state || !streetAddress || !pincode) {
      return NextResponse.json(
        { error: "Missing required property fields (title, category, city, state, streetAddress, pincode)." },
        { status: 400 }
      );
    }

    if (!isValidPincode(pincode)) {
      return NextResponse.json({ error: "Enter a valid 6-digit pincode." }, { status: 400 });
    }

    if (typeof listedElsewhere !== "boolean") {
      return NextResponse.json(
        { error: "Tell us whether this property is listed on other booking sites (yes or no)." },
        { status: 400 }
      );
    }
    const otherLinks = cleanOtherListingUrls(otherListingUrls);
    if (otherLinks.error) {
      return NextResponse.json({ error: otherLinks.error }, { status: 400 });
    }

    const normalizedModel = inventoryModel === "ROOM_BASED" ? "ROOM_BASED" : "ENTIRE_PROPERTY";
    const safeNightlyPrice = Math.max(0, parseFloat(nightlyPrice) || 0);

    return await withTransaction(async (client) => {
      // Server strictly enforces PENDING_REVIEW status on creation (ignores any client status)
      const propInsertSql = `
        INSERT INTO properties (
          host_id,
          owner_id,
          title,
          category,
          space_type,
          inventory_model,
          inventory_type,
          street_address,
          landmark,
          city,
          state,
          pincode,
          nightly_price,
          cleaning_fee,
          max_guests,
          bedrooms,
          beds,
          bathrooms,
          amenities,
          cover_photo,
          photos,
          description,
          check_in_time,
          check_out_time,
          cancellation_policy,
          wifi_speed_mbps,
          zero_chore_guarantee,
          host_name,
          host_phone,
          listed_elsewhere,
          other_listing_urls,
          status
        ) VALUES (
          $1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
          $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, 'PENDING_REVIEW'
        ) RETURNING *;
      `;

      const propValues = [
        user.id,
        title,
        category,
        spaceType,
        normalizedModel,
        normalizedModel === "ROOM_BASED" ? "rooms" : "entire",
        streetAddress,
        landmark || null,
        city,
        state,
        String(pincode).split(" ").join(""),
        safeNightlyPrice,
        cleaningFee,
        maxGuests,
        bedrooms,
        beds,
        bathrooms,
        amenities,
        // Never a stock photo: a listing without photos stays photo-less (admin review flags it).
        coverPhoto || (Array.isArray(photos) && photos[0]) || null,
        photos,
        description || null,
        // DB constraint requires "HH:MM"; the form used to send "02:00 PM".
        toHHMM(checkInTime, "14:00"),
        toHHMM(checkOutTime, "11:00"),
        // Policies come from cancellation_policies (cancellation_policy_id), set by Payana, not free text.
        null,
        // Unknown stays unknown: no invented 100 Mbps (it fed the "Fast Wi-Fi" filter).
        Number.isFinite(Number(wifiSpeedMbps)) && Number(wifiSpeedMbps) > 0 ? Math.round(Number(wifiSpeedMbps)) : null,
        zeroChoreGuarantee,
        user.full_name || "Verified Host",
        // Host phone is not stored on the (publicly readable) listing; ownership uses host_id.
        null,
        listedElsewhere,
        listedElsewhere ? otherLinks.urls : [],
      ];

      const propRes = await client.query(propInsertSql, propValues);
      const createdProp = propRes.rows[0];

      // If room-based, insert initial room types (or a default Standard Room if none supplied)
      const createdRoomTypes = [];
      if (normalizedModel === "ROOM_BASED") {
        const roomList =
          Array.isArray(roomTypes) && roomTypes.length > 0
            ? roomTypes
            : [{ name: "Standard Room", maxOccupancy: maxGuests, totalInventory: 1, basePrice: safeNightlyPrice, cleaning_fee: cleaningFee, amenities: [] }];
        for (const rt of roomList) {
          const rtRes = await client.query(
            `INSERT INTO room_types (
              property_id,
              name,
              description,
              max_occupancy,
              adult_capacity,
              child_capacity,
              total_inventory,
              base_price,
              cleaning_fee,
              amenities,
              active
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true) RETURNING *`,
            [
              createdProp.id,
              rt.name || "Standard Room",
              rt.description || null,
              rt.maxOccupancy || rt.maxGuests || rt.max_occupancy || 2,
              rt.adult_capacity || 2,
              rt.child_capacity || 1,
              rt.totalInventory || rt.total_inventory || rt.units || 1,
              rt.basePrice || rt.pricePerNight || rt.base_price || safeNightlyPrice,
              rt.cleaning_fee || 0,
              rt.amenities || [],
            ]
          );
          createdRoomTypes.push(rtRes.rows[0]);
        }
      }

      createdProp.room_types = createdRoomTypes;
      return NextResponse.json({ success: true, property: createdProp }, { status: 201 });
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to create property.", err);
  }
}

