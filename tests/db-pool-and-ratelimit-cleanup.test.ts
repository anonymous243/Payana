import { describe, it, expect, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { sql, getPoolMax } from "@/lib/db";
import { ensureRateLimitsTable, purgeExpiredRateLimits } from "@/lib/rateLimit";

const ROOT = path.resolve(__dirname, "..");

describe("DB pool settings", () => {
  const original = process.env.DB_POOL_MAX;
  afterEach(() => {
    if (original === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = original;
  });

  it("defaults to 10 connections and accepts DB_POOL_MAX within 1-50", () => {
    delete process.env.DB_POOL_MAX;
    expect(getPoolMax()).toBe(10);
    process.env.DB_POOL_MAX = "20";
    expect(getPoolMax()).toBe(20);
    for (const bad of ["0", "500", "abc", "-3"]) {
      process.env.DB_POOL_MAX = bad;
      expect(getPoolMax()).toBe(10);
    }
  });

  it("pool has timeouts and an idle-error listener (a dropped connection must not crash the app)", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/db.ts"), "utf8");
    expect(src).toContain("max: getPoolMax()");
    expect(src).toContain("connectionTimeoutMillis");
    expect(src).toContain("statement_timeout");
    expect(src).toMatch(/pgPoolInstance\.on\("error"/);
  });
});

describe("Rate limit cleanup (real database)", () => {
  it("deletes only windows that ended over an hour ago", async () => {
    if (!sql) return;
    await ensureRateLimitsTable();
    const tag = `purge_test_${Date.now()}`;
    await sql`
      INSERT INTO rate_limits (key, count, reset_at) VALUES
        (${tag + "_old"}, 3, NOW() - INTERVAL '2 hours'),
        (${tag + "_recent"}, 3, NOW() - INTERVAL '10 minutes'),
        (${tag + "_active"}, 3, NOW() + INTERVAL '10 minutes')
    `;

    const purged = await purgeExpiredRateLimits();
    expect(purged).toBeGreaterThanOrEqual(1);

    const left = await sql`SELECT key FROM rate_limits WHERE key LIKE ${tag + "%"} ORDER BY key`;
    expect(left.map((r: any) => r.key)).toEqual([tag + "_active", tag + "_recent"]);

    await sql`DELETE FROM rate_limits WHERE key LIKE ${tag + "%"}`;
  });

  it("expire-holds cron runs the cleanup without letting it fail the job", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/app/api/cron/expire-holds/route.ts"), "utf8");
    expect(src).toMatch(/try \{\s*purgedRateLimits = await purgeExpiredRateLimits\(\);\s*\} catch/);
  });
});
