/**
 * CI guard: proves the test database is real PostgreSQL 16 before the suite runs.
 * Prints only the server version (never the connection string). Exits 1 otherwise.
 *
 *   TEST_DATABASE_URL=... npx tsx scripts/check-test-db-engine.ts
 */
import { Client } from "pg";

async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.error("DATABASE TEST ENGINE CHECK FAILED: TEST_DATABASE_URL is not set.");
    process.exit(1);
  }
  if (process.env.ALLOW_PGMEM === "1") {
    console.error("DATABASE TEST ENGINE CHECK FAILED: ALLOW_PGMEM=1 is not permitted here.");
    process.exit(1);
  }

  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    const res = await client.query(
      "SELECT current_setting('server_version') AS v, current_setting('server_version_num')::int AS n"
    );
    const version = String(res.rows[0]?.v || "");
    const major = Math.floor(Number(res.rows[0]?.n || 0) / 10000);
    if (major !== 16) {
      console.error(`DATABASE TEST ENGINE CHECK FAILED: expected PostgreSQL 16, got server_version ${version}.`);
      process.exit(1);
    }
    console.log("==========================================================");
    console.log(`DATABASE TEST ENGINE: Real PostgreSQL 16 (server_version ${version})`);
    console.log("==========================================================");
  } catch (err: any) {
    console.error("DATABASE TEST ENGINE CHECK FAILED: could not connect to TEST_DATABASE_URL.", err?.code || "");
    process.exit(1);
  } finally {
    await client.end().catch(() => {});
  }
}

main();
