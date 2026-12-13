import { NextResponse } from "next/server";
import crypto from "crypto";
import { sql } from "@/lib/db";
import { sendOtpEmail } from "@/lib/resend";
import { checkRateLimit } from "@/lib/rateLimit";
import { extractClientIp } from "@/lib/auditLog";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { isStaging } from "@/lib/config";
import { isPhoneLoginAvailable } from "@/lib/phoneLogin";
import { createAuthOtp, AuthOtpPurpose } from "@/lib/otp";
import { verifyOtpSpamProtection } from "@/lib/spam";
import { normalizeIndianMobile, maskIndianMobile, sendDltSms } from "@/lib/sms";

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const { identifier, role = "guest", name, website, turnstileToken } = await req.json().catch(() => ({}));

    if (!identifier || typeof identifier !== "string") {
      return NextResponse.json(
        { error: "Please provide a valid email address or phone number." },
        { status: 400 }
      );
    }

    let cleanIdentifier = identifier.trim().toLowerCase();
    const clientIp = extractClientIp(req);

    const spamCheck = await verifyOtpSpamProtection({
      identifier: cleanIdentifier,
      honeypot: website,
      turnstileToken,
      clientIp,
    });
    if (!spamCheck.ok) {
      return NextResponse.json(
        { error: spamCheck.error || "Invalid verification request." },
        { status: spamCheck.status || 400 }
      );
    }
    const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    const isEmail = EMAIL_REGEX.test(cleanIdentifier);

    // Piece D1 Server Enforcement: reject phone OTP requests when phone_login_enabled is false
    // Needs a real SMS sender AND the admin switch (see src/lib/phoneLogin.ts).
    const phoneLoginActive = await isPhoneLoginAvailable();
    if (!isEmail && !phoneLoginActive) {
      return NextResponse.json(
        { error: "Phone sign-in is not available. Please sign in using your email address." },
        { status: 400 }
      );
    }
    if (!isEmail) {
      // One canonical form (10 digits) for OTP storage, rate limits and the user record.
      const mobile = normalizeIndianMobile(cleanIdentifier);
      if (!mobile) {
        return NextResponse.json(
          { error: "Please enter a valid 10-digit Indian mobile number." },
          { status: 400 }
        );
      }
      cleanIdentifier = mobile;
    }

    if (!sql && process.env.NODE_ENV !== "test" && !process.env.VITEST) {
      return NextResponse.json(
        { error: "Authentication service temporarily unavailable. Database connection required." },
        { status: 503 }
      );
    }

    // 1. Enforce atomic PostgreSQL rate limiting (per identifier and per IP)
    const idRateLimit = await checkRateLimit({
      key: `send_otp_id_${cleanIdentifier}`,
      limit: 5,
      windowSeconds: 600, // 5 requests per 10 minutes
    });

    if (!idRateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many OTP requests. For security, please wait a few minutes before requesting again." },
        { status: 429 }
      );
    }

    const ipRateLimit = await checkRateLimit({
      key: `send_otp_ip_${clientIp}`,
      limit: 15,
      windowSeconds: 600,
    });

    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many OTP requests from your network. Please wait a few minutes." },
        { status: 429 }
      );
    }

    // 2. Generate and Persist Salted HMAC OTP in auth_otps
    const otpPurpose: AuthOtpPurpose = role === "host" ? "host_auth" : "guest_auth";
    const { code } = await createAuthOtp({
      identifier: cleanIdentifier,
      purpose: otpPurpose,
      expiryMinutes: 10,
      metadata: { role, clientIp, name: name || null },
    });

    // 3. Codes are stored ONLY as HMACs in auth_otps (no plain-text copy in the legacy otps table).

    // 4. Dispatch OTP via Resend or simulated SMS
    if (isEmail) {
      const emailResult = await sendOtpEmail({
        to: cleanIdentifier,
        code,
        name: name || cleanIdentifier.split("@")[0],
        role: role === "host" ? "host" : "guest",
      });

      if (!emailResult.success) {
        console.error("Resend error:", emailResult.error);
        return NextResponse.json(
          {
            error: "Failed to dispatch OTP email. Please verify your email address.",
          },
          { status: 500 }
        );
      }
    } else {
      if (isStaging()) {
        return NextResponse.json({
          success: true,
          message: "SMS dispatch is disabled in staging environment.",
          expiresInMinutes: 10,
        });
      }
      // DLT OTP template: "{#var#} is your Payana verification code. Valid for 10 minutes. Do not share it with anyone. - ZORVAK"
      const smsResult = await sendDltSms({ template: "OTP", to: cleanIdentifier, variables: [code] });
      if (!smsResult.ok) {
        return NextResponse.json(
          { error: "Failed to send the SMS code. Please try again or sign in with your email address." },
          { status: 502 }
        );
      }
    }

    return NextResponse.json({
      success: true,
      message: isEmail 
        ? `A 6-digit OTP has been sent to ${cleanIdentifier}` 
        : `A verification OTP was sent to ${maskIndianMobile(cleanIdentifier)}`,
      expiresInMinutes: 10,
    });
  } catch (error: any) {
    const errorId = crypto.randomUUID();
    console.error(`[SEND OTP ERROR - ${errorId}]`, error);
    const isRateLimitError = error?.name === "RateLimiterServiceUnavailableError";
    const userMessage = isRateLimitError
      ? "Authentication service is temporarily busy. Please wait a moment and try again."
      : "Failed to send verification code. Please try again later.";
    return NextResponse.json(
      { error: userMessage, request_id: errorId },
      { status: 500 }
    );
  }
}
