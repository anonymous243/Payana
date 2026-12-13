import { NextResponse } from "next/server";
import { safeNextPath } from "@/lib/searchParams";
import {
  GOOGLE_STATE_COOKIE,
  GOOGLE_STATE_TTL_SECONDS,
  appOrigin,
  googleRedirectUri,
  isGoogleSignInConfigured,
  newGoogleAuthRequest,
} from "@/lib/googleOAuth";

export const dynamic = "force-dynamic";

/** Starts "Continue with Google": sends the browser to Google with state + PKCE. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = safeNextPath(url.searchParams.get("next"));

  if (!isGoogleSignInConfigured()) {
    return NextResponse.redirect(`${appOrigin(req)}/login?error=google_unavailable&next=${encodeURIComponent(next)}`);
  }

  const { state, verifier, challenge } = newGoogleAuthRequest();
  const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  google.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!.trim());
  google.searchParams.set("redirect_uri", googleRedirectUri(req));
  google.searchParams.set("response_type", "code");
  google.searchParams.set("scope", "openid email profile");
  google.searchParams.set("state", state);
  google.searchParams.set("code_challenge", challenge);
  google.searchParams.set("code_challenge_method", "S256");
  google.searchParams.set("prompt", "select_account");

  const res = NextResponse.redirect(google.toString());
  res.cookies.set({
    name: GOOGLE_STATE_COOKIE,
    value: JSON.stringify({ s: state, v: verifier, n: next }),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // sent on Google's top-level redirect back to us
    maxAge: GOOGLE_STATE_TTL_SECONDS,
    path: "/api/auth/google",
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
