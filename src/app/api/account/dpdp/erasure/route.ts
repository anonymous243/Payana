import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { requestAccountErasure } from "@/lib/dpdp/service";
import { createErrorResponse } from "@/lib/errors";

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return NextResponse.json(
        { error: "Authentication required to request account erasure." },
        { status: 401 }
      );
    }

    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0] || "127.0.0.1";
    const result = await requestAccountErasure(String(user.id), body.reason, ip);

    // Expire authentication cookie upon account anonymization
    const response = NextResponse.json(result);
    response.cookies.set("session_token", "", {
      path: "/",
      maxAge: 0,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    });

    return response;
  } catch (err: any) {
    return createErrorResponse(400, err instanceof Error && err.message.includes("Cannot erase account with") ? err.message : "Failed to process erasure request.", err);
  }
}
