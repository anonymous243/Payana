# PAYANA — PHASE 2 DISCOVERY REPORT
## Production-Grade Inventory & Booking Engine Discovery

**Date:** November 2026  
**Auditor / Architect:** Principal Software Architect & Senior Backend Engineer  
**Repository:** `/media/amar/Storage1/zorstay`  
**Database:** Neon PostgreSQL Serverless (`@neondatabase/serverless: ^1.2.0`)  

---

## 1. Executive Summary

Phase 1 established authentication security, session issuance, and authorization controls around user identity and existing booking records (`PAYANA_PHASE1_SECURITY_REPORT.md`). However, an exhaustive inspection of the existing inventory and reservation flows reveals that Payana currently lacks a server-authoritative inventory engine, concurrency control, and transactional reservation guarantees.

Crucially:
1. **Frontend Disconnect:** Guest checkout (`src/app/checkout/page.tsx`) and Host onboarding (`src/app/host/onboard/page.tsx`) rely predominantly on browser `localStorage` (`payana_confirmed_bookings`, `payana_host_properties`, `payana_host_blocked_dates`) and static catalog definitions (`src/data/mockData.ts`), treating database synchronization as an unawaited fire-and-forget side effect.
2. **Missing Inventory Allocations:** The database schema has a `properties` table and a `bookings` table, but zero tables or mechanisms for tracking per-night availability, room types, or inventory capacity over time.
3. **No Double-Booking or Overbooking Protection:** Overlapping dates are never checked during booking creation. Two guests can book the exact same property or room for the exact same dates simultaneously.
4. **Client-Dictated Financials:** The existing `POST /api/bookings` route accepts client-provided `totalAmount`, `nights`, and `hostNetPayout` without verifying them against property rate cards, cleaning fees, or tax regulations.
5. **Lack of Room-Based Inventory Support:** Properties have a loose JSONB column (`rooms JSONB DEFAULT '[]'`) added in an earlier migration, but there are no normalized room type tables, no per-room inventory tracking, and no availability computation for multi-unit lodging (hotels, resorts, lodges, multi-cottage homestays).

This discovery report documents the existing schema, codebase components, concurrency vulnerabilities, and establishes the blueprint for Phase 2 implementation.

---

## 2. Current Database Schema & Constraints Analysis

Inspection of the live Neon PostgreSQL database reveals the following tables:

### 2.1 Table: `properties`
```sql
Column               | Type                     | Nullable | Default
---------------------+--------------------------+----------+----------------------------------
id                   | uuid                     | NO       | gen_random_uuid()
host_id              | uuid                     | YES      | NULL
title                | character varying        | NO       | NULL
category             | character varying        | NO       | NULL
space_type           | character varying        | YES      | 'Entire Place'
street_address       | text                     | NO       | NULL
landmark             | text                     | YES      | NULL
city                 | character varying        | NO       | NULL
state                | character varying        | NO       | NULL
pincode              | character varying        | NO       | NULL
nightly_price        | numeric                  | NO       | NULL
max_guests           | integer                  | NO       | 2
bedrooms             | integer                  | NO       | 1
beds                 | integer                  | NO       | 1
bathrooms            | integer                  | NO       | 1
amenities            | text[]                   | YES      | '{}'
cover_photo          | text                     | NO       | NULL
photos               | text[]                   | YES      | '{}'
description          | text                     | YES      | NULL
host_story           | text                     | YES      | NULL
hosting_style        | text                     | YES      | NULL
local_secret         | text                     | YES      | NULL
check_in_time        | character varying        | YES      | '01:00 PM'
check_out_time       | character varying        | YES      | '11:00 AM'
cancellation_policy  | character varying        | YES      | 'Flexible (100% refund up to 48 hrs before)'
status               | character varying        | YES      | 'Active'
created_at           | timestamp with time zone | YES      | now()
wifi_speed_mbps      | numeric                  | YES      | NULL
zero_chore_guarantee | boolean                  | YES      | true
inventory_type       | character varying        | YES      | 'entire'
rooms                | jsonb                    | YES      | '[]'::jsonb
host_name            | character varying        | YES      | NULL
host_avatar          | text                     | YES      | NULL
host_phone           | character varying        | YES      | NULL
```
**Key Gaps Identified:**
- `inventory_type` is an unconstrained string (`'entire'`). It needs a formalized standard enum/column (`ENTIRE_PROPERTY` vs `ROOM_BASED`).
- `rooms` is unstructured JSONB with no schema enforcement, preventing relational joins, row-level locking, and foreign key integrity.
- No direct connection between property capacity and inventory availability.

