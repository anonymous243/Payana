/**
 * Payana permission catalogue and role → permission map.
 *
 * This is the ONE permission map. Routes authorize with
 * `requirePermission(req, "<resource>:<action>")` using a name from PERMISSIONS;
 * role names never appear in route authorization. Unknown roles get zero permissions.
 * tests/permission-matrix.test.ts pins every role's allow/deny set.
 */

export const PERMISSIONS = [
  // Admin console
  "audit:read",
  "bookings:read",
  "bookings:write",
  "calendar:write",
  // Read guest-host chats, only reported ones or those on disputed bookings; every view audited.
  "chats:review",
  "coupons:read",
  "dispute:refund",
  "documents:read",
  "finance:read",
  "finance:write",
  "health:read",
  "kyc:verify",
  "messages:read",
  "messages:write",
  "payout:approve",
  "payout:create",
  "policies:read",
  "refund:create",
  "reviews:moderate",
  "reviews:read",
  "reviews:write",
  "roles:manage",
  "settings:manage",
  "settings:read",
  "stays:moderate",
  "stays:read",
  "stays:write",
  "tax:read",
  "tax:write",
  "team:read",
  "users:read",
  "users:suspend",
  // Identity-scoped (act as a host / guest on your own records)
  "bookings:own",
  "bookings:own_property",
  "host_profile:own",
  "media:upload_own",
  "payout:view_own",
  "reviews:create_own",
  "stays:own",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Identity-scoped permissions are NOT granted by the "*" wildcard: they mean "acting as a
 * host/guest on your own records", not administrative power. This keeps super_admin out of
 * host-only and guest-only routes (as before the move away from role arrays).
 */
export const IDENTITY_SCOPED_PERMISSIONS: readonly Permission[] = [
  "bookings:own",
  "bookings:own_property",
  "host_profile:own",
  "media:upload_own",
  "payout:view_own",
  "reviews:create_own",
  "stays:own",
];

export const NAMED_ROLES = [
  "super_admin",
  "finance",
  "ops_inspector",
  "support",
  "read_only",
  "host",
  "guest",
] as const;

export type NamedRole = (typeof NAMED_ROLES)[number];

export const ROLE_PERMISSIONS: Record<NamedRole, readonly (Permission | "*")[]> = {
  super_admin: ["*"],
  finance: [
    "finance:read",
    "finance:write",
    "payout:create",
    "payout:approve",
    "refund:create",
    "dispute:refund",
    "tax:read",
    "tax:write",
    "bookings:read",
    "stays:read",
    "documents:read",
    "audit:read",
    "health:read",
    "settings:read",
    "team:read",
    "coupons:read",
    "policies:read",
  ],
  ops_inspector: [
    "stays:read",
    "stays:write",
    "stays:moderate",
    "bookings:read",
    "bookings:write",
    "calendar:write",
    "reviews:moderate",
    "reviews:read",
    "reviews:write",
    "messages:read",
    "kyc:verify",
    "documents:read",
    "audit:read",
    "health:read",
    "settings:read",
    "coupons:read",
  ],
  support: [
    "messages:read",
    "messages:write",
    "chats:review",
    "bookings:read",
    "reviews:read",
    "stays:read",
    "users:read",
    "health:read",
    "policies:read",
  ],
  read_only: [
    "finance:read",
    "stays:read",
    "bookings:read",
    "tax:read",
    "messages:read",
    "reviews:read",
    "users:read",
    "health:read",
    "settings:read",
    "team:read",
    "coupons:read",
    "audit:read",
    "policies:read",
  ],
  host: [
    "stays:own",
    "bookings:own_property",
    "payout:view_own",
    "host_profile:own",
    "media:upload_own",
    "reviews:create_own",
  ],
  guest: ["bookings:own", "reviews:create_own"],
};

/**
 * Roles that may use the admin console. The legacy "admin" role is gone (migration
 * 20261205_017 remapped every row; applied in production 2026-12-05) and is now an
 * unknown role with zero permissions and no admin-console access.
 */
export const ADMIN_ROLES = ["super_admin", "finance", "ops_inspector", "support", "read_only"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export function isAdminRole(role: string | undefined | null): role is AdminRole {
  return (ADMIN_ROLES as readonly string[]).includes((role || "").trim().toLowerCase());
}

export function isKnownPermission(permission: string): permission is Permission {
  return (PERMISSIONS as readonly string[]).includes(permission);
}

export function hasPermission(role: string | undefined | null, permission: string): boolean {
  if (!role || !isKnownPermission(permission)) return false;
  const normalizedRole = role.toLowerCase();

  if (!(NAMED_ROLES as readonly string[]).includes(normalizedRole)) {
    return false; // unknown role → zero permissions
  }

  const granted = ROLE_PERMISSIONS[normalizedRole as NamedRole];
  if (granted.includes(permission)) return true;
  return granted.includes("*") && !IDENTITY_SCOPED_PERMISSIONS.includes(permission);
}
