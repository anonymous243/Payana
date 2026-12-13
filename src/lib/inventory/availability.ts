import { getDbPool } from "../db";
import {
  AvailabilityResult,
  AvailabilityNight,
  InventoryModel,
} from "./types";
import { getReservationNights } from "../pricing/engine";

export interface CheckAvailabilityParams {
  propertyId: string;
  roomTypeId?: string | null;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  unitsRequested?: number;
  excludeBookingId?: string | null;
  dbClient?: any; // Optional active transaction client
}

/**
 * Checks real-time availability for either an entire property or a specific room type.
 * Check-in inclusive, check-out exclusive [CI, CO).
 */
export async function checkAvailability({
  propertyId,
  roomTypeId,
  checkIn,
  checkOut,
  unitsRequested = 1,
  excludeBookingId,
  dbClient,
}: CheckAvailabilityParams): Promise<AvailabilityResult> {
  const queryExecutor = dbClient
    ? async (text: string, params: any[]) => {
        const res = await dbClient.query(text, params);
        return res.rows;
      }
    : async (text: string, params: any[]) => {
        const pool = getDbPool();
        const res = await pool.query(text, params);
        return res.rows;
      };

  const nights = getReservationNights(checkIn, checkOut);
  const safeUnits = Math.max(1, unitsRequested);

  // 1. Fetch Property Details
  const propRows = await queryExecutor(
    `SELECT id, title, inventory_model, nightly_price, cleaning_fee, max_guests, status 
     FROM properties 
     WHERE id = $1`,
    [propertyId]
  );

  if (!propRows || propRows.length === 0) {
    throw new Error(`Property not found with ID: ${propertyId}`);
  }

  const property = propRows[0];
  const isActive =
    property.status === "Active" ||
    property.status === "PUBLISHED" ||
    property.status === "Published";
  if (!isActive) {
    return {
      available: false,
      property_id: propertyId,
      inventory_model: property.inventory_model,
      room_type_id: roomTypeId || undefined,
      check_in: checkIn,
      check_out: checkOut,
      nights: nights.length,
      total_inventory: 0,
      nights_breakdown: [],
      reason: `Property is not currently active (status: ${property.status}).`,
    };
  }

  const inventoryModel: InventoryModel = property.inventory_model || "ENTIRE_PROPERTY";

  // 2. Entire-Property Availability Model
  if (inventoryModel === "ENTIRE_PROPERTY") {
    const totalInventory = 1;
    const nightlyPrice = parseFloat(property.nightly_price) || 0;

    // Fetch allocations for the specified nights (exclude expired holds and booking's own allocations if excludeBookingId provided)
    const allocRows = await queryExecutor(
      `SELECT TO_CHAR(allocation_date, 'YYYY-MM-DD') as alloc_date, SUM(allocated_count) as total_booked
       FROM inventory_allocations
       WHERE property_id = $1
         AND allocation_date >= $2::date
         AND allocation_date < $3::date
         AND ($4::text IS NULL OR booking_id IS NULL OR booking_id::text != $4)
         AND (
           status IN ('CONFIRMED', 'MAINTENANCE_BLOCKED')
           OR (status = 'HELD' AND (hold_expires_at IS NULL OR hold_expires_at > NOW()))
         )
       GROUP BY allocation_date`,
      [propertyId, checkIn, checkOut, excludeBookingId || null]
    );

    const bookedMap = new Map<string, number>();
    for (const row of allocRows) {
      const dateKey = row.alloc_date.split("T")[0];
      bookedMap.set(dateKey, parseInt(row.total_booked, 10));
    }

    if (dbClient) {
      try {
        await dbClient.query("SAVEPOINT avail_overrides;");
        const overrideRows = await queryExecutor(
          `SELECT TO_CHAR(date, 'YYYY-MM-DD') as date_str, is_blocked
           FROM property_calendar_overrides
           WHERE property_id::text = $1::text
             AND date >= $2::date
             AND date < $3::date
             AND is_blocked = true`,
          [propertyId, checkIn, checkOut]
        );
        for (const ov of overrideRows) {
          bookedMap.set(ov.date_str, totalInventory);
        }
        await dbClient.query("RELEASE SAVEPOINT avail_overrides;");
      } catch {
        try {
          await dbClient.query("ROLLBACK TO SAVEPOINT avail_overrides;");
        } catch {}
      }
    } else {
      try {
        const overrideRows = await queryExecutor(
          `SELECT TO_CHAR(date, 'YYYY-MM-DD') as date_str, is_blocked
           FROM property_calendar_overrides
           WHERE property_id::text = $1::text
             AND date >= $2::date
             AND date < $3::date
             AND is_blocked = true`,
          [propertyId, checkIn, checkOut]
        );
        for (const ov of overrideRows) {
          bookedMap.set(ov.date_str, totalInventory);
        }
      } catch {}
    }

    let isAvailable = true;
    let conflictDate: string | null = null;
    const breakdown: AvailabilityNight[] = [];

    for (const night of nights) {
      const allocated = bookedMap.get(night) || 0;
      const remaining = Math.max(0, totalInventory - allocated);
      const nightAvailable = remaining >= safeUnits;

      if (!nightAvailable && isAvailable) {
        isAvailable = false;
        conflictDate = night;
      }

      breakdown.push({
        date: night,
        available: nightAvailable,
        total_inventory: totalInventory,
        allocated_count: allocated,
        remaining_inventory: remaining,
        price: nightlyPrice,
      });
    }

    return {
      available: isAvailable,
      property_id: propertyId,
      inventory_model: inventoryModel,
      check_in: checkIn,
      check_out: checkOut,
      nights: nights.length,
      total_inventory: totalInventory,
      nights_breakdown: breakdown,
      reason: isAvailable ? undefined : `Entire property is unavailable on ${conflictDate}.`,
    };
  }

  // 3. Room-Based Availability Model
  if (!roomTypeId) {
    throw new Error(
      `Room-based property '${property.title}' requires a room_type_id to evaluate unit availability.`
    );
  }

  const roomRows = await queryExecutor(
    `SELECT id, property_id, name, total_inventory, base_price, cleaning_fee, active 
     FROM room_types 
     WHERE id = $1 AND property_id = $2`,
    [roomTypeId, propertyId]
  );

  if (!roomRows || roomRows.length === 0) {
    throw new Error(`Room type with ID '${roomTypeId}' not found for property '${propertyId}'.`);
  }

  const roomType = roomRows[0];
  if (!roomType.active) {
    return {
      available: false,
      property_id: propertyId,
      inventory_model: inventoryModel,
      room_type_id: roomTypeId,
      check_in: checkIn,
      check_out: checkOut,
      nights: nights.length,
      total_inventory: 0,
      nights_breakdown: [],
      reason: `Room category '${roomType.name}' is currently deactivated.`,
    };
  }

  const totalInventory = parseInt(roomType.total_inventory, 10) || 1;
  const nightlyPrice = parseFloat(roomType.base_price) || 0;

  const allocRows = await queryExecutor(
    `SELECT TO_CHAR(allocation_date, 'YYYY-MM-DD') as alloc_date, SUM(allocated_count) as total_booked
     FROM inventory_allocations
     WHERE room_type_id = $1
       AND allocation_date >= $2::date
       AND allocation_date < $3::date
       AND ($4::text IS NULL OR booking_id IS NULL OR booking_id::text != $4)
       AND (
         status IN ('CONFIRMED', 'MAINTENANCE_BLOCKED')
         OR (status = 'HELD' AND (hold_expires_at IS NULL OR hold_expires_at > NOW()))
       )
     GROUP BY allocation_date`,
    [roomTypeId, checkIn, checkOut, excludeBookingId || null]
  );

  const bookedMap = new Map<string, number>();
  for (const row of allocRows) {
    const dateKey = row.alloc_date.split("T")[0];
    bookedMap.set(dateKey, parseInt(row.total_booked, 10));
  }

  if (dbClient) {
    try {
      await dbClient.query("SAVEPOINT avail_room_overrides;");
      const roomOverrideRows = await queryExecutor(
        `SELECT TO_CHAR(date, 'YYYY-MM-DD') as date_str, is_blocked
         FROM property_calendar_overrides
         WHERE property_id::text = $1::text
           AND ($2::text IS NULL OR room_type_id IS NULL OR room_type_id::text = $2::text)
           AND date >= $3::date
           AND date < $4::date
           AND is_blocked = true`,
        [propertyId, roomTypeId || null, checkIn, checkOut]
      );
      for (const ov of roomOverrideRows) {
        bookedMap.set(ov.date_str, totalInventory);
      }
      await dbClient.query("RELEASE SAVEPOINT avail_room_overrides;");
    } catch {
      try {
        await dbClient.query("ROLLBACK TO SAVEPOINT avail_room_overrides;");
      } catch {}
    }
  } else {
    try {
      const roomOverrideRows = await queryExecutor(
        `SELECT TO_CHAR(date, 'YYYY-MM-DD') as date_str, is_blocked
         FROM property_calendar_overrides
         WHERE property_id::text = $1::text
           AND ($2::text IS NULL OR room_type_id IS NULL OR room_type_id::text = $2::text)
           AND date >= $3::date
           AND date < $4::date
           AND is_blocked = true`,
        [propertyId, roomTypeId || null, checkIn, checkOut]
      );
      for (const ov of roomOverrideRows) {
        bookedMap.set(ov.date_str, totalInventory);
      }
    } catch {}
  }

  let isAvailable = true;
  let conflictDate: string | null = null;
  const breakdown: AvailabilityNight[] = [];

  for (const night of nights) {
    const allocated = bookedMap.get(night) || 0;
    const remaining = Math.max(0, totalInventory - allocated);
    const nightAvailable = remaining >= safeUnits;

    if (!nightAvailable && isAvailable) {
      isAvailable = false;
      conflictDate = night;
    }

    breakdown.push({
      date: night,
      available: nightAvailable,
      total_inventory: totalInventory,
      allocated_count: allocated,
      remaining_inventory: remaining,
      price: nightlyPrice,
    });
  }

  return {
    available: isAvailable,
    property_id: propertyId,
    inventory_model: inventoryModel,
    room_type_id: roomTypeId,
    check_in: checkIn,
    check_out: checkOut,
    nights: nights.length,
    total_inventory: totalInventory,
    nights_breakdown: breakdown,
    reason: isAvailable
      ? undefined
      : `Insufficient inventory for '${roomType.name}' on ${conflictDate}. Requested: ${safeUnits}, Remaining: ${
          breakdown.find((b) => b.date === conflictDate)?.remaining_inventory ?? 0
        }.`,
  };
}
