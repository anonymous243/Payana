# PAYANA — PHASE 2 ARCHITECTURE DESIGN
## Production-Grade Inventory & Booking Engine Architecture

**Status:** APPROVED FOR IMPLEMENTATION  
**Version:** 2.0.0  
**Author:** Principal Software Architect  
**Platform:** Payana (Zorstay) — Indian Accommodation Marketplace  

---

## 1. Domain Model Overview

Payana serves two distinct accommodation archetypes across the Indian hospitality landscape:
1. **Entire-Property Inventory (`ENTIRE_PROPERTY`):** Private villas, heritage havelis, independent cottages, coffee estate planter bungalows, farmhouses, and whole vacation homes. The unit of reservation is the entire physical property.
2. **Room-Based Inventory (`ROOM_BASED`):** Boutique hotels, jungle lodges, resorts, ashram retreats, and multi-unit homestays. The property has multiple room categories (e.g. Deluxe Suite, Superior Garden Room), each having an inventory count ($N \ge 1$).

Rather than running disparate booking pipelines, Phase 2 implements a unified inventory calendar and reservation engine where entire properties operate as a specialized configuration ($N = 1$, single default unit), while room-based properties manage explicit unit allocations per room type ($N \ge 1$).

```
┌────────────────────────────────────────────────────────┐
│                      PROPERTIES                        │
│  - id: UUID (PK)                                       │
│  - inventory_model: 'ENTIRE_PROPERTY' | 'ROOM_BASED'   │
│  - nightly_price: NUMERIC                              │
│  - max_guests: INT                                     │
└──────────────────────────┬─────────────────────────────┘
                           │ 1:N
                           ▼
┌────────────────────────────────────────────────────────┐
│                      ROOM_TYPES                        │
│  - id: UUID (PK)                                       │
│  - property_id: UUID (FK -> properties.id)             │
│  - name: VARCHAR (e.g. 'Deluxe Verandah Suite')       │
│  - total_inventory: INT (e.g. 5)                       │
│  - base_price: NUMERIC                                 │
│  - max_occupancy: INT                                  │
└──────────────────────────┬─────────────────────────────┘
                           │
            ┌──────────────┴──────────────┐
            ▼                             ▼
┌───────────────────────┐     ┌──────────────────────────┐
│ INVENTORY_ALLOCATIONS │     │         BOOKINGS         │
│ - id: UUID (PK)       │     │ - id: UUID (PK)          │
│ - property_id: UUID   │     │ - booking_ref: VARCHAR   │
│ - room_type_id: UUID  │     │ - property_id: UUID      │
│ - booking_id: UUID    │◄────┤ - room_type_id: UUID     │
│ - allocation_date:DATE│     │ - units_booked: INT      │
│ - allocated_count: INT│     │ - check_in: DATE         │
│ - status: VARCHAR     │     │ - check_out: DATE        │
└───────────────────────┘     │ - price_snapshot: JSONB  │
                              │ - idempotency_key: TEXT  │
                              └─────────────┬────────────┘
                                            │ 1:N
                                            ▼
                              ┌──────────────────────────┐
                              │      BOOKING_EVENTS      │
                              │ - id: UUID (PK)          │
                              │ - booking_id: UUID       │
                              │ - event_type: VARCHAR    │
                              │ - old_status: VARCHAR    │
                              │ - new_status: VARCHAR    │
                              │ - metadata: JSONB        │
                              └──────────────────────────┘
```

---

## 2. Quantity-Based Inventory Calendar & Allocation Strategy

### 2.1 Date Interval Mechanics: $[ \text{check\_in}, \text{check\_out} )$
In the hospitality industry, a booking spans **nights**, not days.
- For a reservation with Check-in on `2026-11-10` and Check-out on `2026-11-13`:
  - Number of nights: $3$
  - Occupied nights: `2026-11-10`, `2026-11-11`, and `2026-11-12`.
  - Check-out day `2026-11-13` is **exclusive**. At 11:00 AM on `2026-11-13`, the room is vacated and prepared for the next guest whose check-in starts at 01:00 PM on `2026-11-13`.
- **Consecutive Bookings Rule:** Guest B checking in on `2026-11-13` must never conflict with Guest A checking out on `2026-11-13`.

### 2.2 Entire-Property Availability Logic
For a property where `inventory_model = 'ENTIRE_PROPERTY'`:
```sql
SELECT allocation_date, SUM(allocated_count) as total_allocated
FROM inventory_allocations
WHERE property_id = $property_id
  AND allocation_date >= $check_in
  AND allocation_date < $check_out
  AND status IN ('CONFIRMED', 'HELD', 'MAINTENANCE_BLOCKED')
GROUP BY allocation_date;
```
If `total_allocated > 0` for **any** date in the requested range, the property is unavailable.

