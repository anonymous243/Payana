import { NextResponse } from "next/server";
import { uploadToR2, getPresignedR2UploadUrl, isR2Configured, isPrivateDocumentFolder, StorageNotConfiguredError } from "@/lib/storage/r2";
import { allowedTypesLabel, hasImageSignature, isMimeAllowedForFolder } from "@/lib/storage/uploadRules";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";

import crypto from "crypto";

const ALLOWED_FOLDERS = new Set(["stays", "kyc", "deeds", "avatars"]);

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15MB

function sanitizeFileName(name: string): string {
  // Capped so the object key always matches the KYC key pattern (name part ≤ 180 chars).
  const clean = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (clean.length <= 100) return clean;
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : "";
  return clean.slice(0, 100 - ext.length) + ext;
}

export async function POST(req: Request) {
  try {
    // 1. Mandatory Session Authentication (Host or Admin only)
    const auth = await requirePermission(req, "media:upload_own");
    if (auth.errorResponse) return auth.errorResponse;

    const contentType = req.headers.get("content-type") || "";

    // 2. Presigned URL Request (JSON Mode)
    if (contentType.includes("application/json")) {
      const body = await req.json();
      const { filename, mimeType = "image/webp", folder = "stays" } = body;

      if (!filename) {
        return NextResponse.json({ error: "filename is required." }, { status: 400 });
      }

      const safeFolder = ALLOWED_FOLDERS.has(folder) ? folder : "stays";

      // Validate MIME type
      if (!isMimeAllowedForFolder(String(mimeType), safeFolder)) {
        return NextResponse.json(
          { error: `Unsupported file type: '${mimeType}'. Please upload ${allowedTypesLabel(safeFolder)}.` },
          { status: 400 }
        );
      }

      const datePrefix = new Date().toISOString().slice(0, 7); // YYYY-MM
      // Server-side generated random UUID object key (Requirement G)
      const uniqueName = `${safeFolder}/${datePrefix}/pyn_${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${sanitizeFileName(filename)}`;

      const { uploadUrl, publicUrl, isPrivate: privateFlag } = await getPresignedR2UploadUrl({
        filename: uniqueName,
        mimeType,
        folder: safeFolder,
      });

      return NextResponse.json({
        success: true,
        uploadUrl,
        publicUrl,
        key: uniqueName,
        isPrivate: privateFlag,
        isR2Configured,
      });
    }

    // 3. Direct Multipart FormData Upload
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json(
        { error: "Content-Type must be multipart/form-data or application/json." },
        { status: 400 }
      );
    }

    const formData = await req.formData();
    const uploadedFiles: File[] = [];
    const requestedFolder = (formData.get("folder") as string) || "stays";
    const folder = ALLOWED_FOLDERS.has(requestedFolder) ? requestedFolder : "stays";
    const isPrivate = isPrivateDocumentFolder(folder);

    // Extract all file entries
    for (const value of formData.values()) {
      if (value instanceof File) {
        uploadedFiles.push(value);
      }
    }

    if (uploadedFiles.length === 0) {
      return NextResponse.json(
        { error: "No files found in upload payload." },
        { status: 400 }
      );
    }

    const results = [];
    const datePrefix = new Date().toISOString().slice(0, 7); // YYYY-MM

    for (const file of uploadedFiles) {
      if (file.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json(
          { error: `File '${file.name}' exceeds the maximum allowed size of 15MB.` },
          { status: 400 }
        );
      }

      const mimeType = file.type || "image/jpeg";
      if (!isMimeAllowedForFolder(mimeType, folder)) {
        return NextResponse.json(
          { error: `File type '${mimeType}' is not supported. Please upload ${allowedTypesLabel(folder)}.` },
          { status: 400 }
        );
      }

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      // Public bucket: check the bytes too, the MIME type is only what the browser claims.
      if (!isPrivate && !hasImageSignature(buffer)) {
        return NextResponse.json(
          { error: `File '${file.name}' is not a valid image. Please upload ${allowedTypesLabel(folder)}.` },
          { status: 400 }
        );
      }

      const uniqueFilename = `${folder}/${datePrefix}/pyn_${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${sanitizeFileName(file.name)}`;

      const uploadResult = await uploadToR2({
        buffer,
        filename: uniqueFilename,
        mimeType,
        isPrivate,
      });

      results.push({
        name: file.name,
        filename: uniqueFilename,
        url: uploadResult.url,
        key: uploadResult.key,
        isPrivate: uploadResult.isPrivate,
        size: file.size,
        mimeType,
      });
    }

    return NextResponse.json({
      success: true,
      files: results,
      count: results.length,
      isPrivate,
      storage: isR2Configured ? "Cloudflare R2" : "Local/Base64 Sandbox",
    });
  } catch (err: any) {
    if (err instanceof StorageNotConfiguredError) {
      return createErrorResponse(503, "Document upload is temporarily unavailable. Please try again later or contact support@payana.in.", err);
    }
    return createErrorResponse(500, "Failed to process file upload.", err);
  }
}
