import { beforeEach, describe, expect, it, vi } from "vitest";

const { uploadToR2, getPresignedR2UploadUrl } = vi.hoisted(() => ({
  uploadToR2: vi.fn(async ({ filename, isPrivate }: any) => ({ url: `/x/${filename}`, key: filename, isPrivate })),
  getPresignedR2UploadUrl: vi.fn(async () => ({ uploadUrl: "u", publicUrl: "p", isPrivate: false })),
}));

vi.mock("@/lib/apiAuth", () => ({ requirePermission: async () => ({ user: { id: "1", role: "host" } }) }));
vi.mock("@/lib/storage/r2", async (orig) => ({ ...(await orig<any>()), uploadToR2, getPresignedR2UploadUrl }));

import { POST } from "@/app/api/upload/route";
import { hasImageSignature } from "@/lib/storage/uploadRules";

const PDF = Buffer.from("%PDF-1.7 test document");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);

function upload(folder: string | null, bytes: Buffer, type: string) {
  const form = new FormData();
  if (folder) form.append("folder", folder);
  form.append("files", new File([new Uint8Array(bytes)], "file", { type }));
  return POST(new Request("http://localhost/api/upload", { method: "POST", body: form }));
}

function presign(folder: string, mimeType: string) {
  return POST(
    new Request("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ filename: "file", folder, mimeType }),
    })
  );
}

describe("public uploads accept images only", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["stays", "avatars", null, "unknown-folder"])("rejects a PDF for folder %s", async (folder) => {
    expect((await upload(folder, PDF, "application/pdf")).status).toBe(400);
    expect(uploadToR2).not.toHaveBeenCalled();
  });

  it.each(["image/jpeg", ""])("rejects PDF bytes sent with MIME type '%s'", async (type) => {
    expect((await upload("stays", PDF, type)).status).toBe(400);
    expect(uploadToR2).not.toHaveBeenCalled();
  });

  it("accepts a real image for stays", async () => {
    expect((await upload("stays", JPEG, "image/jpeg")).status).toBe(200);
    expect(uploadToR2).toHaveBeenCalledWith(expect.objectContaining({ isPrivate: false }));
  });

  it.each(["kyc", "deeds"])("still accepts a PDF for private folder %s", async (folder) => {
    expect((await upload(folder, PDF, "application/pdf")).status).toBe(200);
    expect(uploadToR2).toHaveBeenCalledWith(expect.objectContaining({ isPrivate: true }));
  });

  it("applies the same rule to presigned uploads", async () => {
    expect((await presign("stays", "application/pdf")).status).toBe(400);
    expect(getPresignedR2UploadUrl).not.toHaveBeenCalled();
    expect((await presign("stays", "image/webp")).status).toBe(200);
    expect((await presign("kyc", "application/pdf")).status).toBe(200);
  });

  it("recognises PNG, WebP and AVIF bytes", () => {
    expect(hasImageSignature(Buffer.from("89504e470d0a1a0a0000000d", "hex"))).toBe(true);
    expect(hasImageSignature(Buffer.from("RIFF0000WEBPVP8 ", "latin1"))).toBe(true);
    expect(hasImageSignature(Buffer.from("\0\0\0\x20ftypavif\0\0\0\0", "latin1"))).toBe(true);
    expect(hasImageSignature(Buffer.from("\0\0\0\x20ftypmif1\0\0\0\0mif1avif", "latin1"))).toBe(true);
    expect(hasImageSignature(Buffer.from("\0\0\0\x20ftypisom\0\0\0\0", "latin1"))).toBe(false);
  });
});
