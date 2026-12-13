import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/settings/store";
import { sanitizePausedMessage, DEFAULT_PAUSED_MESSAGE } from "@/lib/settings/maintenance";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 500;

function view(settings: Awaited<ReturnType<typeof getPlatformSettings>>) {
  const paused = settings.bookings_paused === true;
  return {
    paused,
    message: settings.bookings_paused_message || null,
    defaultMessage: DEFAULT_PAUSED_MESSAGE,
    pausedAt: paused ? settings.bookings_paused_at || null : null,
    pausedBy: paused ? settings.bookings_paused_by || null : null,
  };
}

/** GET /api/admin/maintenance — current pause state (settings:read). */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "settings:read");
    if (auth.errorResponse) return auth.errorResponse;
    const settings = await getPlatformSettings();
    return NextResponse.json(view(settings), { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load maintenance state.", err);
  }
}

/**
 * POST /api/admin/maintenance — pause or resume new bookings.
 * Body: { paused: boolean, reason: string, message?: string }
 * Requires settings:manage + fresh step-up (TOTP within 5 min). Audited with before/after.
 */
export async function POST(req: Request) {
  try {
    const auth = await requirePermission(req, "settings:manage");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || typeof body.paused !== "boolean") {
      return NextResponse.json({ error: "Field 'paused' (true or false) is required." }, { status: 400 });
    }

    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_REASON_LENGTH) {
      return NextResponse.json(
        { error: `Give a reason (${MIN_REASON_LENGTH}–${MAX_REASON_LENGTH} characters).` },
        { status: 400 }
      );
    }

    const actor = String(user?.email || user?.id || "unknown");
    const before = await getPlatformSettings();

    const message = body.paused ? sanitizePausedMessage(body.message) : before.bookings_paused_message || null;

    const updated = await updatePlatformSettings(
      {
        bookings_paused: body.paused,
        bookings_paused_message: message,
        bookings_paused_at: body.paused ? new Date().toISOString() : null,
        bookings_paused_by: body.paused ? actor : null,
      },
      actor
    );

    await logAuditEvent({
      category: "settings",
      eventType: body.paused ? "BOOKINGS_PAUSED" : "BOOKINGS_RESUMED",
      actor,
      referenceId: "platform_settings/bookings_paused",
      description: body.paused
        ? "Admin paused new bookings (maintenance mode on)."
        : "Admin resumed new bookings (maintenance mode off).",
      req,
      metadata: {
        reason,
        before: {
          bookings_paused: before.bookings_paused === true,
          bookings_paused_message: before.bookings_paused_message || null,
        },
        after: {
          bookings_paused: updated.bookings_paused === true,
          bookings_paused_message: updated.bookings_paused_message || null,
        },
      },
    });

    return NextResponse.json({ success: true, ...view(updated) });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update maintenance state.", err);
  }
}
