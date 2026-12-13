import { withTransaction } from "../db";
import {
  CreateBookingParams,
  PriceSnapshot,
  BookingStatus,
} from "../inventory/types";
import { checkAvailability } from "../inventory/availability";
import { calculateServerPricing, getReservationNights } from "../pricing/engine";
import { assertBookingsOpen } from "../settings/maintenance";
import { newBookingRef } from "@/lib/bookings/ref";

export class InventoryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InventoryConflictError";
  }
}

export class BookingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookingValidationError";
  }
}

/**
 * Creates a transactional reservation with concurrency protection.
 * Acquires row locks, verifies availability, computes server pricing,
 * allocates per-night inventory, and records audit logs atomically.
 */
export async function createTransactionalBooking(params: CreateBookingParams) {
  const {
    property_id,
    room_type_id,
    units_booked = 1,
    guest_id,
    guest_name,
    guest_email,
    guest_phone,
    guest_avatar,
    check_in,
    check_out,
    guests = 1,
    special_requests,
    meal_plan,
    id_type = "Aadhaar Card",
    id_number,
    payment_method = "UPI",
    idempotency_key,
    price_breakdown,
    cancellation_policy_id,
    cancellation_policy_snapshot,
    instant_confirm = false,
  } = params;

  if (!property_id) {
    throw new BookingValidationError("property_id is required.");
  }
  if (!check_in || !check_out) {
    throw new BookingValidationError("check_in and check_out dates are required.");
  }

  // Maintenance mode: no new holds or bookings while paused (routes also check first).
  await assertBookingsOpen();

  const safeUnits = Math.max(1, units_booked);
  const safeGuests = Math.max(1, guests);

  return await withTransaction(async (client) => {
    // 1. Idempotency Check
    if (idempotency_key) {
      const existingRes = await client.query(
        `SELECT * FROM bookings WHERE idempotency_key = $1 LIMIT 1`,
        [idempotency_key]
      );
      if (existingRes.rows.length > 0) {
        return {
          success: true,
          booking: existingRes.rows[0],
          is_idempotent_replay: true,
        };
      }
    }

    // 2. Concurrency Control: Acquire exclusive row lock on property
    const propLockRes = await client.query(
      `SELECT p.*
       FROM properties p
       WHERE p.id = $1 
       FOR UPDATE`,
      [property_id]
    );

    if (propLockRes.rows.length === 0) {
      throw new BookingValidationError(`Property not found with ID '${property_id}'.`);
    }

    const property = propLockRes.rows[0];

    // Resolve Cancellation Policy Snapshot for hold creation (Piece C2a)
    let effectivePolicySnapshot: any = cancellation_policy_snapshot || null;
    const effectivePolicyId: string | null =
      cancellation_policy_id || property.cancellation_policy_id || null;

    if (!effectivePolicySnapshot && effectivePolicyId) {
      try {
        const polRes = await client.query(
          `SELECT id, name, display_name, description, is_default, active
           FROM cancellation_policies WHERE id = $1 OR id::text = $1;`,
          [effectivePolicyId]
        );
        if (polRes.rows.length > 0) {
          const pol = polRes.rows[0];
          const tierRes = await client.query(
            `SELECT id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee, refund_platform_fee, guest_explanation, tier_order
             FROM cancellation_policy_tiers
             WHERE policy_id = $1
             ORDER BY cutoff_hours DESC;`,
            [pol.id]
          );
          effectivePolicySnapshot = {
            policy_id: pol.id,
            name: pol.name,
            display_name: pol.display_name,
            description: pol.description,
            check_in_time: property.check_in_time || "14:00",
            captured_at: new Date().toISOString(),
            tiers: tierRes.rows.map((t: any) => ({
              id: t.id,
              cutoff_hours: Number(t.cutoff_hours),
              refund_room_rate_bps: Number(t.refund_room_rate_bps),
              refund_cleaning_fee: Boolean(t.refund_cleaning_fee),
              refund_platform_fee: Boolean(t.refund_platform_fee),
              guest_explanation: t.guest_explanation,
              tier_order: Number(t.tier_order),
            })),
          };
        }
      } catch {
        // Table or columns may not exist yet or mock fallback
      }
    }
    const inventoryModel = property.inventory_model || "ENTIRE_PROPERTY";

    let roomType: any = null;
    let effectiveNightlyPrice = parseFloat(property.nightly_price) || 0;
    // No fee set (or removed) means no fee: must match /api/stays/[id]/quote and
    // create-order, which also use 0. A hidden ₹850 default made the stored booking
    // total differ from what the guest was quoted and charged.
    const parsedPropertyCleaning = parseFloat(property.cleaning_fee);
    let effectiveCleaningFee = Number.isFinite(parsedPropertyCleaning) ? Math.max(0, parsedPropertyCleaning) : 0;

    // 3. For Room-Based properties, also acquire exclusive row lock on the room type
    if (inventoryModel === "ROOM_BASED") {
      if (!room_type_id) {
        throw new BookingValidationError(
          `Property '${property.title}' is configured as room-based inventory. A room_type_id must be specified.`
        );
      }

      const roomLockRes = await client.query(
        `SELECT id, property_id, name, total_inventory, base_price, cleaning_fee, max_occupancy, active
         FROM room_types 
         WHERE id = $1 AND property_id = $2 
         FOR UPDATE`,
        [room_type_id, property_id]
      );

      if (roomLockRes.rows.length === 0) {
        throw new BookingValidationError(
          `Room type '${room_type_id}' does not exist for property '${property_id}'.`
        );
      }

      roomType = roomLockRes.rows[0];
      effectiveNightlyPrice = parseFloat(roomType.base_price) || 0;
      effectiveCleaningFee = parseFloat(roomType.cleaning_fee) || 0;
    }

    // 4. Verify Real-Time Availability within the locked transaction
    const availability = await checkAvailability({
      propertyId: property_id,
      roomTypeId: room_type_id,
      checkIn: check_in,
      checkOut: check_out,
      unitsRequested: safeUnits,
      dbClient: client,
    });

    if (!availability.available) {
      throw new InventoryConflictError(
        availability.reason || "The selected dates are no longer available. Please select alternate dates."
      );
    }

    // 5. Server-Authoritative Pricing Calculation
    const priceSnapshot: PriceSnapshot = calculateServerPricing({
      nightlyPrice: effectiveNightlyPrice,
      checkIn: check_in,
      checkOut: check_out,
      unitsBooked: safeUnits,
      guests: safeGuests,
      cleaningFee: effectiveCleaningFee,
    });

    // 6. Determine Initial Lifecycle Status & Escrow Timeline
    const initialStatus: BookingStatus = instant_confirm ? "Confirmed" : "Pending Payment";
    const allocationStatus = instant_confirm ? "CONFIRMED" : "HELD";
    const holdExpiresAt = instant_confirm
      ? null
      : new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const escrowSettlesAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const bookingRef = params.booking_ref || newBookingRef();
    const nightsList = getReservationNights(check_in, check_out);

    // 7. Insert the Master Booking Record
    const insertBookingSql = `
      INSERT INTO bookings (
        booking_ref,
        property_id,
        room_type_id,
        units_booked,
        guest_id,
        guest_name,
        guest_avatar,
        guest_phone,
        guest_email,
        stay_id,
        property_title,
        stay_name,
        category,
        city,
        state,
        address,
        landmark,
        cover_image,
        host_name,
        host_avatar,
        host_phone,
        check_in,
        check_out,
        nights,
        guests,
        base_price,
        cleaning_fee,
        guest_fee,
        guest_fee_gst,
        total_paid,
        host_fee,
        host_fee_gst,
        net_host_payout,
        status,
        escrow_status,
        escrow_settles_at,
        payment_method,
        special_requests,
        meal_plan,
        aadhaar_verified,
        id_type,
        id_number,
        price_snapshot,
        price_breakdown,
        idempotency_key,
        hold_expires_at,
        total_amount,
        cancellation_policy_id,
        cancellation_policy_snapshot
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22, $23, $24, $25, $26, $27, $28, $29, $30,
        $31, $32, $33, $34, $35, $36, $37, $38, $39, $40,
        $41, $42, $43, $44, $45, $46, $47, $48, $49
      )
      RETURNING *;
    `;

    const legacyInsertBookingSql = `
      INSERT INTO bookings (
        booking_ref,
        property_id,
        room_type_id,
        units_booked,
        guest_id,
        guest_name,
        guest_avatar,
        guest_phone,
        guest_email,
        stay_id,
        property_title,
        stay_name,
        category,
        city,
        state,
        address,
        landmark,
        cover_image,
        host_name,
        host_avatar,
        host_phone,
        check_in,
        check_out,
        nights,
        guests,
        base_price,
        cleaning_fee,
        guest_fee,
        guest_fee_gst,
        total_paid,
        host_fee,
        host_fee_gst,
        net_host_payout,
        status,
        escrow_status,
        escrow_settles_at,
        payment_method,
        special_requests,
        meal_plan,
        aadhaar_verified,
        id_type,
        id_number,
        price_snapshot,
        price_breakdown,
        idempotency_key,
        hold_expires_at,
        total_amount
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22, $23, $24, $25, $26, $27, $28, $29, $30,
        $31, $32, $33, $34, $35, $36, $37, $38, $39, $40,
        $41, $42, $43, $44, $45, $46, $47
      )
      RETURNING *;
    `;

    const effectivePriceBreakdown = price_breakdown || priceSnapshot.price_breakdown || null;

    const bookingValues = [
      bookingRef,
      property_id,
      room_type_id || null,
      safeUnits,
      guest_id || null,
      guest_name,
      guest_avatar || null,
      guest_phone || null,
      guest_email || null,
      property_id,
      property.title,
      roomType ? `${property.title} · ${roomType.name}` : property.title,
      property.category,
      property.city,
      property.state,
      property.street_address,
      property.landmark || null,
      property.cover_photo || null,
      property.host_name || "Verified Host",
      property.host_avatar || null,
      property.host_phone || null,
      check_in,
      check_out,
      priceSnapshot.nights,
      safeGuests,
      priceSnapshot.base_price,
      priceSnapshot.cleaning_fee,
      priceSnapshot.guest_fee,
      priceSnapshot.guest_fee_gst,
      priceSnapshot.total_paid,
      priceSnapshot.host_fee,
      priceSnapshot.host_fee_gst,
      priceSnapshot.net_host_payout,
      initialStatus,
      initialStatus === "Confirmed" ? "In 24h Escrow" : "Pending",
      escrowSettlesAt,
      payment_method,
      special_requests || null,
      meal_plan || null,
      true,
      id_type || null,
      id_number || null,
      JSON.stringify(priceSnapshot),
      effectivePriceBreakdown ? JSON.stringify(effectivePriceBreakdown) : null,
      idempotency_key || null,
      holdExpiresAt,
      // total_amount (NOT NULL): the amount the guest is charged. create-order lowers it
      // when a coupon applies; payment verify compares the captured amount against it.
      priceSnapshot.total_paid,
    ];

    let bookingRes: any;
    try {
      bookingRes = await client.query(insertBookingSql, [
        ...bookingValues,
        effectivePolicyId,
        effectivePolicySnapshot ? JSON.stringify(effectivePolicySnapshot) : null,
      ]);
    } catch (insertErr: any) {
      if (insertErr.message?.includes("cancellation_policy")) {
        // Fallback for pre-016 schemas
        bookingRes = await client.query(legacyInsertBookingSql, bookingValues);
      } else {
        throw insertErr;
      }
    }
    const createdBooking = bookingRes.rows[0];

    // 8. Insert per-night Inventory Allocations
    for (const nightDate of nightsList) {
      await client.query(
        `INSERT INTO inventory_allocations (
          property_id,
          room_type_id,
          booking_id,
          allocation_date,
          allocated_count,
          status,
          hold_expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          property_id,
          room_type_id || null,
          createdBooking.id,
          nightDate,
          safeUnits,
          allocationStatus,
          holdExpiresAt,
        ]
      );
    }

    // 9. Record Append-Only Booking Audit Event
    await client.query(
      `INSERT INTO booking_events (
        booking_id,
        property_id,
        actor_id,
        event_type,
        old_status,
        new_status,
        metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        createdBooking.id,
        property_id,
        guest_id || null,
        instant_confirm ? "BOOKING_CONFIRMED" : "INVENTORY_HELD",
        null,
        initialStatus,
        JSON.stringify({
          units_booked: safeUnits,
          check_in,
          check_out,
          nights: priceSnapshot.nights,
          total_paid: priceSnapshot.total_paid,
          idempotency_key,
        }),
      ]
    );

    return {
      success: true,
      booking: createdBooking,
      is_idempotent_replay: false,
    };
  });
}

/**
 * Cancels a reservation, transitions state, and releases allocated inventory.
 */
export async function cancelBooking(
  bookingRefOrId: string,
  actorUserId?: string | null,
  cancelReason?: string,
  options: { unpaidOnly?: boolean } = {}
) {
  return await withTransaction(async (client) => {
    // 1. Acquire exclusive lock on the booking
    const bookingRes = await client.query(
      `SELECT * FROM bookings 
       WHERE booking_ref = $1 OR id::text = $1 
       FOR UPDATE`,
      [bookingRefOrId]
    );

    if (bookingRes.rows.length === 0) {
      throw new BookingValidationError(`Booking not found: '${bookingRefOrId}'.`);
    }

    const booking = bookingRes.rows[0];

    if (booking.status === "Cancelled") {
      return { success: true, alreadyCancelled: true, booking };
    }

    // Self-service callers may only drop an unpaid hold. Re-checked under the row lock so a
    // payment that lands mid-request is never cancelled without a refund record.
    if (options.unpaidOnly) {
      const paid = Number(booking.total_paid || 0) > 0 || Boolean(booking.payment_id);
      if (booking.status !== "Pending Payment" || paid) {
        throw new BookingValidationError(
          "Only unpaid reservations can be cancelled here. Use the cancellation flow for paid bookings."
        );
      }
    }

    const allowedToCancel = ["Confirmed", "Pending Payment", "Awaiting Check-in"];
    if (!allowedToCancel.includes(booking.status)) {
      throw new BookingValidationError(
        `Cannot cancel reservation in state '${booking.status}'.`
      );
    }

    // 2. Transition booking state
    const updateRes = await client.query(
      `UPDATE bookings 
       SET status = 'Cancelled', escrow_status = 'Cancelled'
       WHERE id = $1
       RETURNING *`,
      [booking.id]
    );

    // 3. Release all inventory allocations for this booking
    await client.query(
      `UPDATE inventory_allocations 
       SET status = 'RELEASED'
       WHERE booking_id = $1`,
      [booking.id]
    );

    // 4. Record audit event
    await client.query(
      `INSERT INTO booking_events (
        booking_id,
        property_id,
        actor_id,
        event_type,
        old_status,
        new_status,
        metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        booking.id,
        booking.property_id,
        actorUserId || null,
        "BOOKING_CANCELLED",
        booking.status,
        "Cancelled",
        JSON.stringify({ reason: cancelReason || "Cancelled by user" }),
      ]
    );

    return {
      success: true,
      booking: updateRes.rows[0],
    };
  });
}

