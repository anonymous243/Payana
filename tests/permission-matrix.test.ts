import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  PERMISSIONS,
  NAMED_ROLES,
  IDENTITY_SCOPED_PERMISSIONS,
  ADMIN_ROLES,
  isAdminRole,
  hasPermission,
  Permission,
} from "@/lib/permissions";

/**
 * APPROVED ROLE MATRIX (owner-reviewed source of truth).
 * Every role's ALLOW set is listed; everything else in PERMISSIONS is its DENY set.
 * Changing a role's access means changing this table in the same PR.
 */
const ADMIN_CONSOLE_PERMISSIONS = PERMISSIONS.filter(
  (p) => !IDENTITY_SCOPED_PERMISSIONS.includes(p)
) as Permission[];

const APPROVED_MATRIX: Record<string, readonly Permission[]> = {
  super_admin: ADMIN_CONSOLE_PERMISSIONS,
  finance: [
    "finance:read", "finance:write", "payout:create", "payout:approve", "refund:create",
    "dispute:refund", "tax:read", "tax:write", "bookings:read", "stays:read", "documents:read",
    "audit:read", "health:read", "settings:read", "team:read", "coupons:read", "policies:read",
  ],
  ops_inspector: [
    "stays:read", "stays:write", "stays:moderate", "bookings:read", "bookings:write",
    "calendar:write", "reviews:moderate", "reviews:read", "reviews:write", "messages:read",
    "kyc:verify", "documents:read", "audit:read", "health:read", "settings:read", "coupons:read",
  ],
  support: [
    "messages:read", "messages:write", "chats:review", "bookings:read", "reviews:read", "stays:read",
    "users:read", "health:read", "policies:read",
  ],
  read_only: [
    "finance:read", "stays:read", "bookings:read", "tax:read", "messages:read", "reviews:read",
    "users:read", "health:read", "settings:read", "team:read", "coupons:read", "audit:read",
    "policies:read",
  ],
  host: [
    "stays:own", "bookings:own_property", "payout:view_own", "host_profile:own",
    "media:upload_own", "reviews:create_own",
  ],
  guest: ["bookings:own", "reviews:create_own"],
};

const SRC_ROOT = path.join(process.cwd(), "src");

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

interface CallSite {
  file: string;
  line: number;
  fn: string;
  arg: string;
}

function findCalls(fnName: "requirePermission" | "hasPermission"): CallSite[] {
  const sites: CallSite[] = [];
  // requirePermission(req, <arg>)  |  hasPermission(<role expr>, <arg>)
  const re = new RegExp(`\\b${fnName}\\(\\s*([^,()]+(?:\\([^()]*\\))?)\\s*,\\s*([^)]*)\\)`, "g");
  for (const file of listSourceFiles(SRC_ROOT)) {
    const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
    if (rel === "src/lib/permissions.ts" || rel === "src/lib/apiAuth.ts") continue;
    const text = fs.readFileSync(file, "utf8");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const line = text.slice(0, m.index).split("\n").length;
      sites.push({ file: rel, line, fn: fnName, arg: m[2].trim() });
    }
  }
  return sites;
}

