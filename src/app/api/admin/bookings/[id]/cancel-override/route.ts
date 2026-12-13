import { NextResponse } from "next/server";
import { requirePermission, verifyCsrfOrigin, verifyStepUpAuth } from "@/lib/apiAuth";
import { executeAdminCancellationOverride } from "@/lib/cancellation/service";
import { createErrorResponse } from "@/lib/errors";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    // Staff clearance check: bookings:write or super_admin
    const auth = await requirePermission(req, "bookings:write");
    if (auth.errorResponse) return auth.errorResponse;
    const adminUser = auth.user;

    // Step-up verification for administrative cancellation override
    const stepUpErr = await verifyStepUpAuth(req, adminUser);
    if (stepUpErr) return stepUpErr;

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const { reason, refund_amount_paise } = body;

    if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
      return NextResponse.json(
        { error: "Validation failure: Administrative cancellation requires a recorded reason." },
        { status: 400 }
      );
    }

    const result = await executeAdminCancellationOverride({
      bookingId: id,
      adminUserId: String(adminUser.id),
      adminRole: adminUser.role || "admin",
      reason: reason.trim(),
      customRefundAmountPaise:
        refund_amount_paise !== undefined ? Number(refund_amount_paise) : undefined,
      req,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    if (err?.code === "PAYOUT_IN_BATCH") {
      return NextResponse.json(
        {
          error:
            "A host payout for this booking is in a bank batch. Put it on hold or reject the batch before cancelling.",
          code: "PAYOUT_IN_BATCH",
        },
        { status: 409 }
      );
    }
    if (err.message?.includes("not found")) {
      return createErrorResponse(404, "Booking not found.", err);
    }
    return createErrorResponse(500, "Failed to execute administrative cancellation override.", err);
  }
}
