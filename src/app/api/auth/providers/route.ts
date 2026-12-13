import { NextResponse } from "next/server";
import { isGoogleSignInConfigured } from "@/lib/googleOAuth";
import { isPhoneLoginAvailable } from "@/lib/phoneLogin";

export const dynamic = "force-dynamic";

/** Which sign-in options the page should show. Says only on/off, never any key. */
export async function GET() {
  return NextResponse.json(
    { google: isGoogleSignInConfigured(), phone: await isPhoneLoginAvailable() },
    { headers: { "Cache-Control": "no-store" } }
  );
}