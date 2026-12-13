import { sql } from "@/lib/db";

/**
 * Admin listing review: reads every listing from PostgreSQL whatever its status
 * (the public /api/properties only returns Active ones, so new host listings
 * waiting for approval were never visible to admins).
 */

export const LISTING_FILTERS = ["pending", "active", "other", "all"] as const;
export type ListingFilter = (typeof LISTING_FILTERS)[number];

const PENDING = ["pending_review", "under review", "pending"];
const ACTIVE = ["active", "published"];

export function listingBucket(status: string | null | undefined): Exclude<ListingFilter, "all"> {
  const s = String(status || "").trim().toLowerCase();
  if (PENDING.includes(s)) return "pending";
  if (ACTIVE.includes(s)) return "active";
  return "other";
}

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : []);
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);

function summary(r: any) {
  const photos = arr(r.photos);
  return {
    id: String(r.id),
    title: r.title || "",
    category: r.category || null,
    city: r.city || null,
    state: r.state || null,
    status: r.status || null,
    bucket: listingBucket(r.status),
    nightlyPrice: r.nightly_price == null ? null : Number(r.nightly_price),
    maxGuests: r.max_guests == null ? null : Number(r.max_guests),
    coverPhoto: r.cover_photo || photos[0] || null,
    // true / false = host's answer; null = listing created before the question existed
    listedElsewhere: r.listed_elsewhere == null ? null : Boolean(r.listed_elsewhere),
    photoCount: photos.length + (r.cover_photo && !photos.includes(r.cover_photo) ? 1 : 0),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    host: {
      id: r.u_id ? String(r.u_id) : null,
      name: r.u_name || null,
      email: r.u_email || null,
      kycStatus: r.kyc_status || null,
      accountStatus: r.account_status || null,
    },
  };
}

export async function listAdminProperties(filter: ListingFilter) {
  if (!sql) throw new Error("Database unavailable.");
  const rows = await sql`
    SELECT p.*, u.id AS u_id, u.full_name AS u_name, u.email AS u_email, u.account_status,
           hp.kyc_status
    FROM properties p
    LEFT JOIN users u ON u.id = COALESCE(p.host_id, p.owner_id)
    LEFT JOIN host_profiles hp ON hp.host_id = u.id
    ORDER BY p.created_at DESC NULLS LAST
    LIMIT 500;
  `;
  const all = rows.map(summary);
  return filter === "all" ? all : all.filter((p: { bucket: string }) => p.bucket === filter);
}

export async function getAdminProperty(id: string) {
  if (!sql) throw new Error("Database unavailable.");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await sql`
    SELECT p.*, u.id AS u_id, u.full_name AS u_name, u.email AS u_email, u.account_status,
           hp.kyc_status
    FROM properties p
    LEFT JOIN users u ON u.id = COALESCE(p.host_id, p.owner_id)
    LEFT JOIN host_profiles hp ON hp.host_id = u.id
    WHERE p.id = ${id}::uuid
    LIMIT 1;
  `;
  if (!r) return null;
  const roomTypes = await sql`
    SELECT id, name, description, max_occupancy, total_inventory, base_price, active
    FROM room_types WHERE property_id = ${r.id} ORDER BY base_price ASC NULLS LAST;
  `.catch(() => []);
  const photos = arr(r.photos);
  const gallery = r.cover_photo && !photos.includes(r.cover_photo) ? [r.cover_photo, ...photos] : photos;
  return {
    ...summary(r),
    description: r.description || "",
    spaceType: r.space_type || null,
    inventoryModel: r.inventory_model || null,
    address: [r.street_address, r.landmark, r.city, r.state, r.pincode].filter(Boolean).join(", "),
    cleaningFee: r.cleaning_fee == null ? null : Number(r.cleaning_fee),
    bedrooms: r.bedrooms ?? null,
    beds: r.beds ?? null,
    bathrooms: r.bathrooms ?? null,
    amenities: arr(r.amenities),
    checkInTime: r.check_in_time || null,
    checkOutTime: r.check_out_time || null,
    hasCancellationPolicy: Boolean(r.cancellation_policy_id),
    otherListingUrls: arr(r.other_listing_urls),
    otherListingsCheckedAt: iso(r.other_listings_checked_at),
    otherListingsCheckedBy: r.other_listings_checked_by || null,
    gallery,
    roomTypes: roomTypes.map((t: any) => ({
      id: String(t.id),
      name: t.name || "",
      description: t.description || "",
      maxOccupancy: t.max_occupancy ?? null,
      units: t.total_inventory ?? null,
      basePrice: t.base_price == null ? null : Number(t.base_price),
      active: Boolean(t.active),
    })),
  };
}
