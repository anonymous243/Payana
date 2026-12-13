import { kycDocTypeId, validateKycDocNumber } from "@/lib/kyc/docNumbers";

/**
 * Server-side cleaning of host KYC document records (CLAUDE.md §6 Data, §16):
 * - only object keys the upload route generated, under the private kyc/ or deeds/ prefixes;
 * - ID numbers are never stored: only "••••" + the last 4 characters;
 * - bounded, plain-text metadata. Anything else the browser sends is dropped.
 */

/** Matches keys from /api/upload: `${folder}/${YYYY-MM}/pyn_${Date.now()}_${rand}_${sanitizedName}`. */
export const KYC_KEY_PATTERN = /^(kyc|deeds)\/\d{4}-\d{2}\/pyn_\d{10,16}_[a-z0-9]{0,8}_[A-Za-z0-9._-]{1,180}$/;
const DOCUMENT_ROUTE_PREFIX = "/api/admin/documents/";
export const MAX_KYC_DOCUMENTS = 20;

export interface KycDocument {
  key: string;
  url: string;
  name: string;
  type: string;
  /** Document type id (aadhaar, pan, passport, ...) when known. */
  docTypeId: string | null;
  category: string | null;
  docNumberMasked: string | null;
  uploadedAt: string;
  size: number | null;
}

function text(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f<>]/g, "")
    .trim()
    .slice(0, max);
}

/** "••••" + last 4 letters/digits of an ID number, or null. Never returns more than 4 real characters. */
export function maskDocumentNumber(value: unknown): string | null {
  const alnum = String(value ?? "").replace(/[^A-Za-z0-9]/g, "");
  if (!alnum) return null;
  return `••••${alnum.slice(-4)}`;
}

function keyFrom(item: any): string {
  if (typeof item === "string") item = { key: item };
  const raw = typeof item?.key === "string" && item.key ? item.key : typeof item?.url === "string" ? item.url : "";
  const key = raw.startsWith(DOCUMENT_ROUTE_PREFIX) ? raw.slice(DOCUMENT_ROUTE_PREFIX.length) : raw;
  return key.trim();
}

export type SanitizeResult = { ok: true; documents: KycDocument[] } | { ok: false; error: string };

export interface SanitizeOptions {
  /** Keys already saved on the host profile. Any other key is a new upload and must carry a valid number. */
  existingKeys?: Iterable<string>;
}

export function sanitizeKycDocuments(input: unknown, options: SanitizeOptions = {}): SanitizeResult {
  const existing = options.existingKeys ? new Set(options.existingKeys) : null;
  if (!Array.isArray(input)) return { ok: false, error: "kycDocuments must be a list of uploaded documents." };
  if (input.length > MAX_KYC_DOCUMENTS) {
    return { ok: false, error: `At most ${MAX_KYC_DOCUMENTS} KYC documents can be attached.` };
  }

  const documents: KycDocument[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    const key = keyFrom(item);
    if (!KYC_KEY_PATTERN.test(key) || key.includes("..")) {
      return { ok: false, error: "Each KYC document must be a file uploaded through Payana's secure upload." };
    }
    if (seen.has(key)) continue;
    seen.add(key);

    const docTypeId = kycDocTypeId(item?.docTypeId) || kycDocTypeId(item?.type);
    const hasFullNumber = item?.docNumber !== undefined && item?.docNumber !== null && String(item.docNumber).trim() !== "";
    const isNew = existing ? !existing.has(key) : false;
    let fullNumber: string | null = null;
    if (hasFullNumber || (isNew && docTypeId)) {
      const checked = validateKycDocNumber(docTypeId ?? item?.type, item?.docNumber);
      if (!checked.ok) return { ok: false, error: checked.error };
      fullNumber = checked.value;
    }

    const uploaded = Date.parse(String(item?.uploadedAt || ""));
    const size = Number(item?.size);
    documents.push({
      key,
      url: `${DOCUMENT_ROUTE_PREFIX}${key}`,
      name: text(item?.name, 120) || "document",
      type: text(item?.type, 60) || "KYC document",
      docTypeId,
      category: text(item?.category, 40) || null,
      // A full number (docNumber) is reduced to its last 4 characters; an existing mask is re-masked.
      docNumberMasked: maskDocumentNumber(fullNumber) ?? maskDocumentNumber(item?.docNumberMasked),
      uploadedAt: Number.isFinite(uploaded) ? new Date(uploaded).toISOString() : new Date().toISOString(),
      size: Number.isFinite(size) && size >= 0 ? Math.floor(size) : null,
    });
  }
  return { ok: true, documents };
}
