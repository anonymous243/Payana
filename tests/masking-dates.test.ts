import { describe, it, expect } from "vitest";
import { maskDataForRole } from "@/lib/masking";

// Regression: masking copied every object with {...data}, so Date values (check_in, check_out,
// created_at from PostgreSQL) became {} for every role except super_admin. The host dashboard
// then crashed ("Objects are not valid as a React child") as soon as a host had a booking.
describe("maskDataForRole keeps dates", () => {
  const row = {
    booking_ref: "PYN-1",
    status: "Checked-in",
    check_in: new Date("2027-01-10T00:00:00+05:30"),
    created_at: new Date("2026-12-08T09:05:00Z"),
    guest_phone: "+919800000001",
    id_number: "1234",
  };

  it.each(["host", "guest", "support", "finance", "ops_inspector", "read_only"])("role %s", (role) => {
    const [out] = maskDataForRole([row], role);
    expect(out.check_in).toBeInstanceOf(Date);
    expect(out.check_in.getTime()).toBe(row.check_in.getTime());
    expect(JSON.parse(JSON.stringify(out)).created_at).toBe("2026-12-08T09:05:00.000Z");
  });

  it("hosts still never get ID numbers, and keep guest contact after check-in", () => {
    const [out] = maskDataForRole([row], "host");
    expect(out).not.toHaveProperty("id_number");
    expect(out.guest_phone).toBe("+919800000001"); // "Checked-in" is an active stay
  });
});
