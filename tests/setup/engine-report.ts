/**
 * Runs before every test file. Records which database engine the file actually used so the
 * run can print "which tests ran on which engine" (see engine-summary.ts).
 *
 * A test file may declare its engine by setting globalThis.__PAYANA_TEST_ENGINE__ at load time:
 *   "pg-mem"            — in-memory pg-mem database
 *   "TEST_DATABASE_URL" — real PostgreSQL via TEST_DATABASE_URL
 * Otherwise the engine is real PostgreSQL via DATABASE_URL, or the in-memory stores when
 * DATABASE_URL is unset (the app's `sql` client is null then).
 */
import { beforeAll } from "vitest";
import fs from "fs";
import path from "path";
import { Client } from "pg";

declare global {
  var __PAYANA_TEST_ENGINE__: string | undefined;
}

async function describeServer(connectionString: string): Promise<{ engine: string; version: string }> {
  const client = new Client({ connectionString });
  try {
    await client.connect();
    const res = await client.query("SELECT current_setting('server_version') AS v, current_setting('server_version_num')::int AS n");
    const num = Number(res.rows[0]?.n || 0);
    const major = Math.floor(num / 10000);
    return { engine: `Real PostgreSQL ${major}`, version: String(res.rows[0]?.v || "") };
  } catch {
    return { engine: "PostgreSQL (unreachable)", version: "" };
  } finally {
    await client.end().catch(() => {});
  }
}

beforeAll(async ({}, suite) => {
  const reportPath = process.env.PAYANA_ENGINE_REPORT;
  if (!reportPath) return;

  const filepath = (suite as any)?.filepath || (suite as any)?.file?.filepath || "unknown";
  const file = path.relative(process.cwd(), filepath).replace(/\\/g, "/");
  const declared = globalThis.__PAYANA_TEST_ENGINE__;

  let result: { engine: string; version: string };
  if (declared === "pg-mem") {
    result = { engine: "pg-mem (in-memory mock)", version: "" };
  } else if (declared === "TEST_DATABASE_URL" && process.env.TEST_DATABASE_URL) {
    result = await describeServer(process.env.TEST_DATABASE_URL);
  } else if (process.env.DATABASE_URL) {
    result = await describeServer(process.env.DATABASE_URL);
  } else {
    result = { engine: "In-memory stores (DATABASE_URL unset)", version: "" };
  }

  fs.appendFileSync(reportPath, JSON.stringify({ file, ...result }) + "\n");
});