describe("Permission model: one map, named permissions only", () => {
  const requireSites = findCalls("requirePermission");
  const hasSites = findCalls("hasPermission");

  it("finds the route authorization call sites (scanner sanity check)", () => {
    expect(requireSites.length).toBeGreaterThanOrEqual(35);
    expect(hasSites.length).toBeGreaterThanOrEqual(8);
  });

  it("every requirePermission / hasPermission call passes ONE string-literal permission that exists in the map", () => {
    const problems: string[] = [];
    for (const site of [...requireSites, ...hasSites]) {
      const literal = /^["']([^"']+)["']$/.exec(site.arg);
      if (!literal) {
        problems.push(`${site.file}:${site.line} ${site.fn} argument is not a single string literal: ${site.arg}`);
        continue;
      }
      if (!(PERMISSIONS as readonly string[]).includes(literal[1])) {
        problems.push(`${site.file}:${site.line} ${site.fn} uses unknown permission '${literal[1]}'`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("no role names or role arrays are used for route authorization", () => {
    const roleNames = [...NAMED_ROLES, "admin"];
    const offenders = requireSites.filter(
      (s) => s.arg.startsWith("[") || roleNames.some((r) => s.arg === `"${r}"` || s.arg === `'${r}'`)
    );
    expect(offenders).toEqual([]);

    for (const file of listSourceFiles(SRC_ROOT)) {
      const text = fs.readFileSync(file, "utf8");
      expect(text.includes("requireRolePermission"), file).toBe(false);
    }
  });

  it("there is exactly one role → permission map in src/", () => {
    const defs = listSourceFiles(SRC_ROOT).filter((f) =>
      /export const ROLE_PERMISSIONS\b/.test(fs.readFileSync(f, "utf8"))
    );
    expect(defs.map((f) => path.relative(process.cwd(), f).replace(/\\/g, "/"))).toEqual([
      "src/lib/permissions.ts",
    ]);
  });

  it("every catalogued permission is used by at least one role or call site", () => {
    const used = new Set<string>([
      ...requireSites.map((s) => s.arg.replace(/["']/g, "")),
      ...hasSites.map((s) => s.arg.replace(/["']/g, "")),
      ...Object.values(APPROVED_MATRIX).flat(),
    ]);
    const unused = PERMISSIONS.filter((p) => !used.has(p));
    expect(unused).toEqual([]);
  });

  describe("each role's allow and deny sets match the approved matrix", () => {
    for (const [role, allowed] of Object.entries(APPROVED_MATRIX)) {
      it(`${role}`, () => {
        const actualAllow = PERMISSIONS.filter((p) => hasPermission(role, p));
        const actualDeny = PERMISSIONS.filter((p) => !hasPermission(role, p));
        const expectedAllow = PERMISSIONS.filter((p) => allowed.includes(p));
        const expectedDeny = PERMISSIONS.filter((p) => !allowed.includes(p));
        expect(actualAllow).toEqual(expectedAllow);
        expect(actualDeny).toEqual(expectedDeny);
        // Role-name casing must not matter
        expect(PERMISSIONS.filter((p) => hasPermission(role.toUpperCase(), p))).toEqual(expectedAllow);
      });
    }

    it("matrix covers every named role", () => {
      for (const role of NAMED_ROLES) expect(Object.keys(APPROVED_MATRIX)).toContain(role);
    });
  });

  it("unknown roles and unknown permissions get zero access", () => {
    for (const role of ["", "admin", "ADMIN", " admin ", "root", "administrator", "SUPER-ADMIN", "finance_controller", "support_agent", "*"]) {
      expect(PERMISSIONS.filter((p) => hasPermission(role, p))).toEqual([]);
    }
    expect(hasPermission(undefined, "finance:read")).toBe(false);
    expect(hasPermission(null, "finance:read")).toBe(false);
    for (const role of NAMED_ROLES) {
      expect(hasPermission(role, "finance:reed")).toBe(false);
      expect(hasPermission(role, "*")).toBe(false);
    }
  });

  it("legacy 'admin' role is fully removed: no permissions, no admin console, no role checks in source", () => {
    expect(isAdminRole("admin")).toBe(false);
    expect(isAdminRole("ADMIN")).toBe(false);
    expect((ADMIN_ROLES as readonly string[]).includes("admin")).toBe(false);
    expect((NAMED_ROLES as readonly string[]).includes("admin")).toBe(false);
    for (const r of ["super_admin", "finance", "ops_inspector", "support", "read_only"]) {
      expect(isAdminRole(r)).toBe(true);
    }
    expect(isAdminRole("host")).toBe(false);
    expect(isAdminRole("guest")).toBe(false);

    // No source file may authorize or branch on the legacy role string.
    const legacyCheck = /(role|Role)\S*\s*[!=]==?\s*["']admin["']|["']admin["']\s*[!=]==?\s*\S*(role|Role)/;
    const offenders: string[] = [];
    for (const file of listSourceFiles(SRC_ROOT)) {
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((l, i) => { if (legacyCheck.test(l)) offenders.push(`${path.relative(SRC_ROOT, file)}:${i + 1}`); });
    }
    expect(offenders).toEqual([]);
  });
});
