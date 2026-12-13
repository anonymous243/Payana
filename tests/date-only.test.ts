import { describe, it, expect } from "vitest";
import { toDateOnly } from "@/lib/dateOnly";

describe("toDateOnly: PostgreSQL DATE -> YYYY-MM-DD without timezone drift", () => {
  it("keeps the calendar day of a local-midnight Date (how node-postgres parses DATE)", () => {
    expect(toDateOnly(new Date(2026, 11, 15))).toBe("2026-12-15");
    expect(toDateOnly(new Date(2026, 0, 1))).toBe("2026-01-01");
    expect(toDateOnly(new Date(2026, 11, 31))).toBe("2026-12-31");
  });

  it("passes date strings through and handles empty/invalid input", () => {
    expect(toDateOnly("2026-12-15")).toBe("2026-12-15");
    expect(toDateOnly("2026-12-15T00:00:00.000Z")).toBe("2026-12-15");
    expect(toDateOnly(null)).toBe("");
    expect(toDateOnly(undefined)).toBe("");
    expect(toDateOnly(new Date("not a date"))).toBe("");
  });
});