### 2.2 Table: `bookings`
```sql
Column               | Type                     | Nullable | Default
---------------------+--------------------------+----------+----------------------------------
id                   | uuid                     | NO       | gen_random_uuid()
booking_ref          | character varying        | NO       | NULL
property_id          | uuid                     | YES      | NULL
guest_id             | uuid                     | YES      | NULL
check_in             | date                     | NO       | NULL
check_out            | date                     | NO       | NULL
nights               | integer                  | NO       | NULL
guests               | integer                  | NO       | NULL
base_price           | numeric                  | NO       | NULL
guest_fee            | numeric                  | NO       | NULL
guest_fee_gst        | numeric                  | NO       | NULL
total_paid           | numeric                  | NO       | NULL
host_fee             | numeric                  | NO       | NULL
host_fee_gst         | numeric                  | NO       | NULL
net_host_payout      | numeric                  | NO       | NULL
status               | character varying        | YES      | 'Confirmed'
special_requests     | text                     | YES      | NULL
payment_method       | character varying        | YES      | 'UPI'
payment_id           | character varying        | YES      | NULL
created_at           | timestamp with time zone | YES      | now()
guest_name           | character varying        | YES      | NULL
guest_phone          | character varying        | YES      | NULL
guest_email          | character varying        | YES      | NULL
guest_avatar         | text                     | YES      | NULL
stay_id              | character varying        | YES      | NULL
property_title       | character varying        | YES      | NULL
stay_name            | character varying        | YES      | NULL
category             | character varying        | YES      | NULL
city                 | character varying        | YES      | NULL
state                | character varying        | YES      | NULL
address              | text                     | YES      | NULL
landmark             | text                     | YES      | NULL
cover_image          | text                     | YES      | NULL
host_name            | character varying        | YES      | NULL
host_avatar          | text                     | YES      | NULL
host_phone           | character varying        | YES      | NULL
escrow_status        | character varying        | YES      | 'In 24h Escrow'
escrow_settles_at    | timestamp with time zone | YES      | NULL
dispute_reason       | text                     | YES      | NULL
dispute_ticket       | character varying        | YES      | NULL
dispute_notes        | text                     | YES      | NULL
dispute_opened_at    | timestamp with time zone | YES      | NULL
meal_plan            | text                     | YES      | NULL
aadhaar_verified     | boolean                  | YES      | true
id_type              | character varying        | YES      | NULL
id_number            | character varying        | YES      | NULL
```
**Key Gaps Identified:**
- `property_id` is nullable and often empty because frontend passes mock string `stayId` (`"stay-1"`, `"1"`).
- No `room_type_id` or `units_booked` column for room-based reservations.
- No `idempotency_key` column to prevent duplicate submissions on retry or network blip.
- No `price_snapshot` column storing the exact calculation parameters (nightly rate, base, cleaning, tax breakdown, commission percentages) at the moment of reservation.
- No reservation hold timestamp (`hold_expires_at`) for pending checkouts.

### 2.3 Other Tables in System
- `users`: Stores user accounts (full_name, phone, email, role: guest/host/admin).
- `sessions`: Stores session tokens with 30-day expiry.
- `otps`: Stores verification OTPs with single-use and expiry tracking.
- `wishlists`: Stores user-saved properties.

---

## 3. Inventory Models: Entire-Property vs. Room-Based Requirements

| Requirement | Entire-Property Inventory (`ENTIRE_PROPERTY`) | Room-Based Inventory (`ROOM_BASED`) |
| :--- | :--- | :--- |
| **Typical Accommodation Types** | Private Villas, Farmhouses, Heritage Havelis, Entire Apartments, Homestays | Hotels, Resorts, Lodges, Multi-Room Guesthouses |
| **Unit of Reservation** | The whole property / stay | A specific `room_type_id` (e.g. "Deluxe Pool Villa", "Standard Heritage Room") with a quantity (`units_booked`) |
| **Inventory Quantity** | 1 per property | $N \ge 1$ per room type (e.g., 5 Deluxe Rooms, 10 Superior Suites) |
| **Availability Condition** | No overlapping confirmed/held reservation exists for the property across $[ \text{check\_in}, \text{check\_out} )$ | For every night in $[ \text{check\_in}, \text{check\_out} )$, $\text{allocated\_units} + \text{requested\_units} \le \text{total\_inventory}$ |
| **Check-in / Check-out Boundary** | Check-in inclusive, check-out exclusive ($[CI, CO)$). A guest checking out on Nov 10 allows another guest to check in on Nov 10. | Check-in inclusive, check-out exclusive ($[CI, CO)$). Inventory is returned on the morning of check-out date. |
| **Maintenance / Host Blocks** | Whole-property block for dates. | Can block entire property or block specific room types / individual unit counts. |
| **Pricing Derivation** | Property `nightly_price` + seasonal adjustments + single cleaning fee. | Room type `base_price` $\times$ units booked + extra guest charges + per-booking or per-room fee. |

---

## 4. Analysis of Existing Codebase Workflows

### 4.1 Guest Search & Stays (`src/app/stays/page.tsx` & `src/app/stays/[id]/StayDetailClient.tsx`)
- Reads static mock data from `src/data/mockData.ts`.
- Computes prices on the client using `calculateBookingPricing` from `src/lib/pricing.ts`.
- Date selection has no availability validation against the database; any date in the future can be selected and passed as query parameters (`?stay=stay-1&checkIn=2026-11-14&checkOut=2026-11-17&guests=2`) to `/checkout`.

