import crypto from "crypto";
import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { getAuthenticatedUser } from "@/lib/auth";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { sql } from "@/lib/db";
import { createErrorResponse } from "@/lib/errors";
import { uploadToR2, StorageNotConfiguredError } from "@/lib/storage/r2";
import { hasImageSignature } from "@/lib/storage/uploadRules";
import { hasUsersAvatarColumn, validateProfileUpdate } from "@/lib/account/profile";

const ALLOWED_AVATAR_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
]);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5MB

function sanitizeFileName(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (clean.length <= 80) return clean;
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : "";
  return clean.slice(0, 80 - ext.length) + ext;
}

function revalidateHostListingsCache() {
  try {
    (revalidateTag as any)("properties");
  } catch {}
}

/**
 * PATCH /api/account/profile
 * Updates full_name, phone (without OTP since email is already verified), or removes avatar.
 */
export async function PATCH(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    }

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const hasAvatarCol = await hasUsersAvatarColumn();

    const body = await req.json();

    if (body?.removeAvatar === true && body.full_name === undefined && body.phone === undefined) {
      if (!hasAvatarCol) {
        return NextResponse.json({ success: true, user: { avatar_url: null } });
      }
      const updated = await sql`
        UPDATE users
        SET avatar_url = NULL, updated_at = NOW()
        WHERE id::text = ${String(user.id)}
        RETURNING full_name, email, phone, avatar_url;
      `;
      if (updated.length === 0) {
        return NextResponse.json({ error: "Account not found." }, { status: 404 });
      }
      revalidateHostListingsCache();
      return NextResponse.json({ success: true, user: updated[0] });
    }

    const validation = validateProfileUpdate({
      full_name: body?.full_name,
      phone: body?.phone,
    });
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const { fullName, phone } = validation.data;

    try {
      const updated = hasAvatarCol
        ? await sql`
            UPDATE users
            SET full_name = ${fullName},
                phone = ${phone},
                avatar_url = CASE WHEN ${Boolean(body?.removeAvatar)} THEN NULL ELSE avatar_url END,
                updated_at = NOW()
            WHERE id::text = ${String(user.id)}
            RETURNING full_name, email, phone, avatar_url;
          `
        : await sql`
            UPDATE users
            SET full_name = ${fullName},
                phone = ${phone},
                updated_at = NOW()
            WHERE id::text = ${String(user.id)}
            RETURNING full_name, email, phone;
          `;
      if (updated.length === 0) {
        return NextResponse.json({ error: "Account not found." }, { status: 404 });
      }
      revalidateHostListingsCache();
      return NextResponse.json({ success: true, user: { avatar_url: null, ...updated[0] } });
    } catch (dbErr: any) {
      if (dbErr?.code === "23505" || String(dbErr?.message || "").includes("users_phone_key")) {
        return NextResponse.json(
          { error: "This mobile number is already linked to another account." },
          { status: 409 }
        );
      }
      throw dbErr;
    }
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update profile.", err);
  }
}

/**
 * POST /api/account/profile
 * Uploads a new display picture (avatar) to R2 `avatars/` and saves `users.avatar_url`.
 */
export async function POST(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    }

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
    }

    const formData = await req.formData();
    const file = formData.get("avatar");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please select an image file." }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: "Profile photo must be under 5MB." },
        { status: 400 }
      );
    }

    const mimeType = (file.type || "").toLowerCase();
    if (!ALLOWED_AVATAR_MIMES.has(mimeType)) {
      return NextResponse.json(
        { error: "Unsupported image type. Please upload JPG, PNG, WebP, or AVIF." },
        { status: 400 }
      );
    }

    if (!(await hasUsersAvatarColumn())) {
      return NextResponse.json(
        { error: "Profile photo upload is temporarily unavailable until database migration 20261212_036 runs." },
        { status: 503 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!hasImageSignature(buffer)) {
      return NextResponse.json(
        { error: "This file is not a valid image. Please upload JPG, PNG, WebP, or AVIF." },
        { status: 400 }
      );
    }
    const datePrefix = new Date().toISOString().slice(0, 7);
    const uniqueFilename = `avatars/${datePrefix}/pyn_${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${sanitizeFileName(file.name || "avatar.jpg")}`;

    const uploaded = await uploadToR2({
      buffer,
      filename: uniqueFilename,
      mimeType,
      isPrivate: false,
    });

    const updated = await sql`
      UPDATE users
      SET avatar_url = ${uploaded.url}, updated_at = NOW()
      WHERE id::text = ${String(user.id)}
      RETURNING full_name, email, phone, avatar_url;
    `;
    if (updated.length === 0) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }

    revalidateHostListingsCache();
    return NextResponse.json({
      success: true,
      avatar_url: updated[0].avatar_url,
      user: updated[0],
    });
  } catch (err: any) {
    if (err instanceof StorageNotConfiguredError) {
      return createErrorResponse(
        503,
        "Photo upload is temporarily unavailable. Please try again later.",
        err
      );
    }
    return createErrorResponse(500, "Failed to upload profile photo.", err);
  }
}
