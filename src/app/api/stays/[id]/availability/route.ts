import { NextResponse } from "next/server";
import { checkAvailability } from "@/lib/inventory/availability";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const clientIp = extractClientIp(req);

    // Rate-limit per IP in Postgres rate_limits table
    const rateCheck = await checkRateLimit({
      key: `rate_avail_${clientIp}`,
      limit: 60,
      windowSeconds: 60,
    });

    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many availability requests. Please wait a minute." },
        { status: 429 }
      );
    }
    const { id } = await params;
    const { searchParams } = new URL(req.url);

    const checkIn = searchParams.get("checkIn");
    const checkOut = searchParams.get("checkOut");
    const roomTypeId = searchParams.get("roomTypeId") || undefined;
    const unitsRequested = parseInt(searchParams.get("units") || "1", 10);

    if (!checkIn || !checkOut) {
      return NextResponse.json(
        { error: "Query parameters 'checkIn' and 'checkOut' (YYYY-MM-DD) are required." },
        { status: 400 }
      );
    }

    const result = await checkAvailability({
      propertyId: id,
      roomTypeId,
      checkIn,
      checkOut,
      unitsRequested,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    if (err?.message?.includes("Invalid date range")) {
      return createErrorResponse(400, "Invalid date range provided for availability check.", err);
    }
    if (err?.message?.includes("not found")) {
      return createErrorResponse(404, "Requested stay or room type not found.", err);
    }
    return createErrorResponse(500, "Failed to evaluate inventory availability.", err);
  }
}

