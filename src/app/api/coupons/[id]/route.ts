import { NextResponse } from "next/server";
import { toggleCouponActive, deleteCoupon } from "@/lib/coupons/store";
import { requireAdmin } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await context.params;
    const updated = await toggleCouponActive(id);

    if (!updated) {
      return NextResponse.json({ error: "Coupon not found" }, { status: 404 });
    }

    await logAuditEvent({
      category: "settings",
      eventType: "COUPON_TOGGLED",
      actor: auth.user.email || "admin@payana.in",
      referenceId: id,
      description: `Admin toggled coupon ${id} status to ${updated.active ? "Active" : "Paused"}`,
      req,
      metadata: { couponId: id, active: updated.active },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: `Coupon status changed to ${updated.active ? "Active" : "Paused"}`,
      coupon: updated,
    });
  } catch {
    return NextResponse.json({ error: "Failed to toggle coupon status." }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await context.params;
    await deleteCoupon(id);

    await logAuditEvent({
      category: "settings",
      eventType: "COUPON_DELETED",
      actor: auth.user.email || "admin@payana.in",
      referenceId: id,
      description: `Admin deleted coupon ${id}`,
      req,
      metadata: { couponId: id },
    }).catch(() => {});

    return NextResponse.json({ success: true, message: "Coupon deleted successfully." });
  } catch {
    return NextResponse.json({ error: "Failed to delete coupon." }, { status: 500 });
  }
}
