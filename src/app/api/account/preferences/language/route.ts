import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { isSupportedLocale, LOCALE_COOKIE_NAME } from "@/lib/i18n";
import { createErrorResponse } from "@/lib/errors";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { locale } = body;

    if (!locale || !isSupportedLocale(locale)) {
      return createErrorResponse(400, "Invalid or unsupported locale requested");
    }

    // Check if session user is authenticated
    const user = await getAuthenticatedUser(req);
    if (user && user.id) {
      try {
        await sql`
          UPDATE users 
          SET preferred_language = ${locale},
              updated_at = NOW()
          WHERE id = ${user.id};
        `;
      } catch (dbErr) {
        console.warn("Could not persist language to user record in DB:", dbErr);
      }
    }

    const response = NextResponse.json({ success: true, locale });

    // Set cookie on response for SSR & Next.js middleware (1 year lifetime)
    const oneYear = 60 * 60 * 24 * 365;
    response.cookies.set({
      name: LOCALE_COOKIE_NAME,
      value: locale,
      path: "/",
      maxAge: oneYear,
      sameSite: "lax",
    });

    return response;
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update language preference", err);
  }
}
