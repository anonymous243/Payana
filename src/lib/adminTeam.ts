import { sql } from "@/lib/db";
import type { AdminRole } from "@/lib/permissions";

/**
 * admin_team_members is the ONLY source of admin identity and role (CLAUDE.md §6).
 * No hardcoded emails, no SUPER_ADMIN_EMAILS shortcut, no automatic seeding at runtime.
 * New admins are added by an existing super admin (Team page) or scripts/seed-super-admin.ts.
 */
const TEAM_ROLE_MAP: Readonly<Record<string, AdminRole>> = {
  SUPER_ADMIN: "super_admin",
  FINANCE: "finance",
  FINANCE_CONTROLLER: "finance",
  OPS_INSPECTOR: "ops_inspector",
  SUPPORT: "support",
  SUPPORT_AGENT: "support",
  READ_ONLY: "read_only",
};

/** Maps a team role (e.g. FINANCE_CONTROLLER) to a permission role. Unknown roles map to null (no access). */
export function mapTeamRoleToAdminRole(teamRole: unknown): AdminRole | null {
  const key = String(teamRole || "").trim().toUpperCase();
  return TEAM_ROLE_MAP[key] ?? null;
}

export const TEAM_STATUSES = ["ACTIVE", "DEACTIVATED", "INACTIVE"] as const;

const isActiveSuperAdmin = (role: unknown, status: unknown) =>
  mapTeamRoleToAdminRole(role) === "super_admin" && String(status || "").toUpperCase() === "ACTIVE";

/**
 * Server-side rules for changing a team member's role or status (Team page PATCH and the
 * re-invite upsert in POST):
 *  - nobody changes their own role or status (another super admin must do it);
 *  - the last active super admin can never be demoted or deactivated (no lock-out).
 * `otherActiveSuperAdmins` = active super admins excluding the target, counted under lock.
 * Returns null when allowed, else the HTTP status and a message for the admin.
 */
export function checkTeamChange(input: {
  actorEmail: string;
  target: { email: string; admin_role: string; status: string };
  newRole?: string | null;
  newStatus?: string | null;
  otherActiveSuperAdmins: number;
}): { status: number; error: string } | null {
  const { actorEmail, target, otherActiveSuperAdmins } = input;
  const newRole = input.newRole ?? target.admin_role;
  const newStatus = input.newStatus ?? target.status;
  const changes =
    String(newRole).toUpperCase() !== String(target.admin_role).toUpperCase() ||
    String(newStatus).toUpperCase() !== String(target.status).toUpperCase();
  if (!changes) return null;

  if (actorEmail && actorEmail.trim().toLowerCase() === String(target.email).trim().toLowerCase()) {
    return { status: 400, error: "You cannot change your own role or status. Ask another super admin." };
  }
  if (isActiveSuperAdmin(target.admin_role, target.status) && !isActiveSuperAdmin(newRole, newStatus) && otherActiveSuperAdmins < 1) {
    return { status: 409, error: "Payana must always have at least one active super admin. Add another super admin first." };
  }
  return null;
}

export type TeamLookup =
  | { found: false }
  | { found: true; active: boolean; name: string; role: AdminRole | null; teamRole: string };

/** Looks up an admin by email in admin_team_members. A missing table means "no admins". */
export async function findAdminTeamMember(email: string): Promise<TeamLookup> {
  if (!sql || !email) return { found: false };
  let rows: any[] = [];
  try {
    rows = await sql`
      SELECT name, admin_role, status
      FROM admin_team_members
      WHERE lower(email) = ${email.trim().toLowerCase()}
      LIMIT 1;
    `;
  } catch {
    // Table not created yet (migration 20261206_020 not applied): nobody is an admin.
    return { found: false };
  }
  const row = rows[0];
  if (!row) return { found: false };
  return {
    found: true,
    active: row.status === "ACTIVE",
    name: row.name || "Administrator",
    role: mapTeamRoleToAdminRole(row.admin_role),
    teamRole: String(row.admin_role || ""),
  };
}
