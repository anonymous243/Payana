/**
 * Document number formats for host KYC. Used by the host dashboard (instant feedback)
 * and by /api/host/profile (the check that counts). Pure functions: safe in the browser.
 *
 * Only the last 4 characters of any number are ever stored (see lib/kyc/documents.ts).
 */
import type { KycDocRule } from "@/lib/settings/types";

export interface KycDocFormat {
  label: string;
  numberLabel: string;
  placeholder: string;
  /** Exact length after normalising (spaces/hyphens removed), when the format has one. */
  length: number | null;
  maxInput: number;
  /** Pattern for the normalised value (shown to admins in settings). */
  regex: string;
  /** Plain-language rule shown to the host when the number is wrong. */
  hint: string;
  /** Characters removed before checking. */
  strip: RegExp;
  checksum?: (normalised: string) => boolean;
}

// ---- Aadhaar checksum (Verhoeff), as used by UIDAI ----
const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verhoeffValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let c = 0;
  const reversed = digits.split("").reverse();
  for (let i = 0; i < reversed.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(reversed[i])]];
  }
  return c === 0;
}

const SPACES_AND_HYPHENS = /[\s-]/g;
const SPACES = /\s/g;

export const KYC_DOC_FORMATS: Record<string, KycDocFormat> = {
  aadhaar: {
    label: "Aadhaar Card",
    numberLabel: "12-digit Aadhaar Number",
    placeholder: "e.g. 2345 6789 0123",
    length: 12,
    maxInput: 14,
    regex: "^[2-9][0-9]{11}$",
    hint: "Aadhaar number must be exactly 12 digits and cannot start with 0 or 1.",
    strip: SPACES_AND_HYPHENS,
    checksum: verhoeffValid,
  },
  pan: {
    label: "PAN Card",
    numberLabel: "10-character PAN",
    placeholder: "e.g. ABCPK1234F",
    length: 10,
    maxInput: 10,
    regex: "^[A-Z]{5}[0-9]{4}[A-Z]$",
    hint: "PAN must be 10 characters: 5 letters, then 4 digits, then 1 letter (e.g. ABCPK1234F).",
    strip: SPACES,
  },
  passport: {
    label: "Indian Passport",
    numberLabel: "8-character Passport Number",
    placeholder: "e.g. K1234567",
    length: 8,
    maxInput: 8,
    regex: "^[A-Z][0-9]{7}$",
    hint: "Passport number must be 1 letter followed by 7 digits (e.g. K1234567).",
    strip: SPACES,
  },
  voter_id: {
    label: "Voter ID (EPIC)",
    numberLabel: "10-character EPIC Number",
    placeholder: "e.g. ABC1234567",
    length: 10,
    maxInput: 10,
    regex: "^[A-Z]{3}[0-9]{7}$",
    hint: "Voter ID number must be 3 letters followed by 7 digits (e.g. ABC1234567).",
    strip: SPACES,
  },
  driving_licence: {
    label: "Driving Licence",
    numberLabel: "15-character Driving Licence Number",
    placeholder: "e.g. KA01 20190012345",
    length: 15,
    maxInput: 18,
    regex: "^[A-Z]{2}[0-9]{2}[0-9A-Z]{11}$",
    hint: "Driving licence number must be 15 characters: state code (2 letters), RTO code (2 digits), then 11 characters (e.g. KA0120190012345).",
    strip: SPACES_AND_HYPHENS,
  },
  cancelled_cheque: {
    label: "Cancelled Cheque / Bank Passbook Copy",
    numberLabel: "Bank Account Number (9 to 18 digits)",
    placeholder: "e.g. 50100491823901",
    length: null,
    maxInput: 18,
    regex: "^[0-9]{9,18}$",
    hint: "Bank account number must be 9 to 18 digits only.",
    strip: SPACES_AND_HYPHENS,
  },
  property_deed: {
    label: "Property Title Deed / Sale Deed / Khata Extract",
    numberLabel: "Survey / Khata / Property Registration Number",
    placeholder: "e.g. SY-481/2 or KHATA-9102",
    length: null,
    maxInput: 30,
    regex: "^[A-Z0-9/-]{3,30}$",
    hint: "Use 3 to 30 letters, digits, '/' or '-' (e.g. SY-481/2).",
    strip: SPACES,
  },
  electricity_bill: {
    label: "Utility Bill (Electricity / Water / Property Tax)",
    numberLabel: "Consumer / RR / Account Number",
    placeholder: "e.g. 1234567890",
    length: null,
    maxInput: 20,
    regex: "^[A-Z0-9/-]{5,20}$",
    hint: "Use 5 to 20 letters, digits, '/' or '-' as printed on the bill.",
    strip: SPACES,
  },
  rental_agreement: {
    label: "Lease / Rental Agreement & Landlord NOC",
    numberLabel: "Registered Agreement / Stamp Paper Number",
    placeholder: "e.g. REG-2026-1234",
    length: null,
    maxInput: 30,
    regex: "^[A-Z0-9/-]{3,30}$",
    hint: "Use 3 to 30 letters, digits, '/' or '-' as printed on the agreement.",
    strip: SPACES,
  },
};

