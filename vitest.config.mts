import { defineConfig } from "vitest/config";
import crypto from "crypto";
import os from "os";
import path from "path";

const isCI = process.env.CI === "true" || process.env.CI === "1";

// CI must prove locking/concurrency on real PostgreSQL: no in-memory fallback is allowed there.
if (isCI) {
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error("CI configuration error: TEST_DATABASE_URL must be set (real PostgreSQL 16 required).");
  }
  if (process.env.ALLOW_PGMEM === "1") {
    throw new Error("CI configuration error: ALLOW_PGMEM=1 is not permitted in CI.");
  }
}

// Per-run file where each test file records the database engine it actually ran on.
const engineReportPath =
  process.env.PAYANA_ENGINE_REPORT ||
  path.join(os.tmpdir(), `payana-test-engines-${process.pid}-${Date.now()}.jsonl`);
process.env.PAYANA_ENGINE_REPORT = engineReportPath;

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    fileParallelism: false,
    setupFiles: ["./tests/setup/engine-report.ts"],
    globalSetup: ["./tests/setup/engine-summary.ts"],
    env: {
      // pg-mem is opt-in only (ALLOW_PGMEM=1 locally); never the default.
      ALLOW_PGMEM: process.env.ALLOW_PGMEM || "0",
      // Test-only MFA key: random per run unless the environment supplies one (CI does).
      MFA_ENCRYPTION_KEY: process.env.MFA_ENCRYPTION_KEY || crypto.randomBytes(32).toString("base64"),
      PAYANA_ENGINE_REPORT: engineReportPath,
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