### 4.2 Checkout Page (`src/app/checkout/page.tsx`)
- Reads parameters from URL, computes price breakdown client-side.
- In `handleExecutePayment`:
  1. Validates form fields on the client.
  2. Synthesizes a booking object.
  3. Writes booking to `localStorage.setItem("payana_confirmed_bookings", ...)`.
  4. Calls `fetch("/api/bookings", { method: "POST", ... }).catch(...)` as an unawaited fire-and-forget background sync.
  5. Advances immediately to `setStep("confirmed")`.
  - **Critical Issue:** If the network request fails, or if the user is unauthenticated (HTTP 401), the user is still shown a green "Booking Confirmed" screen with a client-generated `PYN-XXXXX` reference.

### 4.3 Host Onboarding (`src/app/host/onboard/page.tsx`)
- Form contains a toggle between `rentalType: "entire"` and `rentalType: "rooms"`.
- When `rentalType: "rooms"`, it lets the user add rooms with name, bed type, max guests, price per night, and ensuite bath.
- However, upon final step completion, it writes to `localStorage.setItem("payana_host_properties", ...)`. It never POSTs to any database endpoint.

### 4.4 Host Dashboard (`src/app/host/dashboard/page.tsx`)
- Reads listings from `localStorage.getItem("payana_host_properties")` or falls back to static default listings.
- Reads calendar blocks from `localStorage.getItem("payana_host_blocked_dates")`.
- Reads custom rates from `localStorage.getItem("payana_host_custom_rates")`.
- Reads bookings from `localStorage.getItem("payana_confirmed_bookings")`.
- Never fetches `/api/bookings` or `/api/properties`.

### 4.5 Bookings API (`src/app/api/bookings/route.ts`)
- In `POST /api/bookings`:
  - Enforces session authentication (Phase 1 fix).
  - Performs an unchecked `INSERT INTO bookings` without checking date overlap or room availability.
  - Accepts `totalAmount`, `nights`, and `hostNetPayout` from the request body.
  - Generates calculated platform fee columns using hardcoded percentages (`0.9`, `0.05`, `0.04`).
  - No database transaction (`BEGIN` / `COMMIT`).
  - No row locks.
  - No event log or price snapshot recorded.

---

## 5. Concurrency & Overselling Risk Assessment

Without an inventory reservation engine and transactional locks:
1. **The Classic Double-Booking Race:**
   - Two guests view the same villa for Nov 14–17 simultaneously.
   - Both submit bookings at the exact same moment.
   - Both `INSERT INTO bookings` succeed.
   - Result: Double booking of an entire property; physical conflict on check-in day.
2. **Room-Based Overselling:**
   - A boutique hotel has 2 Deluxe Heritage rooms.
   - 3 guests submit reservations for the same dates concurrently.
   - All 3 inserts succeed because no allocation count is queried or locked.
   - Result: The hotel is oversold by 1 room.
3. **Ghost Bookings from Unconfirmed Holds:**
   - If a booking process fails midway, inventory is either blocked permanently or never blocked at all.
4. **Idempotency Failures:**
   - A user on a poor mobile connection taps "Pay & Reserve" twice. Two separate booking records and two charges/holds are created.

---

## 6. Architecture Objectives for Phase 2 Implementation

To resolve all identified gaps:
1. **Schema Enhancements (Non-Destructive & Forward-Only):**
   - Add `inventory_model` to `properties` (`ENTIRE_PROPERTY`, `ROOM_BASED`).
   - Create `room_types` table for normalized room definitions with capacity and inventory limits.
   - Create `inventory_allocations` table for per-date quantity allocations and holds.
   - Create `booking_events` table for append-only state transitions.
   - Enhance `bookings` table with `room_type_id`, `units_booked`, `idempotency_key`, `price_snapshot`, `hold_expires_at`.
2. **Server-Authoritative Pricing Engine:**
   - Centralize pricing in `src/lib/pricing/engine.ts`.
   - Calculate all stay base prices, cleaning fees, 5% guest fee, 4% host fee, and 18% GST server-side.
   - Return immutable signed price snapshots.
3. **Availability Engine:**
   - Unified logic handling both entire properties ($N=1$) and room types ($N \ge 1$).
   - Check-in inclusive / check-out exclusive date logic.
   - Accurate calendar query supporting maintenance and seasonal blocks.
4. **Transactional Booking Service with Concurrency Control:**
   - Use Neon PostgreSQL transactions (`Pool` connection with `BEGIN ... COMMIT / ROLLBACK`).
   - Acquire row locks (`SELECT ... FOR UPDATE`) on target property / room type records before checking availability.
   - Insert booking and per-night `inventory_allocations` atomically within the transaction.
   - Record append-only `booking_events` for full operational observability.
5. **API & Frontend Wiring:**
   - Implement `/api/stays/[id]/availability` and `/api/stays/[id]/quote`.
   - Implement property and room type management endpoints.
   - Update `POST /api/bookings` to use the transactional service.
   - Ensure frontend checkout awaits real booking responses and displays server-returned errors.
Path: /media/amar/Storage1/zorstay/PAYANA_PHASE2_DISCOVERY.md