### 2.3 Room-Based Availability Logic
For a property where `inventory_model = 'ROOM_BASED'`:
```sql
SELECT 
  dates.date,
  rt.total_inventory,
  COALESCE(SUM(ia.allocated_count), 0) as currently_allocated,
  (rt.total_inventory - COALESCE(SUM(ia.allocated_count), 0)) as remaining_inventory
FROM room_types rt
CROSS JOIN generate_series($check_in::date, ($check_out::date - INTERVAL '1 day')::date, INTERVAL '1 day') AS dates(date)
LEFT JOIN inventory_allocations ia 
  ON ia.room_type_id = rt.id 
  AND ia.allocation_date = dates.date::date
  AND ia.status IN ('CONFIRMED', 'HELD', 'MAINTENANCE_BLOCKED')
WHERE rt.id = $room_type_id AND rt.property_id = $property_id AND rt.active = true
GROUP BY dates.date, rt.total_inventory;
```
If for **any** night in the interval, $\text{remaining\_inventory} < \text{requested\_units}$, the reservation request is rejected with `INSUFFICIENT_INVENTORY`.

---

## 3. Reservation Lifecycle & State Machine

Every booking transitions through well-defined, auditable states:

```
                  ┌──────────────────────┐
                  │   [Initial Cart]     │
                  └──────────┬───────────┘
                             │ create_reservation / hold
                             ▼
                  ┌──────────────────────┐
                  │   PENDING_PAYMENT    │ ──(hold timeout: 15 min)──► EXPIRED
                  │  (inventory held)    │                             (inventory released)
                  └──────────┬───────────┘
                             │ payment_confirmed / instant_confirm
                             ▼
                  ┌──────────────────────┐
                  │      CONFIRMED       │ ──(guest/host cancel)─────► CANCELLED
                  │ (inventory allocated)│                             (inventory released)
                  └──────────┬───────────┘
                             │
            ┌────────────────┴────────────────┐
            ▼                                 ▼
┌───────────────────────┐         ┌───────────────────────────┐
│       COMPLETED       │         │  ESCROW_FROZEN / DISPUTE  │
│(escrow settles via    │         │ (24h freeze for caretaker │
│ NEFT to host account) │         │  or cleanliness dispute)  │
└───────────────────────┘         └───────────────────────────┘
```

### State Transitions & Permitted Operations:
1. `PENDING_PAYMENT`: Inventory is reserved with a lease expiration timestamp (`hold_expires_at = now() + 15 minutes`). If payment confirmation is not received before this timestamp, the allocation is reclaimed.
2. `CONFIRMED`: Permanent reservation. Inventory allocation status becomes `CONFIRMED`. 24-hour escrow window initiates.
3. `CANCELLED`: Reservation is cancelled by an authorized actor (guest or host according to property cancellation policy). Per-night inventory allocations are immediately deleted or marked `RELEASED`, returning stock to the search pool.
4. `COMPLETED`: Guest stayed, 24 hours passed after check-in without dispute. Escrow released for NEFT payout.
5. `ESCROW_FROZEN / DISPUTE`: Guest raised an issue within 24 hours of check-in. Payout is suspended pending resolution.

---

## 4. Server-Authoritative Pricing Engine

**Golden Rule:** Under no circumstances does the client frontend dictate prices, fees, taxes, or host payouts.

The pricing engine in `src/lib/pricing/engine.ts` executes the following algorithm:
1. **Base Stay Calculation:**
   $$\text{Base Stay} = \sum_{d \in \text{Nights}} \text{Rate}(d) \times \text{Units Booked}$$
2. **Cleaning Fee:**
   $$\text{Cleaning Fee} = \text{Property / Room Type Cleaning Fee} \quad (\text{default: ₹850})$$
3. **Guest Service Fee (5%):**
   $$\text{Guest Fee} = \operatorname{round}(\text{Base Stay} \times 0.05)$$
4. **GST on Guest Service Fee (18%):**
   $$\text{Guest Fee GST} = \operatorname{round}(\text{Guest Fee} \times 0.18)$$
5. **Total Guest Paid:**
   $$\text{Total Paid} = \text{Base Stay} + \text{Cleaning Fee} + \text{Guest Fee} + \text{Guest Fee GST}$$
