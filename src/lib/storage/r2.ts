import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || "";
export const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || "";
export const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || "";

// Public bucket (Public Listing Photos only)
export const R2_PUBLIC_BUCKET_NAME = process.env.R2_BUCKET_NAME || "payana-media";
export const R2_PUBLIC_URL = process.env.R2_PUBLIC_URL || "https://media.payana.in";

// Private bucket (KYC, Deeds, Bank Statements - ZERO public read access)
export const R2_PRIVATE_BUCKET_NAME =
  process.env.R2_PRIVATE_BUCKET_NAME || "payana-private-documents";

export const isR2Configured = Boolean(
  R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY
);

/**
 * In production an upload must really be stored, or fail: no base64 / sandbox fallback
 * (CLAUDE.md §6), and private documents need their own private bucket configured.
 */
function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" && !process.env.VITEST;
}

export class StorageNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageNotConfiguredError";
  }
}

let s3Client: S3Client | null = null;

export function getR2Client(): S3Client {
  if (!s3Client) {
    s3Client = new S3Client({
      region: "auto",
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

export function isPrivateDocumentFolder(folder: string): boolean {
  const normalized = folder.toLowerCase().trim();
  return (
    normalized.includes("kyc") ||
    normalized.includes("deed") ||
    normalized.includes("doc") ||
    normalized.includes("identity") ||
    normalized.includes("bank")
  );
}

/**
 * Uploads a file buffer to Cloudflare R2:
 * - Public listing photos go to R2_PUBLIC_BUCKET_NAME
 * - KYC documents and property deeds go to R2_PRIVATE_BUCKET_NAME (Requirement 4)
 */
export async function uploadToR2({
  buffer,
  filename,
  mimeType,
  isPrivate = false,
}: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  isPrivate?: boolean;
}): Promise<{ url: string; key: string; isPrivate: boolean }> {
  const targetBucket = isPrivate ? R2_PRIVATE_BUCKET_NAME : R2_PUBLIC_BUCKET_NAME;

  if (isProductionRuntime()) {
    if (!isR2Configured) throw new StorageNotConfiguredError("File storage is not configured.");
    if (isPrivate && !process.env.R2_PRIVATE_BUCKET_NAME) {
      throw new StorageNotConfiguredError("Private document storage (R2_PRIVATE_BUCKET_NAME) is not configured.");
    }
  }

  if (isR2Configured) {
    try {
      const client = getR2Client();
      const command = new PutObjectCommand({
        Bucket: targetBucket,
        Key: filename,
        Body: buffer,
        ContentType: mimeType,
      });

      await client.send(command);

      if (isPrivate) {
        // Private documents have NO direct public URL. Access is gated via /api/admin/documents/[key]
        return {
          url: `/api/admin/documents/${filename}`,
          key: filename,
          isPrivate: true,
        };
      }

      return {
        url: `${R2_PUBLIC_URL.replace(/\/$/, "")}/${filename}`,
        key: filename,
        isPrivate: false,
      };
    } catch (err: any) {
      if (isProductionRuntime()) throw err;
      console.warn("R2 upload error, falling back to local sandbox:", err.message);
    }
  }

  // Local/Dev Fallback
  const base64 = buffer.toString("base64");
  return {
    url: isPrivate ? `/api/admin/documents/${filename}` : `data:${mimeType};base64,${base64}`,
    key: filename,
    isPrivate,
  };
}

/**
 * Generates an authorized, short-lived presigned GET download URL (5-minute expiry)
 * for private KYC documents and property deeds (Requirement 4).
 */
export async function getPresignedR2DownloadUrl({
  filename,
  expiresIn = 300, // 5 minutes (300 seconds)
}: {
  filename: string;
  expiresIn?: number;
}): Promise<string> {
  if (isR2Configured) {
    const client = getR2Client();
    const command = new GetObjectCommand({
      Bucket: R2_PRIVATE_BUCKET_NAME,
      Key: filename,
    });

    return await getSignedUrl(client, command, { expiresIn });
  }

  // Fallback dev sandbox
  return `/uploads/documents/${filename}`;
}

/**
 * Generates a presigned upload URL for direct browser-to-R2 upload
 */
export async function getPresignedR2UploadUrl({
  filename,
  mimeType,
  folder = "stays",
  expiresIn = 300,
}: {
  filename: string;
  mimeType: string;
  folder?: string;
  expiresIn?: number;
}): Promise<{ uploadUrl: string; publicUrl: string; isPrivate: boolean }> {
  const isPrivate = isPrivateDocumentFolder(folder);
  const targetBucket = isPrivate ? R2_PRIVATE_BUCKET_NAME : R2_PUBLIC_BUCKET_NAME;

  if (isProductionRuntime()) {
    if (!isR2Configured) throw new StorageNotConfiguredError("File storage is not configured.");
    if (isPrivate && !process.env.R2_PRIVATE_BUCKET_NAME) {
      throw new StorageNotConfiguredError("Private document storage (R2_PRIVATE_BUCKET_NAME) is not configured.");
    }
  }

  if (isR2Configured) {
    const client = getR2Client();
    const command = new PutObjectCommand({
      Bucket: targetBucket,
      Key: filename,
      ContentType: mimeType,
    });

    const uploadUrl = await getSignedUrl(client, command, { expiresIn });
    const publicUrl = isPrivate
      ? `/api/admin/documents/${filename}`
      : `${R2_PUBLIC_URL.replace(/\/$/, "")}/${filename}`;

    return { uploadUrl, publicUrl, isPrivate };
  }

  return {
    uploadUrl: "/api/upload",
    publicUrl: `/uploads/${filename}`,
    isPrivate,
  };
}
