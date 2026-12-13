import { describe, it, expect } from "vitest";
import { validateProfileUpdate } from "@/lib/account/profile";

describe("validateProfileUpdate", () => {
  it("accepts a valid name and 10-digit Indian mobile number, normalizing to +91", () => {
    const res = validateProfileUpdate({ full_name: "  Amar Rao  ", phone: "9876543210" });
    expect(res).toEqual({
      ok: true,
      data: { fullName: "Amar Rao", phone: "+919876543210" },
    });
  });

  it("accepts E.164 international phone numbers with spaces/dashes", () => {
    const res = validateProfileUpdate({ full_name: "Amar", phone: "+91 98765-43210" });
    expect(res).toEqual({
      ok: true,
      data: { fullName: "Amar", phone: "+919876543210" },
    });
  });

  it("allows clearing the phone number with an empty string", () => {
    const res = validateProfileUpdate({ full_name: "Amar", phone: "   " });
    expect(res).toEqual({
      ok: true,
      data: { fullName: "Amar", phone: null },
    });
  });

  it("rejects names shorter than 2 characters or with HTML angle brackets", () => {
    expect(validateProfileUpdate({ full_name: "A", phone: "" }).ok).toBe(false);
    expect(validateProfileUpdate({ full_name: "<script>", phone: "" }).ok).toBe(false);
  });

  it("rejects invalid phone numbers", () => {
    expect(validateProfileUpdate({ full_name: "Amar", phone: "12345" }).ok).toBe(false);
    expect(validateProfileUpdate({ full_name: "Amar", phone: "1234567890" }).ok).toBe(false);
  });
});
