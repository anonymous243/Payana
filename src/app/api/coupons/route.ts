import { NextResponse } from "next/server";
import { getAllCoupons, createCoupon } from "@/lib/coupons/store";
import { requireAdmin } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

export async function GET(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const coupons = await getAllCoupons();
    return NextResponse.json({ success: true, coupons });
  } catch (err: any) {
    console.error("GET /api/coupons error:", err);
    return createErrorResponse(500, "Failed to fetch coupons.", err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json();

    const {
      code,
      description,
      discountType,
      discountValue,
      minBookingAmount = 0,
      maxDiscountCap = 0,
      maxRedemptions = 100,
      expiresAt,
    } = body;

    if (!code || !discountType || discountValue === undefined || !expiresAt) {
      return NextResponse.json(
        { error: "code, discountType ('PERCENTAGE' | 'FLAT'), discountValue, and expiresAt are required." },
        { status: 400 }
      );
    }

    const newCoupon = await createCoupon({
      code,
      description: description || `Special promo code ${code.toUpperCase()}`,
      discountType,
      discountValue: Number(discountValue),
      minBookingAmount: Number(minBookingAmount),
      maxDiscountCap: Number(maxDiscountCap),
      maxRedemptions: Number(maxRedemptions),
      active: true,
      expiresAt,
    });

    await logAuditEvent({
      category: "settings",
      eventType: "COUPON_CREATED",
      actor: user.email || "admin@payana.in",
      referenceId: newCoupon.code,
      description: `Admin created coupon promo code '${newCoupon.code}' with discount ${discountValue}`,
      req,
      metadata: { code: newCoupon.code, discountType, discountValue, expiresAt },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: `Coupon '${newCoupon.code}' successfully created!`,
      coupon: newCoupon,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to create coupon.", err);
  }
}

