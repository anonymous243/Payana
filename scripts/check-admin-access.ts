/**
 * READ-ONLY. Run before merging fix/admin-login-hardening, after migration 20261206_020 and
 * scripts/seed-super-admin.ts. After that branch, ONLY ACTIVE admin_team_members rows can log in
 * to /admin; this confirms at least one ACTIVE SUPER_ADMIN exists so nobody is locked out.
 * Emails are printed masked. Never writes.
 *
 * PowerShell:
 *   $s = Read-Host -AsSecureString "Owner DB URL"
 *   $env:MIGRATION_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
 *   npx tsx scripts/check-admin-access.ts
 *   Remove-Item Env:\MIGRATION_DATABASE_URL
 */
import { Client } from "pg";

const KNOWN_ROLES = ["SUPER_ADMIN", "FINANCE", "FINANCE_CONTROLLER", "OPS_INSPECTOR", "SUPPORT", "SUPPORT_AGENT", "READ_ONLY"];

function mask(email: string): string {
  const [user, domain] = String(email || "").split("@");
  if (!domain) return "***";
  return `${user.slice(0, 2)}***@${domain}`;
}

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error("MIGRATION_DATABASE_URL is not set.");
    process.exit(1);
  }
  const client = new Client({
    connectionString: url,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query("SET default_transaction_read_only = on;");
    const exists = await client.query("SELECT to_regclass('public.admin_team_members') IS NOT NULL AS ok;");
    if (!exists.rows[0].ok) {
      console.log("admin_team_members: MISSING  <-- run migrations first (20261206_020), then seed-super-admin.ts");
      process.exitCode = 2;
      return;
    }
    const rows = await client.query(
      "SELECT email, admin_role, status FROM admin_team_members ORDER BY admin_role, email;"
    );
    console.log("admin_team_members:");
    for (const r of rows.rows) {
      const note = KNOWN_ROLES.includes(String(r.admin_role).toUpperCase()) ? "" : "  <-- unknown role: this account gets NO access";
      console.log(`  ${mask(r.email)}  ${r.admin_role}  ${r.status}${note}`);
    }
    const supers = rows.rows.filter((r: any) => String(r.admin_role).toUpperCase() === "SUPER_ADMIN" && r.status === "ACTIVE");
    console.log("");
    console.log(`ACTIVE SUPER_ADMIN accounts: ${supers.length}${supers.length === 0 ? "  <-- DO NOT MERGE: nobody could log in to /admin" : ""}`);
    if (supers.length === 0) process.exitCode = 2;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Check failed:", err?.code || "unknown error");
  process.exit(1);
});
