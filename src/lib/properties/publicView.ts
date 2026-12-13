import { hasPermission } from "@/lib/permissions";

/**
 * Who may see what of a listing row.
 *
 * - Anyone: Active/Published listings, without the private columns below.
 * - The listing's host (host_id / owner_id = their account) and staff with stays:read: any status,
 *   all columns except admin-internal ones (staff see those too).
 *
 * Ownership is by account id only. A matching phone number is NOT ownership (anyone can register
 * an account with a phone that happens to match a listing).
 */

/** Never in public responses. */
export const PRIVATE_PROPERTY_COLUMNS = [
  "host_phone", // CLAUDE.md: host phone not in public stay data
  "street_address",
  "landmark",
  "listed_elsewhere",
  "other_listing_urls",
  "other_listings_checked_at",
  "other_listings_checked_by",
  "status_before_suspension",
] as const;

/** Only staff see these (they name admins). */
const STAFF_ONLY_COLUMNS = ["other_listings_checked_at", "other_listings_checked_by", "status_before_suspension"] as const;

const PUBLIC_STATUSES = ["active", "published"];

export function isPublicListingStatus(status: unknown): boolean {
  return PUBLIC_STATUSES.includes(String(status || "").trim().toLowerCase());
}

type Caller = { id?: string | number | null; role?: string | null } | null | undefined;

export function isListingOwner(caller: Caller, row: any): boolean {
  if (!caller?.id || !row) return false;
  const me = String(caller.id);
  return (row.host_id != null && String(row.host_id) === me) || (row.owner_id != null && String(row.owner_id) === me);
}

export function isListingStaff(caller: Caller): boolean {
  return Boolean(caller?.role && hasPermission(caller.role as any, "stays:read"));
}

/** Can this caller see the listing at all (any status)? */
export function canViewListing(caller: Caller, row: any): boolean {
  return isPublicListingStatus(row?.status) || isListingOwner(caller, row) || isListingStaff(caller);
}

/** The row as this caller may see it. */
export function viewListing(caller: Caller, row: any): any {
  if (!row) return row;
  const copy = { ...row };
  if (isListingStaff(caller)) return copy;
  if (isListingOwner(caller, row)) {
    for (const c of STAFF_ONLY_COLUMNS) delete copy[c];
    return copy;
  }
  for (const c of PRIVATE_PROPERTY_COLUMNS) delete copy[c];
  return copy;
}
