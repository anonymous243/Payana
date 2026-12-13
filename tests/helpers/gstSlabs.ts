import { sql } from "@/lib/db";

/**
 * Restores gst_slabs in a real test database to exactly what migration 20261115_015 seeds
 * (three unconfirmed slabs). Tests that confirm slabs or create new slab versions change the
 * ACTIVE set, so without this, GST tests pass or fail depending on test order. No-op without a DB.
 * Test-only: never call from application code.
 */
export async function resetDbGstSlabsToSeed(): Promise<void> {
  if (!sql) return;
  await sql`DELETE FROM gst_slabs;`;
  await sql`
    INSERT INTO gst_slabs (slab_name, min_paise, max_paise, rate_bps, itc_allowed, confirmed_by_ca, effective_from)
    VALUES
      ('Exempt / Nil Rated (TODO CA)', 0, 100000, 0, false, false, CURRENT_TIMESTAMP - interval '1 day'),
      ('Economy Tier (5% No ITC)', 100001, 750000, 500, false, false, CURRENT_TIMESTAMP - interval '1 day'),
      ('Luxury Tier (18% With ITC)', 750001, NULL, 1800, true, false, CURRENT_TIMESTAMP - interval '1 day');
  `;
}

/**
 * Removes the stored platform settings row so getPlatformSettings() returns the code defaults
 * (tax settings unconfirmed), matching resetInMemorySettings(). Test-only. No-op without a DB.
 */
export async function resetDbPlatformSettings(): Promise<void> {
  if (!sql) return;
  const [t] = await sql`SELECT to_regclass('public.platform_settings') IS NOT NULL AS exists;`;
  if (t?.exists) await sql`DELETE FROM platform_settings WHERE id = 'current';`;
}
