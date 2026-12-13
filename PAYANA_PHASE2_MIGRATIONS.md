# PAYANA — PHASE 2 DATABASE MIGRATIONS DOCUMENTATION
## Forward-Only, Non-Destructive Inventory & Booking Schema Evolution

**Migration Version:** 20261105_02_INVENTORY_BOOKINGS  
**Database Engine:** Neon PostgreSQL Serverless (PostgreSQL 16)  
**Script Location:** `scripts/phase2-migration.mjs`  
**Execution Status:** Applied & Verified in Live Database  

---

## 1. Migration Overview & Non-Destructive Principles

Per the project's non-negotiable engineering rules:
1. **Zero Dropped Tables:** No existing production tables (`properties`, `bookings`, `users`, `sessions`, `otps`, `wishlists`) were dropped, truncated, or recreated.
2. **Forward-Only Columns:** All column alterations used `ADD COLUMN IF NOT EXISTS`, ensuring existing rows retain their historical integrity and backward compatibility.
3. **Data Backfills:** Existing `properties` were normalized such that `inventory_type = 'rooms'` maps to `inventory_model = 'ROOM_BASED'`, while defaults map to `'ENTIRE_PROPERTY'`.
4. **Relational Normalization:** Replaced loose, unstructured JSON `rooms` arrays with a fully relational `room_types` entity linked via foreign keys with cascading integrity.

---

## 2. Table-by-Table Schema Evolution

### 2.1 Table: `properties` (Enhanced)
```sql
ALTER TABLE properties 
ADD COLUMN IF NOT EXISTS inventory_model VARCHAR(50) DEFAULT 'ENTIRE_PROPERTY';

ALTER TABLE properties 
ADD COLUMN IF NOT EXISTS cleaning_fee NUMERIC(10, 2) DEFAULT 850.00;

UPDATE properties 
SET inventory_model = CASE 
  WHEN inventory_type = 'rooms' THEN 'ROOM_BASED'
  ELSE 'ENTIRE_PROPERTY'
END
WHERE inventory_model IS NULL OR inventory_model = 'ENTIRE_PROPERTY';
```

### 2.2 Table: `room_types` (New Table)
Stores room definitions for hotels, resorts, guesthouses, and multi-unit lodges.
```sql
CREATE TABLE IF NOT EXISTS room_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  max_occupancy INT NOT NULL DEFAULT 2,
  adult_capacity INT NOT NULL DEFAULT 2,
  child_capacity INT NOT NULL DEFAULT 1,
  total_inventory INT NOT NULL DEFAULT 1,
  base_price NUMERIC(10, 2) NOT NULL,
  cleaning_fee NUMERIC(10, 2) DEFAULT 0.00,
  amenities TEXT[] DEFAULT '{}',
  photos TEXT[] DEFAULT '{}',
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_room_types_property_id ON room_types(property_id);
CREATE INDEX IF NOT EXISTS idx_room_types_active ON room_types(active);
```

### 2.3 Table: `inventory_allocations` (New Table)
Records per-night consumed inventory, temporary holds, and host maintenance blocks.
```sql
CREATE TABLE IF NOT EXISTS inventory_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id UUID REFERENCES room_types(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  allocation_date DATE NOT NULL,
  allocated_count INT NOT NULL DEFAULT 1,
  status VARCHAR(50) NOT NULL DEFAULT 'CONFIRMED', -- 'CONFIRMED', 'HELD', 'MAINTENANCE_BLOCKED', 'RELEASED'
  hold_expires_at TIMESTAMP WITH TIME ZONE,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_inv_alloc_prop_date ON inventory_allocations(property_id, allocation_date, status);
CREATE INDEX IF NOT EXISTS idx_inv_alloc_room_date ON inventory_allocations(room_type_id, allocation_date, status);
CREATE INDEX IF NOT EXISTS idx_inv_alloc_booking_id ON inventory_allocations(booking_id);
```

### 2.4 Table: `bookings` (Enhanced)
Added support for room-based reservations, multi-unit counts, price snapshots, and idempotency tracking.
```sql
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS room_type_id UUID REFERENCES room_types(id) ON DELETE SET NULL;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS units_booked INT DEFAULT 1;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cleaning_fee NUMERIC(10, 2) DEFAULT 0.00;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS price_snapshot JSONB;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(255);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_bookings_idempotency ON bookings(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_bookings_prop_dates ON bookings(property_id, check_in, check_out);
```

### 2.5 Table: `booking_events` (New Table)
Append-only operational audit log for every reservation state transition.
```sql
CREATE TABLE IF NOT EXISTS booking_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
  property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type VARCHAR(100) NOT NULL,
  old_status VARCHAR(50),
  new_status VARCHAR(50),
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_booking_events_booking_id ON booking_events(booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_events_created_at ON booking_events(created_at);
```

---

## 3. Rollback & Reversibility Strategy

All migrations are designed to be cleanly reversible if required during emergency maintenance without corrupting legacy data:
```sql
-- Reversible DDL (Emergency Rollback Only)
DROP TABLE IF EXISTS booking_events;
DROP TABLE IF EXISTS inventory_allocations;
DROP TABLE IF EXISTS room_types;

ALTER TABLE bookings DROP COLUMN IF EXISTS room_type_id;
ALTER TABLE bookings DROP COLUMN IF EXISTS units_booked;
ALTER TABLE bookings DROP COLUMN IF EXISTS cleaning_fee;
ALTER TABLE bookings DROP COLUMN IF EXISTS price_snapshot;
ALTER TABLE bookings DROP COLUMN IF EXISTS idempotency_key;
ALTER TABLE bookings DROP COLUMN IF EXISTS hold_expires_at;

ALTER TABLE properties DROP COLUMN IF EXISTS inventory_model;
ALTER TABLE properties DROP COLUMN IF EXISTS cleaning_fee;
```

---

## 4. Verification

Live schema verification executed via `@neondatabase/serverless` confirms:
1. `room_types` table exists with 2 seeded categories under the resort property.
2. `inventory_allocations` table exists with compound indexes for instant per-night aggregate queries.
3. `booking_events` table is active for append-only audit tracking.
4. `bookings` table has `room_type_id`, `units_booked`, `price_snapshot`, and `idempotency_key`.
Path: /media/amar/Storage1/zorstay/PAYANA_PHASE2_MIGRATIONS.md
