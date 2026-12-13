import { sql } from "@/lib/db";

/** Fixture admin identities shared by many test files (in-memory admin login tests). */
export const FIXTURE_ADMIN_ID = "00000000-0000-0000-0000-000000000001";
export const FIXTURE_ADMIN_EMAILS = ["admin@payana.in", "superadmin@payana.in"];

/**
 * createPersistentSession() inserts a real users row for the session's user so the sessions FK
 * holds. When test files share a real database, an earlier file leaves that fixture admin in
 * `users` (without MFA), and the admin login route then finds it instead of the test's in-memory
 * admin, so results depend on file order. Remove those rows (and their OTPs) before in-memory
 * login tests.
 */
export async function removeFixtureAdminRows(): Promise<void> {
  if (!sql) return;
  // Leftover OTP rows for these emails make the login route take its database path.
  await sql`DELETE FROM auth_otps WHERE lower(identifier) = ANY(${FIXTURE_ADMIN_EMAILS});`;
  await sql`DELETE FROM otps WHERE lower(identifier) = ANY(${FIXTURE_ADMIN_EMAILS});`;
  // /api/admin/team seeds admin@payana.in as an ACTIVE super admin on first use; login then
  // creates a fresh users row for it (new id, no MFA) instead of using the in-memory admin.
  const [team] = await sql`SELECT to_regclass('public.admin_team_members') IS NOT NULL AS exists;`;
  if (team?.exists) {
    await sql`DELETE FROM admin_team_members WHERE lower(email) = ANY(${FIXTURE_ADMIN_EMAILS});`;
  }
  await sql`
    DELETE FROM users
    WHERE id = ${FIXTURE_ADMIN_ID}::uuid OR lower(email) = ANY(${FIXTURE_ADMIN_EMAILS});
  `;
}
