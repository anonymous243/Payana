import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/errors";
import { PayoutError } from "./payouts";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

/** Maps a PayoutError to its HTTP response; anything else becomes a generic 500. */
export function payoutErrorResponse(err: unknown, fallbackMessage: string): NextResponse {
  if (err instanceof PayoutError) {
    return NextResponse.json(
      { error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) },
      { status: err.httpStatus, headers: NO_STORE_HEADERS }
    );
  }
  return createErrorResponse(500, fallbackMessage, err);
}

export async function readJsonBody(req: Request): Promise<Record<string, any>> {
  const body = await req.json().catch(() => null);
  return body && typeof body === "object" ? body : {};
}
