import { describe, it, expect, vi, afterEach } from "vitest";
import * as authModule from "@/lib/auth";
import * as dbModule from "@/lib/db";
import * as paymentService from "@/lib/payments/service";
import { verifyPaymentSignature } from "@/lib/payments/razorpay";
import { getMfaEncryptionKey } from "@/lib/totp";
import { validateProductionConfig } from "@/lib/config";
import { POST as verifyHandler } from "@/app/api/payments/verify/route";
import crypto from "crypto";

describe("PR 1 Urgent Security Hardening", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("rejects demo_sig_ signatures in production and staging modes", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ENV", "production");
    expect(
      verifyPaymentSignature({
        orderId: "order_123",
        paymentId: "pay_123",
        signature: "demo_sig_123456",
      })
    ).toBe(false);

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ENV", "staging");
    expect(
      verifyPaymentSignature({
        orderId: "order_123",
        paymentId: "pay_123",
        signature: "demo_sig_123456",
      })
    ).toBe(false);
  });

  it("POST /api/payments/verify returns 401 without an authenticated session", async () => {
    vi.spyOn(authModule, "getAuthenticatedUser").mockResolvedValue(null);
    const req = new Request("http://localhost:3000/api/payments/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        razorpay_order_id: "order_test_1",
        razorpay_payment_id: "pay_test_1",
        razorpay_signature: "sig_1",
      }),
    });
    const res = await verifyHandler(req);
    expect(res.status).toBe(401);
  });

  it("POST /api/payments/verify enforces ownership BEFORE processPaymentCapture and ignores client amount", async () => {
    vi.spyOn(authModule, "getAuthenticatedUser").mockResolvedValue({
      id: "guest-attacker",
      full_name: "Attacker",
      email: "attacker@example.com",
      role: "guest",
      verified: true,
    });

    const captureSpy = vi.spyOn(paymentService, "processPaymentCapture");
    vi.spyOn(dbModule, "sql", "get").mockReturnValue((async () => [
      {
        id: "booking-uuid-1",
        guest_id: "guest-real-owner",
        guest_email: "owner@example.com",
        guest_phone: "+919999999999",
      },
    ]) as any);

    const secret = process.env.RAZORPAY_KEY_SECRET || "payanaDemoSecret1234567890";
    const orderId = "order_owner_check";
    const paymentId = "pay_owner_check";
    const sig = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");

    const req = new Request("http://localhost:3000/api/payments/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
        bookingRef: "PYN-OWN-1",
        amount: 1, // Attempted client amount tampering
      }),
    });

    const res = await verifyHandler(req);
    expect(res.status).toBe(403);
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("POST /api/payments/verify ignores client-supplied amount when invoking processPaymentCapture", async () => {
    vi.spyOn(authModule, "getAuthenticatedUser").mockResolvedValue({
      id: "guest-owner",
      full_name: "Owner",
      email: "owner@example.com",
      role: "guest",
      verified: true,
    });

    vi.spyOn(dbModule, "sql", "get").mockReturnValue((async () => [
      {
        id: "booking-uuid-2",
        guest_id: "guest-owner",
        guest_email: "owner@example.com",
      },
    ]) as any);

    const captureSpy = vi
      .spyOn(paymentService, "processPaymentCapture")
      .mockResolvedValue({
        success: true,
        alreadyConfirmed: true,
        booking: { id: "booking-uuid-2", guest_id: "guest-owner", booking_ref: "PYN-OWN-2" },
      });

    const secret = process.env.RAZORPAY_KEY_SECRET || "payanaDemoSecret1234567890";
    const orderId = "order_amt_ignore";
    const paymentId = "pay_amt_ignore";
    const sig = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");

    const req = new Request("http://localhost:3000/api/payments/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
        bookingRef: "PYN-OWN-2",
        amount: 100, // Should be ignored
      }),
    });

    const res = await verifyHandler(req);
    expect(res.status).toBe(200);
    expect(captureSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        amountInPaise: undefined,
      })
    );
  });

  it("totp.ts throws in production when MFA_ENCRYPTION_KEY is missing", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MFA_ENCRYPTION_KEY", "");
    expect(() => getMfaEncryptionKey("v1")).toThrow(/MFA_ENCRYPTION_KEY must be set/);
  });

  it("validateProductionConfig aborts boot when forbidden variables or missing keys exist", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => validateProductionConfig()).toThrow(/FATAL PRODUCTION CONFIGURATION ERROR/);
  });
});