/** Old labels saved before document types were split, mapped to their type id. */
const LEGACY_LABELS: Record<string, string> = {
  "government photo id (aadhaar / passport / voter id)": "aadhaar",
  "income tax pan card": "pan",
};

export function kycDocTypeId(idOrLabel: unknown): string | null {
  const v = String(idOrLabel ?? "").trim();
  if (!v) return null;
  if (KYC_DOC_FORMATS[v]) return v;
  const lower = v.toLowerCase();
  if (LEGACY_LABELS[lower]) return LEGACY_LABELS[lower];
  for (const [id, f] of Object.entries(KYC_DOC_FORMATS)) {
    if (f.label.toLowerCase() === lower) return id;
  }
  return null;
}

export type DocNumberResult = { ok: true; value: string } | { ok: false; error: string };

/** Checks a document number for its type. Unknown types get a generic letters/digits check. */
export function validateKycDocNumber(typeIdOrLabel: unknown, raw: unknown): DocNumberResult {
  const id = kycDocTypeId(typeIdOrLabel);
  const input = String(raw ?? "").toUpperCase();
  if (!id) {
    const value = input.replace(SPACES, "");
    return /^[A-Z0-9/-]{3,30}$/.test(value)
      ? { ok: true, value }
      : { ok: false, error: "Document number must be 3 to 30 letters, digits, '/' or '-'." };
  }
  const f = KYC_DOC_FORMATS[id];
  const value = input.replace(f.strip, "");
  if (!value) return { ok: false, error: `Please enter the ${f.numberLabel}.` };
  if (!new RegExp(f.regex).test(value)) return { ok: false, error: f.hint };
  if (f.checksum && !f.checksum(value)) {
    return { ok: false, error: `This ${f.label} number is not valid. Please check the digits and try again.` };
  }
  return { ok: true, value };
}

/**
 * Admin-saved rules keep their on/off and mandatory choices, but the label and number
 * format of every known document type always come from this file, and document types
 * added later appear even if the admin saved the list before they existed.
 */
export function withBuiltInKycFormats(rules: KycDocRule[] | null | undefined, defaults: KycDocRule[]): KycDocRule[] {
  const source = Array.isArray(rules) && rules.length > 0 ? rules : defaults;
  const seen = new Set<string>();
  const out: KycDocRule[] = [];
  const apply = (rule: KycDocRule): KycDocRule => {
    const id = kycDocTypeId(rule.id) || kycDocTypeId(rule.label) || rule.id;
    const f = KYC_DOC_FORMATS[id];
    if (!f) return rule;
    return {
      ...rule,
      id,
      label: f.label,
      requiresDocNumber: true,
      docNumberLabel: f.numberLabel,
      docNumberPlaceholder: f.placeholder,
      docNumberLength: f.length,
      docNumberRegex: f.regex,
    };
  };
  for (const rule of source) {
    const r = apply(rule);
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  for (const rule of defaults) {
    if (!seen.has(rule.id)) {
      seen.add(rule.id);
      out.push(apply(rule));
    }
  }
  return out;
}
