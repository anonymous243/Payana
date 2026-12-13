import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission, hasPermission } from "@/lib/apiAuth";
import { isListingOwner } from "@/lib/properties/publicView";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const roomTypes = await sql`
      SELECT * FROM room_types 
      WHERE property_id = ${id} AND active = true 
      ORDER BY base_price ASC;
    `;
    return NextResponse.json({ roomTypes });
  } catch (err: any) {
    console.error("GET /api/properties/[id]/room-types error:", err);
    return NextResponse.json({ error: "Failed to fetch room types." }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission(req, "stays:own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await params;

    // Verify property ownership
    const propRows = await sql`
      SELECT id, host_id, owner_id, inventory_model 
      FROM properties 
      WHERE id = ${id};
    `;

    if (propRows.length === 0) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }

    const prop = propRows[0];
    const isOwner = isListingOwner(user, prop) || hasPermission(user.role, "stays:write");

    if (!isOwner) {
      return NextResponse.json(
        { error: "Forbidden: You are not authorized to modify this property." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const {
      name,
      description,
      maxOccupancy = 2,
      adultCapacity = 2,
      childCapacity = 1,
      totalInventory = 1,
      basePrice,
      cleaningFee = 0,
      amenities = [],
      photos = [],
    } = body;

    if (!name || basePrice === undefined) {
      return NextResponse.json(
        { error: "Room type name and basePrice are required." },
        { status: 400 }
      );
    }

    // Ensure property is set to ROOM_BASED
    await sql`
      UPDATE properties 
      SET inventory_model = 'ROOM_BASED', inventory_type = 'rooms'
      WHERE id = ${id};
    `;

    const inserted = await sql`
      INSERT INTO room_types (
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
        photos,
        active
      ) VALUES (
        ${id},
        ${name},
        ${description || null},
        ${maxOccupancy},
        ${adultCapacity},
        ${childCapacity},
        ${Math.max(1, parseInt(totalInventory, 10) || 1)},
        ${Math.max(0, parseFloat(basePrice) || 0)},
        ${Math.max(0, parseFloat(cleaningFee) || 0)},
        ${amenities},
        ${photos},
        true
      ) RETURNING *;
    `;

    return NextResponse.json({ success: true, roomType: inserted[0] }, { status: 201 });
  } catch (err: any) {
    console.error("POST /api/properties/[id]/room-types error:", err);
    return NextResponse.json({ error: "Failed to add room type." }, { status: 500 });
  }
}

