import { NextResponse } from "next/server";
import { sql, getDbPool } from "@/lib/db";
import { requirePermission, hasPermission, verifyCsrfOrigin } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { getNightlyPriceBounds } from "@/lib/settings/store";
import { getAuthenticatedUser } from "@/lib/auth";
import { hasUsersAvatarColumn } from "@/lib/account/profile";
import { canViewListing, viewListing, isListingOwner } from "@/lib/properties/publicView";

const ALLOWED_FIELDS = new Set([
  "title",
  "description",
  "category",
  "space_type",
  "street_address",
  "landmark",
  "city",
  "state",
  "pincode",
  "nightly_price",
  "cleaning_fee",
  "max_guests",
  "bedrooms",
  "beds",
  "bathrooms",
  "amenities",
  "cover_photo",
  "photos",
  "check_in_time",
  "check_out_time",
  "cancellation_policy",
  "wifi_speed_mbps",
  "zero_chore_guarantee",
]);

// Requirement 7: Only identity, location, capacity and photos changes re-queue review.
// Price changes take effect immediately without unpublishing active listings.
const MATERIAL_FIELDS = new Set([
  // Identity
  "title",
  // Location
  "street_address",
  "landmark",
  "city",
  "state",
  "pincode",
  // Capacity
  "max_guests",
  "bedrooms",
  "beds",
  "bathrooms",
  // Photos
  "cover_photo",
  "photos",
]);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const hasAvatar = await hasUsersAvatarColumn();

    const rows = hasAvatar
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

    const caller = await getAuthenticatedUser(req).catch(() => null);
    if (rows.length === 0 || !canViewListing(caller, rows[0])) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }

    return NextResponse.json(
      { success: true, property: viewListing(caller, rows[0]) },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to retrieve property.", err);
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const auth = await requirePermission(req, "stays:own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await params;

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    // 1. Fetch current property & verify ownership
    const currentRows = await sql`
      SELECT * FROM properties 
      WHERE id = ${id} OR id::text = ${id}
      LIMIT 1;
    `;

    if (currentRows.length === 0) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }

    const currentProp = currentRows[0];
    const isOwner = isListingOwner(user, currentProp);

    const isAdmin =
      hasPermission(user.role, "stays:write") ||
      hasPermission(user.role, "stays:moderate");

    if (!isOwner && !isAdmin) {
      return NextResponse.json(
        { error: "Forbidden: You are not authorized to edit this property." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));

    // 2. Filter input through ALLOWED_FIELDS allowlist
    const updates: Record<string, any> = {};
    let hasMaterialChanges = false;

    for (const [key, value] of Object.entries(body)) {
      // Map camelCase to snake_case if necessary
      const snakeKey = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
      if (ALLOWED_FIELDS.has(snakeKey)) {
        updates[snakeKey] = value;
        if (MATERIAL_FIELDS.has(snakeKey)) {
          // Check if value actually changed
          if (JSON.stringify(value) !== JSON.stringify(currentProp[snakeKey])) {
            hasMaterialChanges = true;
          }
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: "No valid or allowed property fields provided to update." },
        { status: 400 }
      );
    }

    // Validate nightly price bounds if provided (configurable via settings)
    if (updates.nightly_price !== undefined) {
      const priceNum = parseFloat(updates.nightly_price);
      const bounds = await getNightlyPriceBounds();
      if (isNaN(priceNum) || priceNum < bounds.min || priceNum > bounds.max) {
        return NextResponse.json(
          {
            error: `Nightly price must be between ₹${bounds.min.toLocaleString("en-IN")} and ₹${bounds.max.toLocaleString("en-IN")}.`,
          },
          { status: 400 }
        );
      }
    }

    // 3. Material changes re-queue review: if currently Active/Published, revert to PENDING_REVIEW
    let nextStatus = currentProp.status;
    const isCurrentlyLive =
      currentProp.status === "Active" ||
      currentProp.status === "Published" ||
      currentProp.status === "published";

    if (hasMaterialChanges && isCurrentlyLive) {
      nextStatus = "PENDING_REVIEW";
      updates.status = "PENDING_REVIEW";
    }

    // 4. Execute atomic update
    const setClauses: string[] = [];
    const values: any[] = [];
    let idx = 1;

    for (const [col, val] of Object.entries(updates)) {
      setClauses.push(`${col} = $${idx}`);
      values.push(val);
      idx++;
    }

    setClauses.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);

    const updateSql = `
      UPDATE properties
      SET ${setClauses.join(", ")}
      WHERE id = $${idx} OR id::text = $${idx}
      RETURNING *;
    `;

    const pool = getDbPool();
    const res = await pool.query(updateSql, values);
    const updatedProperty = res.rows[0];

    // 5. Dedicated price change audit logging
    const isPriceChanged =
      (updates.nightly_price !== undefined && updates.nightly_price != currentProp.nightly_price) ||
      (updates.cleaning_fee !== undefined && updates.cleaning_fee != currentProp.cleaning_fee);

    if (isPriceChanged) {
      await logAuditEvent({
        category: "property",
        eventType: "PROPERTY_PRICE_UPDATED",
        actor: user.email || String(user.id),
        referenceId: String(id),
        description: `Pricing updated for property ${id}. Nightly price: ₹${updates.nightly_price ?? currentProp.nightly_price} (was ₹${currentProp.nightly_price}). Status preserved as ${nextStatus}.`,
        req,
        metadata: {
          propertyId: id,
          oldNightlyPrice: currentProp.nightly_price,
          newNightlyPrice: updates.nightly_price,
          oldCleaningFee: currentProp.cleaning_fee,
          newCleaningFee: updates.cleaning_fee,
          status: nextStatus,
        },
      }).catch(() => {});
    }

    // 6. Audit Logging for general update
    await logAuditEvent({
      category: "property",
      eventType: "PROPERTY_UPDATED",
      actor: user.email || String(user.id),
      referenceId: String(id),
      description: `Property ${id} updated (${Object.keys(updates).join(", ")}). Material changes: ${hasMaterialChanges}. Status: ${nextStatus}.`,
      req,
      metadata: {
        propertyId: id,
        updatedFields: Object.keys(updates),
        hasMaterialChanges,
        previousStatus: currentProp.status,
        newStatus: nextStatus,
      },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: hasMaterialChanges && isCurrentlyLive
        ? "Property updated. Because material details were changed, the listing has been re-queued for administrative review."
        : "Property updated successfully.",
      property: updatedProperty,
      status: nextStatus,
      reQueuedForReview: hasMaterialChanges && isCurrentlyLive,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update property.", err);
  }
}
