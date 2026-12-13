/**
 * Global setup/teardown: after the run, prints which test file ran on which database engine.
 * In CI every file must have run on real PostgreSQL 16, otherwise the run fails.
 */
import fs from "fs";

interface EngineRow {
  file: string;
  engine: string;
  version: string;
}

export default function setup() {
  const reportPath = process.env.PAYANA_ENGINE_REPORT;
  if (reportPath && fs.existsSync(reportPath)) fs.unlinkSync(reportPath);

  return () => {
    if (!reportPath || !fs.existsSync(reportPath)) {
      console.log("\n[TEST ENGINE REPORT] no engine records were written.\n");
      return;
    }

    const rows: EngineRow[] = fs
      .readFileSync(reportPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    fs.unlinkSync(reportPath);

    rows.sort((a, b) => a.file.localeCompare(b.file));
    const width = Math.max(...rows.map((r) => r.file.length), 10);

    const lines = ["", "================ TEST ENGINE REPORT (which tests ran on which engine) ================"];
    for (const r of rows) {
      lines.push(`  ${r.file.padEnd(width)}  ${r.engine}${r.version ? ` (server_version ${r.version})` : ""}`);
    }

    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.engine, (counts.get(r.engine) || 0) + 1);
    lines.push("  ----");
    for (const [engine, n] of counts) lines.push(`  ${engine}: ${n} test file(s)`);

    const allPg16 = rows.length > 0 && rows.every((r) => r.engine === "Real PostgreSQL 16");
    if (allPg16) {
      lines.push(`DATABASE TEST ENGINE: Real PostgreSQL 16 — all ${rows.length} test files`);
    } else {
      lines.push("DATABASE TEST ENGINE: NOT all test files ran on real PostgreSQL 16 (see table above)");
    }
    lines.push("=======================================================================================", "");
    console.log(lines.join("\n"));

    const isCI = process.env.CI === "true" || process.env.CI === "1";
    if (isCI && !allPg16) {
      throw new Error("CI requires every test file to run on real PostgreSQL 16.");
    }
  };
}
