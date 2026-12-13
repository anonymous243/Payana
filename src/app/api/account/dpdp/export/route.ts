import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { exportUserData } from "@/lib/dpdp/service";
import { createErrorResponse } from "@/lib/errors";

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return NextResponse.json(
        { error: "Authentication required to export account data." },
        { status: 401 }
      );
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0] || "127.0.0.1";
    const archive = await exportUserData(String(user.id), ip);

    const jsonString = JSON.stringify(archive, null, 2);

    return new NextResponse(jsonString, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="payana_data_archive_${String(user.id).slice(0, 8)}.json"`,
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
      },
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to generate personal data export archive.", err);
  }
}
