import { NextResponse } from "next/server";
import { requirePermission, verifyCsrfOrigin, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import {
  listCancellationPolicies,
  getCancellationPolicyById,
  saveCancellationPolicy,
  validatePolicyTiers,
} from "@/lib/cancellation/store";

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "policies:read");
    if (auth.errorResponse) return auth.errorResponse;

    const policies = await listCancellationPolicies();
    return NextResponse.json({ policies });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch cancellation policies.", err);
  }
}

export async function PUT(req: Request) {
  try {
    // 1. CSRF Protection
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    // 2. Strict RBAC: Enforce named permission settings:manage
    const auth = await requirePermission(req, "settings:manage");
    if (auth.errorResponse) return auth.errorResponse;
    const adminUser = auth.user;

    // 3. Step-Up Authentication Required for policy changes
    const stepUpError = await verifyStepUpAuth(req, adminUser);
    if (stepUpError) return stepUpError;

    // 4. Parse & Validate Payload
    const body = await req.json().catch(() => ({}));
    const { id, name, displayName, description, isDefault, tiers } = body;

    if (!name || typeof name !== "string") {
      return NextResponse.json({ error: "Policy name is required." }, { status: 400 });
    }
    if (!description || typeof description !== "string") {
      return NextResponse.json({ error: "Policy description is required." }, { status: 400 });
    }
    if (!Array.isArray(tiers) || tiers.length === 0) {
      return NextResponse.json({ error: "At least one policy tier is required." }, { status: 400 });
    }

    // Validate tier invariants (ordered, last tier is 0 hours, valid bps, explanation length)
    try {
      validatePolicyTiers(tiers);
    } catch (valErr: any) {
      return NextResponse.json({ error: valErr.message }, { status: 400 });
    }

    // Fetch existing policy state for before/after audit tracking
    const existingPolicy = await getCancellationPolicyById(id || name).catch(() => null);

    // 5. Atomic Save
    const savedPolicy = await saveCancellationPolicy({
      id,
      name,
      displayName: displayName || name,
      description,
      isDefault: Boolean(isDefault),
      tiers,
    });

    // 6. Mandatory Audit Logging with before/after values
    await logAuditEvent({
      category: "settings",
      eventType: "CANCELLATION_POLICY_UPDATED",
      actor: adminUser.email || String(adminUser.id),
      referenceId: savedPolicy.id,
      description: `Cancellation policy '${savedPolicy.name}' updated by ${adminUser.email || adminUser.id} with ${savedPolicy.tiers.length} tiers. Default: ${savedPolicy.is_default}.`,
      metadata: {
        policyId: savedPolicy.id,
        policyName: savedPolicy.name,
        isDefault: savedPolicy.is_default,
        tierCount: savedPolicy.tiers.length,
        cutoffs: savedPolicy.tiers.map((t) => t.cutoff_hours),
        old_values: existingPolicy
          ? {
              displayName: existingPolicy.display_name,
              description: existingPolicy.description,
              isDefault: existingPolicy.is_default,
              tiers: existingPolicy.tiers,
            }
          : null,
        new_values: {
          displayName: savedPolicy.display_name,
          description: savedPolicy.description,
          isDefault: savedPolicy.is_default,
          tiers: savedPolicy.tiers,
        },
      },
      req,
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({
      success: true,
      message: `Cancellation policy '${savedPolicy.display_name}' updated successfully.`,
      policy: savedPolicy,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update cancellation policy.", err);
  }
}
