import { NextResponse } from "next/server";
import { validateCoupon } from "@/lib/coupons/store";
import { checkRateLimit } from "@/lib/rateLimit";
import { getAuthenticatedUser } from "@/lib/auth";
import { verifyCsrfOrigin } from "@/lib/apiAuth";

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;
    // 1. Extract Client IP and optional session user
    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "127.0.0.1";

    const user = await getAuthenticatedUser(req);

    // Requirement F: Rate-limit in Postgres (per IP: max 10/min, per user: max 10/min)
    const ipLimit = await checkRateLimit({
      key: `rate_coupon_ip_${clientIp}`,
      limit: 10,
      windowSeconds: 60,
    });

    if (!ipLimit.allowed) {
      return NextResponse.json(
        { valid: false, error: "Too many coupon validation requests. Please wait a minute." },
        { status: 429, headers: { "Retry-After": "60" } }
      );
    }

    if (user?.id) {
      const userLimit = await checkRateLimit({
        key: `rate_coupon_user_${user.id}`,
        limit: 10,
        windowSeconds: 60,
      });

      if (!userLimit.allowed) {
        return NextResponse.json(
          { valid: false, error: "Too many coupon attempts on this account. Please wait a minute." },
          { status: 429, headers: { "Retry-After": "60" } }
        );
      }
    }

    const body = await req.json();
    const { code, bookingAmount } = body;

    if (!code) {
      return NextResponse.json(
        { valid: false, error: "Please enter a coupon code." },
        { status: 400 }
      );
    }

    if (!bookingAmount || bookingAmount <= 0) {
      return NextResponse.json(
        { valid: false, error: "Valid booking total is required to calculate discount." },
        { status: 400 }
      );
    }

    const result = await validateCoupon(code, Number(bookingAmount));

    if (!result.valid) {
      return NextResponse.json(
        { valid: false, error: result.error },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      valid: true,
      code: result.coupon?.code,
      discountAmount: result.discountAmount,
      finalAmount: result.finalAmount,
      description: result.coupon?.description,
      discountType: result.coupon?.discountType,
      discountValue: result.coupon?.discountValue,
    });
  } catch (err: any) {
    console.error("POST /api/coupons/validate error:", err);
    return NextResponse.json(
      { valid: false, error: "Unable to validate coupon code at this time." },
      { status: 500 }
    );
  }
}

