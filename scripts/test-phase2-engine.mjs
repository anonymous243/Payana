import assert from "node:assert";
import fs from "fs";
import path from "path";
import { createJiti } from "jiti";

// 1. Load environment configuration
let dbUrl = process.env.DATABASE_URL;
let sessionSecret = process.env.SESSION_SECRET;

if (!dbUrl || !sessionSecret) {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
        const idx = trimmed.indexOf("=");
        const k = trimmed.substring(0, idx).trim();
        const v = trimmed.substring(idx + 1).trim().replace(/^['"]|['"]$/g, "");
        if (!process.env[k]) process.env[k] = v;
      }
    }
  }
}

// 2. Initialize jiti for TypeScript module loading & alias support
const jiti = createJiti(path.resolve("index.js"), {
  alias: { "@": path.resolve("./src") },
});

const { sql } = jiti("./src/lib/db.ts");
const { checkAvailability } = jiti("./src/lib/inventory/availability.ts");
const { createTransactionalBooking, cancelBooking, InventoryConflictError } = jiti(
  "./src/lib/bookings/service.ts"
);
const { calculateServerPricing } = jiti("./src/lib/pricing/engine.ts");
const { signSessionToken } = jiti("./src/lib/auth.ts");
const { POST: postBookingApi } = jiti("./src/app/api/bookings/route.ts");
const { GET: getAvailabilityApi } = jiti("./src/app/api/stays/[id]/availability/route.ts");
const { POST: getQuoteApi } = jiti("./src/app/api/stays/[id]/quote/route.ts");

console.log("=================================================================");
console.log("🏨 PAYANA PHASE 2: INVENTORY & BOOKING ENGINE TEST SUITE");
console.log("=================================================================\n");

