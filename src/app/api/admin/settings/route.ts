import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/settings/store";
import { sql } from "@/lib/db";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { MAINTENANCE_SETTING_KEYS } from "@/lib/settings/types";
import { isSmsProviderReady } from "@/lib/phoneLogin";

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "settings:read");
    if (auth.errorResponse) return auth.errorResponse;

    const settings = await getPlatformSettings();
    return NextResponse.json({ success: true, settings });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load platform settings.", err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requirePermission(req, "settings:manage");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json();

    // Maintenance mode is changed only via /api/admin/maintenance (step-up + audit).
    // The settings page echoes the whole settings object back, so drop these keys silently.
    if (body && typeof body === "object") {
      for (const key of MAINTENANCE_SETTING_KEYS) delete body[key];
    }

    // Phone login can be turned on only once a real SMS sender is built and configured
    // (src/lib/phoneLogin.ts). Until then every attempt is refused and audited.
    if (body.phone_login_enabled === true && !isSmsProviderReady()) {
      await logAuditEvent({
        category: "settings",
        eventType: "PHONE_LOGIN_ENABLE_REFUSED",
        actor: user?.email || "admin@payana.in",
        referenceId: "platform_settings/phone_login_enabled",
        description: "Attempted to enable phone authentication refused: SMS provider (MSG91) is not configured or validated.",
        req,
        metadata: {
          requestedValue: true,
          reason: "Provider implementation scheduled for Piece D2",
        },
      });

      return NextResponse.json(
        {
          error:
            "Phone authentication cannot be enabled: SMS provider (MSG91) is not configured or validated. Provider implementation scheduled for Piece D2.",
        },
        { status: 400 }
      );
    }

    const previousSettings = await getPlatformSettings();
    const updated = await updatePlatformSettings(body, user?.email || "admin@payana.in");

    // Log to booking_events / audit log if DB connected
    if (sql) {
      try {
        await sql`
          INSERT INTO booking_events (
            booking_id, event_type, old_status, new_status, reason, metadata
          ) VALUES (
            '00000000-0000-0000-0000-000000000000',
            'SETTINGS_CONFIG_UPDATED',
            'ACTIVE',
            'ACTIVE',
            'Admin updated platform commercial rates / broadcast banner',
            ${JSON.stringify({
              admin: user?.email || "admin@payana.in",
              before: {
                hostFee: previousSettings.hostFeeRate,
                guestFee: previousSettings.guestFeeRate,
                broadcastActive: previousSettings.broadcastActive,
              },
              after: {
                hostFee: updated.hostFeeRate,
                guestFee: updated.guestFeeRate,
                broadcastActive: updated.broadcastActive,
              },
              timestamp: new Date().toISOString(),
            })}
          );
        `;
      } catch (logErr) {
        console.warn("Could not append settings audit log:", logErr);
      }
    }

    // Requirement 8: Audit log settings change with before and after state
    await logAuditEvent({
      category: "settings",
      eventType: "PLATFORM_SETTINGS_UPDATED",
      actor: user?.email || "admin@payana.in",
      referenceId: "platform_settings/current",
      description: "Admin updated platform fee parameters, operational rules, or emergency broadcast banner.",
      req,
      metadata: {
        before: {
          hostFeeRate: previousSettings.hostFeeRate,
          guestFeeRate: previousSettings.guestFeeRate,
          broadcastActive: previousSettings.broadcastActive,
          broadcastMessage: previousSettings.broadcastMessage || null,
        },
        after: {
          hostFeeRate: updated.hostFeeRate,
          guestFeeRate: updated.guestFeeRate,
          broadcastActive: updated.broadcastActive,
          broadcastMessage: updated.broadcastMessage || null,
        },
      },
    });

    return NextResponse.json({
      success: true,
      message: "Platform parameters & emergency broadcast updated successfully.",
      settings: updated,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update platform settings.", err);
  }
}

