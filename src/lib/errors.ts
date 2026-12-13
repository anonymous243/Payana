import { NextResponse } from "next/server";
import crypto from "crypto";
import { captureExceptionToSentry } from "@/lib/sentry";

/**
 * Universal Error Sanitization Helper
 * Requirement 5: Removes err.message and stack details from client responses.
 * Returns a clean generic message plus a unique request_id, while logging full details server-side.
 */
export function createErrorResponse(
  status: number = 500,
  userMessage: string = "Internal server error. Please try again later.",
  err?: unknown
): NextResponse {
  const requestId = crypto.randomUUID();
  if (err) {
    console.error(`[SERVER ERROR - ${requestId}]`, err);
    if (status >= 500) {
      captureExceptionToSentry(err, { request_id: requestId, status }).catch(() => {});
    }
  }
  return NextResponse.json(
    {
      error: userMessage,
      request_id: requestId,
    },
    { status }
  );
}

