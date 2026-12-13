/**
 * Converts a PostgreSQL DATE value to "YYYY-MM-DD" without timezone drift.
 *
 * node-postgres parses DATE columns into a JS Date at LOCAL midnight. Calling toISOString() on
 * that converts to UTC, so on any server east of UTC (e.g. Asia/Kolkata) 2026-12-15 becomes
 * "2026-12-14". Read the local calendar fields instead. Strings are taken as already dated.
 */
export function toDateOnly(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}
