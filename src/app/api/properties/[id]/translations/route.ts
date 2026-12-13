import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { isSupportedLocale } from "@/lib/i18n";
import { createErrorResponse } from "@/lib/errors";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: propertyId } = await params;
    const user = await getAuthenticatedUser(req);

    if (!user) {
      return createErrorResponse(401, "Authentication required");
    }

    // Verify ownership: user must be the host of this property or admin
    const propRes = await sql`
      SELECT id, host_id FROM properties WHERE id = ${propertyId} LIMIT 1;
    `;

    if (propRes.rows.length === 0) {
      return createErrorResponse(404, "Property not found");
    }

    const prop = propRes.rows[0];
    const isOwner = prop.host_id === user.id;
    const isAdmin = user.role === "super_admin";

    if (!isOwner && !isAdmin) {
      return createErrorResponse(403, "You do not have permission to edit this property");
    }

    const body = await req.json();
    const { locale, title, description, host_story, local_secret } = body;

    if (!locale || !isSupportedLocale(locale)) {
      return createErrorResponse(400, "Valid supported locale (kn, hi, etc.) is required");
    }

    // Atomic update to translations JSONB column
    const translationPayload = {
      title: title ? String(title).trim() : undefined,
      description: description ? String(description).trim() : undefined,
      host_story: host_story ? String(host_story).trim() : undefined,
      local_secret: local_secret ? String(local_secret).trim() : undefined,
    };

    const updateRes = await sql`
      UPDATE properties
      SET translations = jsonb_set(
            COALESCE(translations, '{}'::jsonb),
            ARRAY[${locale}],
            ${JSON.stringify(translationPayload)}::jsonb,
            true
          ),
          updated_at = NOW()
      WHERE id = ${propertyId}
      RETURNING id, title, translations;
    `;

    return NextResponse.json({
      success: true,
      propertyId,
      translations: updateRes.rows[0]?.translations,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to save property translation", err);
  }
}
