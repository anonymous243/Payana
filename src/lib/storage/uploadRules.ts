import { isPrivateDocumentFolder } from "@/lib/storage/r2";

/** Images are the only files allowed in the public bucket (listing photos, avatars). */
const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/avif"]);

/** PDFs are accepted only for private document folders (kyc, deeds). */
export function isMimeAllowedForFolder(mimeType: string, folder: string): boolean {
  const mime = mimeType.toLowerCase();
  if (IMAGE_MIME_TYPES.has(mime)) return true;
  return mime === "application/pdf" && isPrivateDocumentFolder(folder);
}

export function allowedTypesLabel(folder: string): string {
  return isPrivateDocumentFolder(folder) ? "JPG, PNG, WebP, AVIF or PDF" : "JPG, PNG, WebP or AVIF";
}

/**
 * True when the bytes are a JPEG, PNG, WebP or AVIF. The browser-sent MIME type is only a
 * claim, so a PDF renamed to .jpg must not reach the public bucket.
 */
export function hasImageSignature(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true; // JPEG
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  const ascii = (from: number, to: number) => buffer.toString("latin1", from, to);
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return true;
  // AVIF: the brand may be the major one or only listed as compatible (major "mif1").
  return ascii(4, 8) === "ftyp" && /avi[fs]/.test(ascii(8, Math.min(buffer.length, 64)));
}
