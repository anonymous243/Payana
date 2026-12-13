import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { Client as RealPgClient } from "pg";
import { remapLegacyAdminRoles, maskEmailForLog } from "../scripts/migrate";

const MIGRATE_SRC = fs.readFileSync(path.join(process.cwd(), "scripts/migrate.ts"), "utf8");

/** Minimal fake pg client: answers the remap's SELECTs and records every UPDATE. */
function fakeClient(users: any[], team: any[] | null) {
  const updates: Array<{ text: string; params: any[] }> = [];
  return {
    updates,
    async query(text: string, params: any[] = []) {
      if (text.includes("FROM users WHERE")) return { rows: users };
      if (text.includes("information_schema.tables")) return { rows: [{ exists: team !== null }] };
      if (text.includes("FROM admin_team_members WHERE")) return { rows: team || [] };
      if (text.startsWith("UPDATE")) {
        updates.push({ text, params });
        return { rows: [], rowCount: text.includes("sessions") ? 2 : 1 };
      }
      throw new Error(`unexpected query: ${text}`);
    },
  };
}

describe("Migration 20261205_017: remap remaining legacy 'admin' roles", () => {
  it("is registered once, after every earlier migration, with a unique version", () => {
    const versions = [...MIGRATE_SRC.matchAll(/version:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(versions.filter((v) => v === "20261205_017")).toHaveLength(1);
    expect(new Set(versions).size).toBe(versions.length);
    // Registered after every earlier migration (later migrations may follow it)
    const idx = versions.indexOf("20261205_017");
    expect(versions.slice(0, idx).every((v) => v < "20261205_017")).toBe(true);
    expect(versions.slice(idx + 1).every((v) => v > "20261205_017")).toBe(true);
    expect(MIGRATE_SRC).toContain('name: "remap_remaining_legacy_admin_roles"');
  });

  it("maps to super_admin ONLY for exact SUPER_ADMIN_EMAILS entries, else support; prints old/new with masked emails", async () => {
    const client = fakeClient(
      [
        { id: "u-1", email: "Boss@Payana.in", role: "admin" },
        { id: "u-2", email: "staff@payana.in", role: "ADMIN" },
        { id: "u-3", email: "s@payana.in", role: "admin" }, // substring of boss@payana.in → NOT super_admin
      ],
      [{ id: "t-1", email: "boss@payana.in", admin_role: "admin" }, { id: "t-2", email: "ops@payana.in", admin_role: "Admin" }]
    );
    const lines: string[] = [];

    const result = await remapLegacyAdminRoles(client, " boss@payana.in , other@payana.in ", (l) => lines.push(l));

    const userUpdates = client.updates.filter((u) => u.text.startsWith("UPDATE users"));
    expect(userUpdates.map((u) => u.params)).toEqual([
      ["super_admin", "u-1"],
      ["support", "u-2"],
      ["support", "u-3"],
    ]);
    const teamUpdates = client.updates.filter((u) => u.text.startsWith("UPDATE admin_team_members"));
    expect(teamUpdates.map((u) => u.params)).toEqual([
      ["SUPER_ADMIN", "t-1"],
      ["SUPPORT_AGENT", "t-2"],
    ]);
    // Remapped users' sessions are revoked (tokens carry the old role)
    expect(client.updates.filter((u) => u.text.startsWith("UPDATE sessions"))).toHaveLength(3);
    expect(result).toEqual({ users: 3, teamMembers: 2, sessionsRevoked: 6 });

    const output = lines.join("\n");
    expect(output).toContain("role 'admin' -> 'super_admin'");
    expect(output).toContain("role 'ADMIN' -> 'support'");
    expect(output).toContain("admin_role 'Admin' -> 'SUPPORT_AGENT'");
    // Never prints full email addresses
    for (const email of ["boss@payana.in", "Boss@Payana.in", "staff@payana.in", "ops@payana.in"]) {
      expect(output).not.toContain(email);
    }
    expect(output).toContain(maskEmailForLog("staff@payana.in"));
  });

  it("refuses (changes nothing) when legacy rows exist but SUPER_ADMIN_EMAILS is empty", async () => {
    const client = fakeClient([{ id: "u-1", email: "boss@payana.in", role: "admin" }], null);
    await expect(remapLegacyAdminRoles(client, "", () => {})).rejects.toThrow(/SUPER_ADMIN_EMAILS is empty/);
    expect(client.updates).toHaveLength(0);
  });

  it("is a no-op when no legacy rows exist (SUPER_ADMIN_EMAILS may be empty)", async () => {
    const client = fakeClient([], []);
    const result = await remapLegacyAdminRoles(client, "", () => {});
    expect(result).toEqual({ users: 0, teamMembers: 0, sessionsRevoked: 0 });
    expect(client.updates).toHaveLength(0);
  });

  it.runIf(Boolean(process.env.TEST_DATABASE_URL))(
    "runs against real PostgreSQL inside a rolled-back transaction",
    async () => {
      const client = new RealPgClient({ connectionString: process.env.TEST_DATABASE_URL });
      await client.connect();
      try {
        await client.query("BEGIN");
        const suffix = Date.now();
        const boss = `mig_boss_${suffix}@payana.test`;
        const staff = `mig_staff_${suffix}@payana.test`;
        const ins = await client.query(
          `INSERT INTO users (full_name, email, role, verified) VALUES ('Boss', $1, 'admin', true), ('Staff', $2, 'Admin', true) RETURNING id, email`,
          [boss, staff]
        );
        const staffId = ins.rows.find((r: any) => r.email === staff).id;
        await client.query(
          `INSERT INTO sessions (user_id, token, expires_at, revoked) VALUES ($1, $2, NOW() + INTERVAL '1 hour', false)`,
          [staffId, `mig_token_${suffix}`]
        );

        await remapLegacyAdminRoles(client, boss, () => {});

        const roles = await client.query(`SELECT email, role FROM users WHERE email = ANY($1::text[]) ORDER BY email`, [[boss, staff]]);
        expect(roles.rows).toEqual([
          { email: boss, role: "super_admin" },
          { email: staff, role: "support" },
        ]);
        const sess = await client.query(`SELECT revoked FROM sessions WHERE token = $1`, [`mig_token_${suffix}`]);
        expect(sess.rows[0].revoked).toBe(true);
        const remaining = await client.query(`SELECT count(*)::int AS n FROM users WHERE LOWER(TRIM(role)) = 'admin'`);
        expect(remaining.rows[0].n).toBe(0);
      } finally {
        await client.query("ROLLBACK").catch(() => {});
        await client.end();
      }
    }
  );
});
