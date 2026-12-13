-- ==============================================================================
-- PAYANA PRE-DEPLOY PROPERTY CATALOG AUDIT & REVIEW SCRIPT
-- ==============================================================================
-- Read-only SELECT queries to inspect all properties before production launch.
-- Review these rows to identify, unlist, or snooze any test or seeded listings.
-- ==============================================================================

-- 1. Full Catalog Overview: Status, Owner Info, Location & Timestamps
SELECT 
    p.id AS property_id,
    p.title,
    p.status,
    p.inventory_model,
    p.city,
    p.state,
    p.nightly_price,
    p.cleaning_fee,
    COALESCE(p.owner_id, p.host_id) AS owner_id,
    u.full_name AS owner_name,
    u.email AS owner_email,
    u.phone AS owner_phone,
    u.role AS owner_role,
    u.verified AS owner_verified,
    p.created_at,
    p.updated_at
FROM properties p
LEFT JOIN users u ON (p.owner_id = u.id OR p.host_id = u.id)
ORDER BY p.created_at DESC;

-- 2. Property Status Distribution Summary
SELECT 
    status,
    COUNT(*) AS total_count,
    COUNT(CASE WHEN inventory_model = 'ROOM_BASED' THEN 1 END) AS room_based_count,
    COUNT(CASE WHEN inventory_model = 'ENTIRE_PROPERTY' THEN 1 END) AS entire_place_count
FROM properties
GROUP BY status
ORDER BY total_count DESC;

-- 3. Potential Test / Seed Listings Inspection
-- Flags properties with test keywords in title, description, address or owner details
SELECT 
    p.id,
    p.title,
    p.status,
    p.city,
    p.nightly_price,
    u.email AS owner_email,
    p.created_at
FROM properties p
LEFT JOIN users u ON (p.owner_id = u.id OR p.host_id = u.id)
WHERE 
    p.title ILIKE '%test%' 
    OR p.title ILIKE '%demo%'
    OR p.title ILIKE '%mock%'
    OR p.city ILIKE '%test%'
    OR u.email ILIKE '%test%'
    OR u.email ILIKE '%example.com'
ORDER BY p.created_at DESC;

-- 4. Properties with Associated Bookings Count
SELECT 
    p.id AS property_id,
    p.title,
    p.status,
    COUNT(b.id) AS total_bookings,
    COUNT(CASE WHEN b.status = 'Confirmed' THEN 1 END) AS confirmed_bookings,
    COUNT(CASE WHEN b.status = 'Completed' THEN 1 END) AS completed_bookings
FROM properties p
LEFT JOIN bookings b ON b.property_id = p.id
GROUP BY p.id, p.title, p.status
ORDER BY total_bookings DESC;

-- ==============================================================================
-- OPERATIONAL ACTIONS (COMMENTED OUT - RUN MANUALLY ONLY WHEN NEEDED)
-- ==============================================================================
-- To snooze a test property so it is hidden from the public catalog:
-- UPDATE properties SET status = 'Snoozed', updated_at = NOW() WHERE id = 'YOUR_PROPERTY_ID';

-- To re-queue an active property for review:
-- UPDATE properties SET status = 'PENDING_REVIEW', updated_at = NOW() WHERE id = 'YOUR_PROPERTY_ID';
