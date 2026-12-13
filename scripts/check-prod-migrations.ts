/**
 * READ-ONLY production check. Prints which migrations are applied and whether the columns the
 * pending migrations depend on exist. Never writes. Reads the URL from MIGRATION_DATABASE_URL.
 *
 * PowerShell:
 *   $s = Read-Host -AsSecureString "Owner DB URL"
 *   $env:MIGRATION_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
 *   npx tsx scripts/check-prod-migrations.ts
 *   Remove-Item Env:\MIGRATION_DATABASE_URL
 */
import { Client } from "pg";

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error("MIGRATION_DATABASE_URL is not set.");
    process.exit(1);
  }
  const client = new Client({ connectionString: url, ssl: url.includes("localhost") ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("SET default_transaction_read_only = on;");
    const applied = await client.query(
      "SELECT version, name FROM schema_migrations ORDER BY version DESC LIMIT 10;"
    );
    console.log("Latest applied migrations:");
    for (const r of applied.rows) console.log(`  ${r.version}  ${r.name}`);

    const has = async (table: string, column: string) =>
      (
        await client.query(
          "SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2;",
          [table, column]
        )
      ).rows.length > 0;

    // Query the version directly: the list above only shows the newest 10.
    const payoutsApplied =
      (await client.query("SELECT 1 FROM schema_migrations WHERE version = '20261206_018';")).rows.length > 0;
    console.log("");
    console.log(`Payout migration 20261206_018 applied: ${payoutsApplied ? "YES" : "NO  <-- live cancellations likely failing"}`);
    console.log(`payouts.utr column exists:            ${(await has("payouts", "utr")) ? "yes" : "no"}`);
    console.log(`properties.check_out_time exists:     ${(await has("properties", "check_out_time")) ? "yes" : "no  <-- merge fix/migration-check-out-time before migrating"}`);
    console.log(`bookings.dispute_reason exists:       ${(await has("bookings", "dispute_reason")) ? "yes" : "no"}`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Check failed:", err?.code || err?.message || "unknown error");
  process.exit(1);
});