6. **Host Platform Fee (4%):**
   $$\text{Host Fee} = \operatorname{round}(\text{Base Stay} \times 0.04)$$
7. **GST on Host Platform Fee (18%):**
   $$\text{Host Fee GST} = \operatorname{round}(\text{Host Fee} \times 0.18)$$
8. **Net Host Payout:**
   $$\text{Net Host Payout} = \text{Base Stay} + \text{Cleaning Fee} - \text{Host Fee} - \text{Host Fee GST}$$
9. **Immutable Price Snapshot:**
   Stored as JSONB in `bookings.price_snapshot`:
   ```json
   {
     "pricing_version": "2.0",
     "calculated_at": "2026-11-05T06:50:00.000Z",
     "currency": "INR",
     "nights": 3,
     "units_booked": 1,
     "nightly_rates": [5800, 5800, 5800],
     "base_price": 17400,
     "cleaning_fee": 850,
     "guest_fee_rate": 0.05,
     "guest_fee": 870,
     "guest_fee_gst_rate": 0.18,
     "guest_fee_gst": 157,
     "total_paid": 19277,
     "host_fee_rate": 0.04,
     "host_fee": 696,
     "host_fee_gst_rate": 0.18,
     "host_fee_gst": 125,
     "net_host_payout": 17429
   }
   ```

---

## 5. Concurrency Control & Double-Booking Prevention

### 5.1 The Concurrency Boundary
In a high-traffic OTA marketplace, simultaneous requests for the last available room or whole villa will arrive milliseconds apart. Without isolation, both requests read `count = 0` allocations and both proceed to write, resulting in catastrophic double-booking.

### 5.2 Transactional Row Locking Pattern
Payana prevents double bookings using PostgreSQL row-level locks via `@neondatabase/serverless` `Pool` client:

```sql
BEGIN;

-- 1. Acquire exclusive lock on the inventory entity
-- For Entire Property:
SELECT id, inventory_model, nightly_price 
FROM properties 
WHERE id = $1 
FOR UPDATE;

-- For Room-Based Property:
SELECT id, property_id, total_inventory, base_price 
FROM room_types 
WHERE id = $2 AND property_id = $1 
FOR UPDATE;

-- 2. Check current allocations while holding the lock
SELECT allocation_date, SUM(allocated_count) as total_booked
FROM inventory_allocations
WHERE property_id = $1 
  AND (room_type_id = $2 OR ($2 IS NULL AND room_type_id IS NULL))
  AND allocation_date >= $check_in 
  AND allocation_date < $check_out
  AND status IN ('CONFIRMED', 'HELD', 'MAINTENANCE_BLOCKED')
GROUP BY allocation_date;

-- 3. Verify that total_booked + requested_units <= capacity for every night
-- If check fails -> ROLLBACK and return 409 Conflict

-- 4. Insert booking record
INSERT INTO bookings (...) VALUES (...) RETURNING id;

-- 5. Insert per-night inventory allocation rows
INSERT INTO inventory_allocations (
  property_id, room_type_id, booking_id, allocation_date, allocated_count, status
) VALUES (...);

-- 6. Insert append-only booking event
INSERT INTO booking_events (
  booking_id, property_id, actor_id, event_type, old_status, new_status, metadata
) VALUES (...);

COMMIT;
```

**Why this is guaranteed race-free:**
Because `SELECT ... FOR UPDATE` acquires an exclusive lock on the parent property or room type row, all concurrent transactions targeting the exact same property or room type are queued sequentially. The second transaction only reads availability **after** the first transaction has either committed its allocations or rolled back.

### 5.3 Idempotency Keys
To protect against mobile network retries and accidental double-clicks, every booking request accepts an optional or generated `idempotency_key`. The booking service verifies whether a booking with this key already exists for the authenticated user and returns the existing booking without executing duplicate allocations.

---

## 6. Audit Trail & Operational Observability (`booking_events`)

Every state change creates an append-only row in `booking_events`:
- `BOOKING_CREATED`
- `INVENTORY_HELD`
- `INVENTORY_ALLOCATED`
- `BOOKING_CONFIRMED`
- `BOOKING_CANCELLED`
- `INVENTORY_RELEASED`
- `DISPUTE_RAISED`
- `DISPUTE_RESOLVED`
- `ESCROW_SETTLED`

This allows full post-incident diagnostics, revenue reconciliation, and audit compliance for dispute mediation.
Path: /media/amar/Storage1/zorstay/PAYANA_PHASE2_ARCHITECTURE.md
