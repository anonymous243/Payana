import { sql } from "@/lib/db";
import { Stay } from "@/types";
import { mapDbPropertyToStay } from "./catalogMapper";
import { hasUsersAvatarColumn } from "@/lib/account/profile";

export { mapDbPropertyToStay };

/**
 * Fetches all Active properties from the PostgreSQL database
 * Production Rule: NEVER falls back to mockData in production.
 * If database has 0 active properties, returns empty array.
 */
export async function getActivePropertiesFromDb(): Promise<Stay[]> {
  if (!sql) {
    return [];
  }

  try {
    const hasAvatar = await hasUsersAvatarColumn();
    const rows = hasAvatar
      ? await sql`
          SELECT p.*, u.full_name as host_name, u.avatar_url as host_avatar 
          FROM properties p
          LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
          WHERE p.status ILIKE 'active' OR p.status ILIKE 'published'
          ORDER BY p.created_at DESC;
        `
      : await sql`
          SELECT p.*, u.full_name as host_name 
          FROM properties p
          LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
          WHERE p.status ILIKE 'active' OR p.status ILIKE 'published'
          ORDER BY p.created_at DESC;
        `;

    if (!rows || rows.length === 0) {
      return [];
    }

    const propIds = rows.map((r: any) => String(r.id));
    const reviewsByProp: Record<string, any[]> = {};

    try {
      const reviewRows = await sql`
        SELECT r.*, u.full_name as author_name
        FROM reviews r
        LEFT JOIN users u ON r.user_id = u.id
        WHERE r.property_id::text = ANY(${propIds}) AND r.status = 'APPROVED';
      `;
      for (const rev of reviewRows) {
        const pId = String(rev.property_id);
        if (!reviewsByProp[pId]) reviewsByProp[pId] = [];
        reviewsByProp[pId].push(rev);
      }
    } catch {}

    return rows.map((row: any) => mapDbPropertyToStay(row, reviewsByProp[String(row.id)] || []));
  } catch (err) {
    console.error("Error fetching active properties from DB:", err);
    return [];
  }
}

/**
 * Fetches a single Active property by ID from the database
 * Returns null if not found or not active (caller renders 404).
 */
export async function getActivePropertyByIdFromDb(id: string): Promise<Stay | null> {
  if (!sql || !id) {
    return null;
  }

  try {
    const hasAvatar = await hasUsersAvatarColumn();
    const rows = hasAvatar
      ? await sql`
          SELECT p.*, u.full_name as host_name, u.avatar_url as host_avatar 
          FROM properties p
          LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
          WHERE (p.id::text = ${id} OR p.id = ${id})
            AND (p.status ILIKE 'active' OR p.status ILIKE 'published')
          LIMIT 1;
        `
      : await sql`
          SELECT p.*, u.full_name as host_name 
          FROM properties p
          LEFT JOIN users u ON p.owner_id = u.id OR p.host_id = u.id
          WHERE (p.id::text = ${id} OR p.id = ${id})
            AND (p.status ILIKE 'active' OR p.status ILIKE 'published')
          LIMIT 1;
        `;

    if (!rows || rows.length === 0) {
      return null;
    }

    let reviews: any[] = [];
    try {
      reviews = await sql`
        SELECT r.*, u.full_name as author_name
        FROM reviews r
        LEFT JOIN users u ON r.user_id = u.id
        WHERE r.property_id::text = ${String(rows[0].id)} AND r.status = 'APPROVED'
        ORDER BY r.created_at DESC;
      `;
    } catch {}

    if (rows[0].inventory_model === "ROOM_BASED") {
      try {
        rows[0].room_types = await sql`
          SELECT id, name, description, max_occupancy, base_price, cleaning_fee, total_inventory, amenities
          FROM room_types
          WHERE property_id = ${rows[0].id} AND active = true
          ORDER BY base_price ASC;
        `;
      } catch {}
    }

    const stay = mapDbPropertyToStay(rows[0], reviews);

    // The policy the booking will actually use (same lookup as hold creation).
    stay.cancellationPolicy = null;
    if (rows[0].cancellation_policy_id) {
      try {
        const [pol] = await sql`
          SELECT id, display_name, description FROM cancellation_policies
          WHERE id::text = ${String(rows[0].cancellation_policy_id)} AND active = true LIMIT 1;
        `;
        if (pol) {
          const tiers = await sql`
            SELECT guest_explanation FROM cancellation_policy_tiers
            WHERE policy_id = ${pol.id} ORDER BY cutoff_hours DESC;
          `;
          stay.cancellationPolicy = {
            name: pol.display_name,
            description: pol.description || "",
            rules: tiers.map((t: any) => t.guest_explanation).filter(Boolean),
          };
        }
      } catch {}
    }
    return stay;
  } catch (err) {
    console.error(`Error fetching property ${id} from DB:`, err);
    return null;
  }
}
