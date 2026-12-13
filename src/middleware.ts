import { NextRequest, NextResponse } from "next/server";
import { isSupportedLocale, LOCALE_COOKIE_NAME } from "@/lib/i18n";

export function middleware(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  // Skip static files, Next.js internals, API routes
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.startsWith("/static") ||
    pathname.includes(".")
  ) {
    return NextResponse.next();
  }

  // 1. Check if first segment is a locale prefix (e.g. /kn/stays, /hi)
  const segments = pathname.split("/").filter(Boolean);
  const firstSegment = segments[0];

  if (firstSegment && isSupportedLocale(firstSegment)) {
    // URL has explicit locale prefix (/kn/...)
    // Rewrite internally to the base path so existing page routes handle it seamlessly
    const pathWithoutLocale = "/" + segments.slice(1).join("/");
    const url = request.nextUrl.clone();
    url.pathname = pathWithoutLocale === "/" ? "/" : pathWithoutLocale;

    const response = NextResponse.rewrite(url);
    response.cookies.set({
      name: LOCALE_COOKIE_NAME,
      value: firstSegment,
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
    return response;
  }

  // 2. Check query parameter ?lang=kn
  const queryLang = searchParams.get("lang") || searchParams.get("locale");
  if (queryLang && isSupportedLocale(queryLang)) {
    const response = NextResponse.next();
    response.cookies.set({
      name: LOCALE_COOKIE_NAME,
      value: queryLang,
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt
     */
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|manifest.webmanifest|sw.js).*)",
  ],
};

