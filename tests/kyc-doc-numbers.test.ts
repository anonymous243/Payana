import { describe, it, expect } from "vitest";
import { validateKycDocNumber, verhoeffValid, withBuiltInKycFormats, kycDocTypeId } from "@/lib/kyc/docNumbers";
import { sanitizeKycDocuments } from "@/lib/kyc/documents";
import { DEFAULT_KYC_DOC_RULES } from "@/lib/settings/types";

// Synthetic numbers that only satisfy the published formats (not real people).
const AADHAAR_OK = "2345 6789 0124"; // passes the Verhoeff checksum

const ok = (type: string, value: string) => expect(validateKycDocNumber(type, value).ok, `${type} ${value}`).toBe(true);
const bad = (type: string, value: string) => expect(validateKycDocNumber(type, value).ok, `${type} ${value}`).toBe(false);

describe("KYC document number formats", () => {
  it("Aadhaar: 12 digits, not starting 0/1, valid checksum; spaces/hyphens allowed", () => {
    ok("aadhaar", AADHAAR_OK);
    ok("aadhaar", "2345-6789-0124");
    ok("aadhaar", "234567890124");
    bad("aadhaar", "2345 6789 0123"); // checksum
    bad("aadhaar", "1234 5678 9012"); // starts with 1
    bad("aadhaar", "2345 6789 012"); // 11 digits
    bad("aadhaar", "2345 6789 01245"); // 13 digits
    bad("aadhaar", "2345 6789 012A");
    bad("aadhaar", "");
    expect(validateKycDocNumber("aadhaar", AADHAAR_OK)).toEqual({ ok: true, value: "234567890124" });
    expect(verhoeffValid("2363")).toBe(true);
  });

  it("PAN: 5 letters, 4 digits, 1 letter (case-insensitive input)", () => {
    ok("pan", "ABCPK1234F");
    ok("pan", "abcpk1234f");
    bad("pan", "ABCP1234F");
    bad("pan", "ABCPK12345");
    bad("pan", "1BCPK1234F");
  });

  it("Passport: 1 letter + 7 digits", () => {
    ok("passport", "K1234567");
    bad("passport", "K123456");
    bad("passport", "12345678");
    bad("passport", "KK123456");
  });

  it("Voter ID (EPIC): 3 letters + 7 digits", () => {
    ok("voter_id", "ABC1234567");
    bad("voter_id", "AB12345678");
    bad("voter_id", "ABC123456");
  });

  it("Driving licence: state + RTO + 11 characters (15 total), spaces/hyphens allowed", () => {
    ok("driving_licence", "KA01 20190012345");
    ok("driving_licence", "KA-01-2019-0012345");
    bad("driving_licence", "KA0120190012");
    bad("driving_licence", "1A0120190012345");
  });

  it("Bank account: 9 to 18 digits", () => {
    ok("cancelled_cheque", "50100491823901");
    bad("cancelled_cheque", "12345678");
    bad("cancelled_cheque", "5010049182390A");
  });

  it("Deed / bill / agreement numbers: letters, digits, '/' and '-'", () => {
    ok("property_deed", "SY-481/2");
    ok("electricity_bill", "1234567890");
    ok("rental_agreement", "REG-2026-1234");
    bad("property_deed", "S");
    bad("electricity_bill", "12<script>");
  });

  it("old labels map to the right type", () => {
    expect(kycDocTypeId("Government Photo ID (Aadhaar / Passport / Voter ID)")).toBe("aadhaar");
    expect(kycDocTypeId("Income Tax PAN Card")).toBe("pan");
    expect(kycDocTypeId("Aadhaar Card")).toBe("aadhaar");
  });
});

describe("Admin-saved rules always use the built-in formats", () => {
  it("old saved rules get new labels/formats and the new document types appear", () => {
    const oldSaved = [
      {
        ...DEFAULT_KYC_DOC_RULES[0],
        label: "Government Photo ID (Aadhaar / Passport / Voter ID)",
        docNumberRegex: "^[0-9]{12}$",
        enabled: true,
        required: true,
      },
      { ...DEFAULT_KYC_DOC_RULES[1], docNumberRegex: null, enabled: false },
    ];
    const merged = withBuiltInKycFormats(oldSaved as any, DEFAULT_KYC_DOC_RULES);
    const byId = Object.fromEntries(merged.map((r) => [r.id, r]));
    expect(byId.aadhaar.label).toBe("Aadhaar Card");
    expect(byId.aadhaar.docNumberRegex).toBe("^[2-9][0-9]{11}$");
    expect(byId.pan.enabled).toBe(false); // admin's choice kept
    expect(byId.pan.docNumberRegex).toBe("^[A-Z]{5}[0-9]{4}[A-Z]$");
    expect(byId.passport).toBeDefined();
    expect(byId.voter_id).toBeDefined();
    expect(byId.driving_licence).toBeDefined();
  });
});

describe("Server refuses a new KYC document with a wrong number", () => {
  const key = (n: number) => `kyc/2026-12/pyn_${1765000000000 + n}_a1b2c3d4_doc.jpg`;

  it("rejects a bad Aadhaar on a new upload and accepts a valid one", () => {
    const badRes = sanitizeKycDocuments([{ key: key(1), type: "Aadhaar Card", docTypeId: "aadhaar", docNumber: "1234 5678 9012" }], {
      existingKeys: [],
    });
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.error).toMatch(/Aadhaar/);

    const goodRes = sanitizeKycDocuments([{ key: key(1), type: "Aadhaar Card", docTypeId: "aadhaar", docNumber: AADHAAR_OK }], {
      existingKeys: [],
    });
    expect(goodRes.ok).toBe(true);
    if (goodRes.ok) {
      expect(goodRes.documents[0].docNumberMasked).toBe("••••0124");
      expect(goodRes.documents[0].docTypeId).toBe("aadhaar");
    }
  });

  it("a new upload of a known type without any number is refused", () => {
    const res = sanitizeKycDocuments([{ key: key(2), type: "PAN Card", docTypeId: "pan" }], { existingKeys: [] });
    expect(res.ok).toBe(false);
  });

  it("documents already saved (masked only) are kept as they are", () => {
    const res = sanitizeKycDocuments(
      [{ key: key(3), type: "Government Photo ID (Aadhaar / Passport / Voter ID)", docNumberMasked: "••••9012" }],
      { existingKeys: [key(3)] }
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.documents[0].docNumberMasked).toBe("••••9012");
  });
});
