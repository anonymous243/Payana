import { NextResponse } from "next/server";
import {
  requirePermission,
  requireSuperAdmin,
  verifyStepUpAuth,
  verifyCsrfOrigin,
} from "@/lib/apiAuth";
import {
  getActiveGstSlabs,
  createNewSlabsVersion,
  confirmSlabsByCa,
  validateSlabsNoGapsOrOverlaps,
} from "@/lib/pricing/gst";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/settings/store";
import { createErrorResponse } from "@/lib/errors";
import { sql } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "tax:read");
    if (auth.errorResponse) return auth.errorResponse;

    const [activeSlabs, settings] = await Promise.all([
      getActiveGstSlabs(),
      getPlatformSettings(),
    ]);

    let allVersions: any[] = [];
    if (sql) {
      try {
        allVersions = await sql`
          SELECT DISTINCT effective_from, confirmed_by_ca, ca_reference, COUNT(*) as slab_count
          FROM gst_slabs
          GROUP BY effective_from, confirmed_by_ca, ca_reference
          ORDER BY effective_from DESC;
        `;
      } catch (err) {
        console.warn("DB version history query fallback:", err);
      }
    }

    const unconfirmed = activeSlabs.some((s) => !s.confirmed_by_ca);

    return NextResponse.json({
      success: true,
      activeSlabs,
      allVersions,
      hasUnconfirmedSlabs: unconfirmed,
      taxSettings: {
        prices_include_gst: Boolean(settings.prices_include_gst),
        cleaning_fee_in_gst_tariff: Boolean(settings.cleaning_fee_in_gst_tariff),
        discounts_affect_gst_slab: Boolean(settings.discounts_affect_gst_slab),
        platform_fee_gst_rate_bps: settings.platform_fee_gst_rate_bps || 1800,
        tds_194o_rate_bps:
          typeof settings.tds_194o_rate_bps === "number" ? settings.tds_194o_rate_bps : null,
        gst_tcs_rate_bps:
          typeof settings.gst_tcs_rate_bps === "number" ? settings.gst_tcs_rate_bps : null,
        tax_settings_confirmed_by_ca: Boolean(settings.tax_settings_confirmed_by_ca),
        tax_settings_ca_reference: settings.tax_settings_ca_reference || null,
      },
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load GST slabs and tax configuration.", err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    // Slabs editing requires tax:write or settings:manage
    const auth = await requirePermission(req, "settings:manage");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user!;

    const body = await req.json();
    const { slabs } = body;

    if (!Array.isArray(slabs) || slabs.length === 0) {
      return NextResponse.json(
        { error: "Validation Error: 'slabs' array is required." },
        { status: 400 }
      );
    }

    // 1. Strict validation: No gaps, no overlaps, start at 0, unbounded last
    try {
      validateSlabsNoGapsOrOverlaps(slabs);
    } catch (valErr: any) {
      return NextResponse.json({ error: valErr.message }, { status: 400 });
    }

    // 2. Create new version (new rows, never in-place edits; resets confirmed_by_ca = false)
    const newVersion = await createNewSlabsVersion({
      slabs,
      actorEmail: user.email || "admin@payana.in",
      req,
    });

    // Also mark tax_settings_confirmed_by_ca = false on slab edit
    await updatePlatformSettings(
      {
        tax_settings_confirmed_by_ca: false,
        tax_settings_ca_reference: null,
      },
      user.email || "admin@payana.in"
    );

    return NextResponse.json({
      success: true,
      message:
        "New GST slabs version published successfully. Status reset to unconfirmed pending Chartered Accountant verification.",
      slabs: newVersion,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to create new GST slabs version.", err);
  }
}

export async function PUT(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    // Requirement 1: confirmed_by_ca can ONLY be set by a super_admin
    const superAuth = await requireSuperAdmin(req);
    if (superAuth.errorResponse) return superAuth.errorResponse;
    const user = superAuth.user!;

    // Requirement 1: Requires step-up MFA verification
    const stepUpError = await verifyStepUpAuth(req, user);
    if (stepUpError) return stepUpError;

    const body = await req.json();
    const { ca_name, confirmation_date, document_reference } = body;

    if (!ca_name || !confirmation_date || !document_reference) {
      return NextResponse.json(
        {
          error:
            "CA confirmation requires: ca_name, confirmation_date (YYYY-MM-DD), and document_reference.",
        },
        { status: 400 }
      );
    }

    // Confirm active slabs in DB and in-memory
    const result = await confirmSlabsByCa({
      ca_name,
      confirmation_date,
      document_reference,
      actorUserId: user.id ? String(user.id) : undefined,
      actorEmail: user.email || "super_admin@payana.in",
      req,
    });

    // Update platform settings tax confirmation
    await updatePlatformSettings(
      {
        tax_settings_confirmed_by_ca: true,
        tax_settings_ca_reference: {
          ca_name,
          confirmation_date,
          document_reference,
        },
      },
      user.email || "super_admin@payana.in"
    );

    return NextResponse.json({
      success: true,
      message: "GST slabs and tax settings successfully confirmed by Chartered Accountant.",
      confirmedSlabs: result.confirmedSlabs,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to confirm GST slabs by Chartered Accountant.", err);
  }
}