async function runTests() {
  let testCount = 0;
  let passCount = 0;

  // Setup: Find or create an Entire-Property stay and a Room-Based stay
  console.log("🔍 Setting up test fixtures...");
  let [entireProp] = await sql`
    SELECT * FROM properties 
    WHERE inventory_model = 'ENTIRE_PROPERTY' AND status = 'PUBLISHED' 
    LIMIT 1;
  `;

  if (!entireProp) {
    const [created] = await sql`
      INSERT INTO properties (
        title, category, inventory_model, street_address, city, state, pincode,
        nightly_price, cleaning_fee, max_guests, bedrooms, beds, bathrooms,
        cover_photo, status
      ) VALUES (
        'Phase2 Coorg Sanctuary Villa', 'Heritage Villa', 'ENTIRE_PROPERTY',
        'Coffee Road 4', 'Madikeri', 'Karnataka', '571201',
        6000.00, 850.00, 4, 2, 2, 2,
        'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b', 'PUBLISHED'
      ) RETURNING *;
    `;
    entireProp = created;
  }

  let [roomBasedProp] = await sql`
    SELECT * FROM properties 
    WHERE inventory_model = 'ROOM_BASED' AND status = 'PUBLISHED' 
    LIMIT 1;
  `;

  let [roomType] = await sql`
    SELECT * FROM room_types 
    WHERE property_id = ${roomBasedProp ? roomBasedProp.id : null} AND active = true 
    LIMIT 1;
  `;

  if (!roomBasedProp || !roomType) {
    const [newResort] = await sql`
      INSERT INTO properties (
        title, category, inventory_model, street_address, city, state, pincode,
        nightly_price, cleaning_fee, max_guests, cover_photo, status
      ) VALUES (
        'Phase2 Wayanad Rainforest Resort', 'Resort', 'ROOM_BASED',
        'Canopy Walkway 1', 'Wayanad', 'Kerala', '673121',
        5000.00, 0.00, 10,
        'https://images.unsplash.com/photo-1540555700478-4be289fbecef', 'PUBLISHED'
      ) RETURNING *;
    `;
    roomBasedProp = newResort;

    const [newRt] = await sql`
      INSERT INTO room_types (
        property_id, name, total_inventory, base_price, cleaning_fee, max_occupancy, active
      ) VALUES (
        ${newResort.id}, 'Treehouse Cottage Suite', 3, 5000.00, 400.00, 2, true
      ) RETURNING *;
    `;
    roomType = newRt;
  }

  // Setup Test Guest User and Session
  let [testGuest] = await sql`SELECT * FROM users WHERE email = 'guest.phase2@payana.in' LIMIT 1;`;
  if (!testGuest) {
    const [newGuest] = await sql`
      INSERT INTO users (full_name, email, phone, role, verified)
      VALUES ('Payana Phase2 Guest', 'guest.phase2@payana.in', '+919999988888', 'guest', true)
      RETURNING *;
    `;
    testGuest = newGuest;
  }

  const guestToken = signSessionToken({
    id: testGuest.id,
    role: "guest",
    email: testGuest.email,
    phone: testGuest.phone,
    full_name: testGuest.full_name,
    verified: true,
  });

  const headers = {
    "Content-Type": "application/json",
    Cookie: `payana_session=${guestToken}`,
  };

  console.log(`   ✓ Entire Property Fixture: ${entireProp.title} (${entireProp.id})`);
  console.log(`   ✓ Room-Based Property Fixture: ${roomBasedProp.title} (${roomBasedProp.id})`);
  console.log(`   ✓ Room Type Fixture: ${roomType.name} (${roomType.id}, Total Inventory: ${roomType.total_inventory})`);
  console.log(`   ✓ Test Guest Authenticated: ${testGuest.email}\n`);

  // Clean up any previous test allocations for our test dates
  await sql`
    DELETE FROM inventory_allocations 
    WHERE property_id IN (${entireProp.id}, ${roomBasedProp.id})
      AND allocation_date >= '2027-01-01'::date;
  `;
  await sql`
    DELETE FROM bookings 
    WHERE property_id IN (${entireProp.id}, ${roomBasedProp.id})
      AND check_in >= '2027-01-01'::date;
  `;

  // -------------------------------------------------------------------------
  // TEST 1: Entire-Property Availability Check & Successful Reservation
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 1: Entire-Property Availability Check & Transactional Reservation...`);
  try {
    const check1 = await checkAvailability({
      propertyId: entireProp.id,
      checkIn: "2027-02-10",
      checkOut: "2027-02-14",
    });
    assert.strictEqual(check1.available, true, "Entire property should be initially available");
    assert.strictEqual(check1.nights, 4, "Should calculate 4 nights");

    const book1 = await createTransactionalBooking({
      property_id: entireProp.id,
      guest_id: testGuest.id,
      guest_name: testGuest.full_name,
      guest_email: testGuest.email,
      guest_phone: testGuest.phone,
      check_in: "2027-02-10",
      check_out: "2027-02-14",
      guests: 2,
      idempotency_key: `IDEM-T1-${Date.now()}`,
    });

    assert.strictEqual(book1.success, true);
    assert.strictEqual(book1.booking.status, "Confirmed");
    assert.strictEqual(book1.booking.nights, 4);

    // Verify 4 inventory allocation rows created
    const allocs = await sql`
      SELECT id, allocation_date::text as alloc_date FROM inventory_allocations 
      WHERE booking_id = ${book1.booking.id}
      ORDER BY allocation_date ASC;
    `;
    assert.strictEqual(allocs.length, 4, "Must insert exactly 4 per-night allocation records");
    assert.strictEqual(allocs[0].alloc_date.split("T")[0], "2027-02-10");
    assert.strictEqual(allocs[3].alloc_date.split("T")[0], "2027-02-13");

    passCount++;
    console.log(`   ✓ PASS: Entire property successfully reserved across 4 nights with per-night allocations.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 1:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 2: Overlapping Entire-Property Rejection (Double-Booking Prevention)
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 2: Overlapping Reservation Rejection on Entire-Property...`);
  try {
    // Attempt overlapping reservation: 2027-02-12 to 2027-02-16 (overlaps Feb 12 and 13)
    let threwConflict = false;
    try {
      await createTransactionalBooking({
        property_id: entireProp.id,
        guest_id: testGuest.id,
        guest_name: "Competitor Guest",
        guest_email: "competitor@payana.in",
        check_in: "2027-02-12",
        check_out: "2027-02-16",
        guests: 2,
      });
    } catch (err) {
      if (err instanceof InventoryConflictError || err.message.includes("unavailable")) {
        threwConflict = true;
      } else {
        throw err;
      }
    }

    assert.strictEqual(threwConflict, true, "Engine must reject overlapping entire-property reservation");

    // Also check via checkAvailability
    const checkOverlap = await checkAvailability({
      propertyId: entireProp.id,
      checkIn: "2027-02-12",
      checkOut: "2027-02-16",
    });
    assert.strictEqual(checkOverlap.available, false, "Availability API must return false for overlap");

    passCount++;
    console.log(`   ✓ PASS: Overlapping reservation successfully rejected with InventoryConflictError.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 2:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 3: Consecutive Booking Re-use (Check-out Date Boundary Mechanics)
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 3: Check-out Date Boundary Mechanics [CI, CO) Consecutive Booking...`);
  try {
    // Guest 1 checks out on 2027-02-14.
    // Guest 2 checks in on 2027-02-14 to 2027-02-17.
    // This MUST SUCCEED because check-out day is exclusive!
    const checkConsecutive = await checkAvailability({
      propertyId: entireProp.id,
      checkIn: "2027-02-14",
      checkOut: "2027-02-17",
    });
    assert.strictEqual(checkConsecutive.available, true, "Check-out day must be available for next check-in");

    const bookConsecutive = await createTransactionalBooking({
      property_id: entireProp.id,
      guest_id: testGuest.id,
      guest_name: "Consecutive Traveler",
      check_in: "2027-02-14",
      check_out: "2027-02-17",
      guests: 2,
    });
    assert.strictEqual(bookConsecutive.success, true);
    assert.strictEqual(bookConsecutive.booking.status, "Confirmed");

    passCount++;
    console.log(`   ✓ PASS: Consecutive booking seamlessly placed on check-out date (zero date-lock bleeding).\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 3:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 4: Room-Based Multi-Unit Inventory Allocation
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 4: Room-Based Multi-Unit Inventory Allocation...`);
  try {
    // Room type has total_inventory = 3.
    // Check initial availability for 2 units: 2027-03-01 to 2027-03-04
    const checkRoom = await checkAvailability({
      propertyId: roomBasedProp.id,
      roomTypeId: roomType.id,
      checkIn: "2027-03-01",
      checkOut: "2027-03-04",
      unitsRequested: 2,
    });
    assert.strictEqual(checkRoom.available, true, "2 units should be available out of 3 total");

    // Book 2 units
    const bookRoom = await createTransactionalBooking({
      property_id: roomBasedProp.id,
      room_type_id: roomType.id,
      units_booked: 2,
      guest_id: testGuest.id,
      guest_name: "Group Organizer",
      check_in: "2027-03-01",
      check_out: "2027-03-04",
      guests: 4,
    });

    assert.strictEqual(bookRoom.success, true);
    assert.strictEqual(bookRoom.booking.units_booked, 2);

    // Verify remaining inventory is now 1 for those nights
    const checkAfter = await checkAvailability({
      propertyId: roomBasedProp.id,
      roomTypeId: roomType.id,
      checkIn: "2027-03-01",
      checkOut: "2027-03-04",
      unitsRequested: 1,
    });
    assert.strictEqual(checkAfter.available, true, "1 unit should still remain available");
    assert.strictEqual(checkAfter.nights_breakdown[0].remaining_inventory, 1);

    passCount++;
    console.log(`   ✓ PASS: Multi-unit room allocation accurately consumed 2 of 3 units.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 4:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 5: Room-Based Capacity Limits & Overbooking Rejection
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 5: Room-Based Capacity Limits & Overbooking Rejection...`);
  try {
    // Currently 1 unit remaining for 2027-03-01 to 2027-03-04.
    // Attempting to book 2 units for overlapping dates (2027-03-02 to 2027-03-05) must fail!
    let overbooked = false;
    try {
      await createTransactionalBooking({
        property_id: roomBasedProp.id,
        room_type_id: roomType.id,
        units_booked: 2,
        guest_id: testGuest.id,
        guest_name: "Overbooking Tester",
        check_in: "2027-03-02",
        check_out: "2027-03-05",
        guests: 4,
      });
    } catch (err) {
      if (err instanceof InventoryConflictError) {
        overbooked = true;
      } else {
        throw err;
      }
    }
    assert.strictEqual(overbooked, true, "Must reject request exceeding available inventory");

    // But booking the remaining 1 unit must succeed
    const bookLastUnit = await createTransactionalBooking({
      property_id: roomBasedProp.id,
      room_type_id: roomType.id,
      units_booked: 1,
      guest_id: testGuest.id,
      guest_name: "Last Unit Guest",
      check_in: "2027-03-02",
      check_out: "2027-03-05",
      guests: 2,
    });
    assert.strictEqual(bookLastUnit.success, true);

    // Now on March 2 and March 3, remaining inventory is 0!
    const checkExhausted = await checkAvailability({
      propertyId: roomBasedProp.id,
      roomTypeId: roomType.id,
      checkIn: "2027-03-02",
      checkOut: "2027-03-04",
      unitsRequested: 1,
    });
    assert.strictEqual(checkExhausted.available, false, "All inventory should now be exhausted");

    passCount++;
    console.log(`   ✓ PASS: Overselling strictly prevented; inventory decrements to 0 with mathematical precision.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 5:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 6: Concurrency Stress Test (Row-Level Locking Protection)
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 6: High-Concurrency Race Condition Protection (Simultaneous Booking Fight)...`);
  try {
    // Dates: 2027-04-10 to 2027-04-12 on the room type (total inventory = 3)
    // First pre-allocate 2 units so exactly 1 unit remains.
    await createTransactionalBooking({
      property_id: roomBasedProp.id,
      room_type_id: roomType.id,
      units_booked: 2,
      guest_id: testGuest.id,
      guest_name: "Base Allocator",
      check_in: "2027-04-10",
      check_out: "2027-04-12",
      guests: 2,
    });

    // Now, TWO concurrent requests simultaneously race to book the LAST remaining unit!
    const req1 = createTransactionalBooking({
      property_id: roomBasedProp.id,
      room_type_id: roomType.id,
      units_booked: 1,
      guest_id: testGuest.id,
      guest_name: "Racer Alpha",
      check_in: "2027-04-10",
      check_out: "2027-04-12",
      guests: 1,
    });

    const req2 = createTransactionalBooking({
      property_id: roomBasedProp.id,
      room_type_id: roomType.id,
      units_booked: 1,
      guest_id: testGuest.id,
      guest_name: "Racer Beta",
      check_in: "2027-04-10",
      check_out: "2027-04-12",
      guests: 1,
    });

    const results = await Promise.allSettled([req1, req2]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    assert.strictEqual(fulfilled.length, 1, "Exactly one concurrent racer must succeed");
    assert.strictEqual(rejected.length, 1, "Exactly one concurrent racer must be rejected");
    assert(
      rejected[0].reason instanceof InventoryConflictError,
      "Rejected racer must receive InventoryConflictError"
    );

    passCount++;
    console.log(`   ✓ PASS: Row-level locking serialized concurrent requests: 1 won, 1 gracefully rejected with 0 overselling.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 6:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 7: Server-Side Pricing Enforcement & Client-Tampering Prevention
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 7: Server-Side Authoritative Pricing Enforcement...`);
  try {
    const nightlyRate = parseFloat(entireProp.nightly_price);
    const cleaningFee = parseFloat(entireProp.cleaning_fee);
    const nights = 3;

    // Check pricing computation
    const calc = calculateServerPricing({
      nightlyPrice: nightlyRate,
      checkIn: "2027-05-01",
      checkOut: "2027-05-04",
      unitsBooked: 1,
      guests: 2,
      cleaningFee,
    });

    const expectedBase = nightlyRate * nights; // 6500 * 3 = 19500
    const expectedGuestFee = Math.round(expectedBase * 0.05); // 975
    const expectedGuestFeeGst = Math.round(expectedGuestFee * 0.18); // 176

    // Statutory Accommodation GST: 6500 <= 7500 => 500 bps (5%)
    // 3 nights * Math.round(6500 * 0.05) = 3 * 325 = 975
    const expectedRoomGst = Math.round(expectedBase * 0.05); // 975
    const expectedTotalPaid = expectedBase + cleaningFee + expectedGuestFee + expectedGuestFeeGst + expectedRoomGst; // 19500 + 850 + 975 + 176 + 975 = 22476

    const expectedHostFee = Math.round(expectedBase * 0.04); // 780
    const expectedHostFeeGst = Math.round(expectedHostFee * 0.18); // 140
    // Net host payout excludes room GST (collected by platform/host for government remittance) and platform host commission
    const expectedNetPayout = expectedBase + cleaningFee - expectedHostFee - expectedHostFeeGst; // 19500 + 850 - 780 - 140 = 19430

    assert.strictEqual(calc.base_price, expectedBase);
    assert.strictEqual(calc.cleaning_fee, cleaningFee);
    assert.strictEqual(calc.guest_fee, expectedGuestFee);
    assert.strictEqual(calc.guest_fee_gst, expectedGuestFeeGst);
    assert.strictEqual(calc.room_gst, expectedRoomGst);
    assert.strictEqual(calc.total_paid, expectedTotalPaid);
    assert.strictEqual(calc.host_fee, expectedHostFee);
    assert.strictEqual(calc.host_fee_gst, expectedHostFeeGst);
    assert.strictEqual(calc.net_host_payout, expectedNetPayout);

    // Book via service and verify server-authoritative numbers landed in database
    const bookedWithPrice = await createTransactionalBooking({
      property_id: entireProp.id,
      guest_id: testGuest.id,
      guest_name: "Audit Guest",
      check_in: "2027-05-01",
      check_out: "2027-05-04",
      guests: 2,
    });

    const b = bookedWithPrice.booking;
    assert.strictEqual(parseFloat(b.total_paid), expectedTotalPaid);
    assert.strictEqual(parseFloat(b.net_host_payout), expectedNetPayout);
    assert.strictEqual(parseFloat(b.guest_fee), expectedGuestFee);
    assert.strictEqual(parseFloat(b.host_fee), expectedHostFee);

    passCount++;
    console.log(`   ✓ PASS: Server-side pricing strictly enforced; 5% guest fee, 4% host fee, and 18% GST match exact Indian tax law.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 7:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 8: Price Snapshot Immutability & Audit Trail
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 8: Price Snapshot Immutability & Structure...`);
  try {
    const [snapshotRow] = await sql`
      SELECT price_snapshot FROM bookings 
      WHERE property_id = ${entireProp.id} AND check_in = '2027-05-01'::date
      ORDER BY created_at DESC
      LIMIT 1;
    `;

    assert(snapshotRow && snapshotRow.price_snapshot, "price_snapshot must not be null");
    const snapshot = typeof snapshotRow.price_snapshot === "string" 
      ? JSON.parse(snapshotRow.price_snapshot) 
      : snapshotRow.price_snapshot;

    assert(["2.0", "3.0"].includes(snapshot.pricing_version), "pricing_version should be valid");
    assert.strictEqual(snapshot.currency, "INR");
    assert.strictEqual(snapshot.nights, 3);
    assert.strictEqual(snapshot.guest_fee_rate, 0.05);
    assert.strictEqual(snapshot.host_fee_rate, 0.04);
    assert.strictEqual(snapshot.guest_fee_gst_rate, 0.18);
    assert(snapshot.competitor_comparison.airbnb_guest_fee > 0);

    passCount++;
    console.log(`   ✓ PASS: Immutable price snapshot captured with complete financial transparency.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 8:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 9: Booking Cancellation Releases Inventory
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 9: Booking Cancellation & Inventory Release Lifecycle...`);
  try {
    // Find the booking created in Test 1 (2027-02-10 to 2027-02-14)
    const [activeBooking] = await sql`
      SELECT * FROM bookings 
      WHERE property_id = ${entireProp.id} AND check_in = '2027-02-10'::date
      LIMIT 1;
    `;
    assert(activeBooking, "Active booking must exist from Test 1");

    // Cancel the reservation
    const cancelRes = await cancelBooking(
      activeBooking.booking_ref,
      testGuest.id,
      "Travel plans changed due to work schedule"
    );
    assert.strictEqual(cancelRes.success, true);
    assert.strictEqual(cancelRes.booking.status, "Cancelled");

    // Verify allocations are marked RELEASED
    const releasedAllocs = await sql`
      SELECT status, count(*) as count 
      FROM inventory_allocations 
      WHERE booking_id = ${activeBooking.id}
      GROUP BY status;
    `;
    assert.strictEqual(releasedAllocs[0].status, "RELEASED");

    // Verify dates 2027-02-10 to 2027-02-14 are now available again!
    const reCheck = await checkAvailability({
      propertyId: entireProp.id,
      checkIn: "2027-02-10",
      checkOut: "2027-02-14",
    });
    assert.strictEqual(reCheck.available, true, "Released dates must immediately return to available pool");

    // Re-booking the released dates must succeed
    const reBook = await createTransactionalBooking({
      property_id: entireProp.id,
      guest_id: testGuest.id,
      guest_name: "New Guest for Released Dates",
      check_in: "2027-02-10",
      check_out: "2027-02-14",
      guests: 2,
    });
    assert.strictEqual(reBook.success, true);

    passCount++;
    console.log(`   ✓ PASS: Cancellation releases inventory allocations; dates immediately available for re-booking.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 9:", err.message);
  }

  // -------------------------------------------------------------------------
  // TEST 10: Operational Observability & Audit Trail Logging
  // -------------------------------------------------------------------------
  testCount++;
  console.log(`👉 Test 10: Operational Audit Trail (booking_events)...`);
  try {
    const events = await sql`
      SELECT event_type, old_status, new_status, metadata, created_at 
      FROM booking_events 
      WHERE property_id = ${entireProp.id}
      ORDER BY created_at DESC 
      LIMIT 10;
    `;

    assert(events.length >= 2, "Must have recorded booking events in database");
    const eventTypes = events.map((e) => e.event_type);
    assert(eventTypes.includes("BOOKING_CONFIRMED"), "Must record BOOKING_CONFIRMED");
    assert(eventTypes.includes("BOOKING_CANCELLED"), "Must record BOOKING_CANCELLED");

    passCount++;
    console.log(`   ✓ PASS: Operational audit trail verified with state transition history in booking_events.\n`);
  } catch (err) {
    console.error("   ❌ FAIL Test 10:", err.message);
  }

  console.log("=================================================================");
  console.log(`🏆 PHASE 2 TEST RESULTS: ${passCount} / ${testCount} PASSED (${Math.round((passCount / testCount) * 100)}%)`);
  console.log("=================================================================\n");

  if (passCount !== testCount) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error("Fatal test execution error:", err);
  process.exit(1);
});
