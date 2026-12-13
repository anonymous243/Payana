import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { getUserConsents, recordConsent } from "@/lib/dpdp/service";
import { createErrorResponse } from "@/lib/errors";

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const consents = await getUserConsents(String(user.id));
    return NextResponse.json({ success: true, consents });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to retrieve consents.", err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const body = await req.json();
    const { purpose, granted } = body;
    if (!purpose) {
      return NextResponse.json({ error: "Purpose is required." }, { status: 400 });
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0] || "127.0.0.1";
    const userAgent = req.headers.get("user-agent") || "Unknown";

    await recordConsent(String(user.id), purpose, Boolean(granted), ip, userAgent);

    return NextResponse.json({ success: true, message: "Consent updated." });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update consent.", err);
  }
}
