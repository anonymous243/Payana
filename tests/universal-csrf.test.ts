import { describe, it, expect } from "vitest";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { POST as bookingsPost } from "@/app/api/bookings/route";
import { POST as createOrderPost } from "@/app/api/payments/create-order/route";
import { POST as verifyPost } from "@/app/api/payments/verify/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as adminLoginPost } from "@/app/api/admin/auth/login/route";
import { POST as couponsPost } from "@/app/api/coupons/route";
import { POST as uploadPost } from "@/app/api/upload/route";
import { POST as propertiesPost } from "@/app/api/properties/route";
import { POST as webhookPost } from "@/app/api/payments/webhook/route";
import { POST as cronExpireHolds } from "@/app/api/cron/expire-holds/route";

describe("Universal CSRF Origin Enforcement (Requirement 2)", () => {
  const routesToTest = [
    { name: "POST /api/bookings", handler: bookingsPost, path: "http://localhost:3000/api/bookings" },
    { name: "POST /api/payments/create-order", handler: createOrderPost, path: "http://localhost:3000/api/payments/create-order" },
    { name: "POST /api/payments/verify", handler: verifyPost, path: "http://localhost:3000/api/payments/verify" },
    { name: "POST /api/auth/logout", handler: logoutPost, path: "http://localhost:3000/api/auth/logout" },
    { name: "POST /api/admin/auth/login", handler: adminLoginPost, path: "http://localhost:3000/api/admin/auth/login" },
    { name: "POST /api/coupons", handler: couponsPost, path: "http://localhost:3000/api/coupons" },
    { name: "POST /api/upload", handler: uploadPost, path: "http://localhost:3000/api/upload" },
    { name: "POST /api/properties", handler: propertiesPost, path: "http://localhost:3000/api/properties" },
  ];

  routesToTest.forEach(({ name, handler, path }) => {
    it(`fails closed with 403 on ${name} when Origin is missing`, async () => {
      const req = new Request(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
        },
        body: JSON.stringify({}),
      });

      const res = await handler(req);
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("Forbidden");
    });

    it(`fails closed with 403 on ${name} when Origin does not match Host`, async () => {
      const req = new Request(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "https://evil-attacker-website.com",
        },
        body: JSON.stringify({}),
      });

      const res = await handler(req);
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("Forbidden");
    });
  });

  it("verifyCsrfOrigin unit check: allows request when Origin exactly matches Host", () => {
    const validReq = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: {
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
    });

    const result = verifyCsrfOrigin(validReq);
    expect(result).toBeNull();
  });

  it("permits external payment webhooks (/api/payments/webhook) without CSRF Origin check", async () => {
    const rawPayload = JSON.stringify({ event: "dummy.event" });
    const req = new Request("http://localhost:3000/api/payments/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // No Origin header, external webhook from Razorpay
        "x-razorpay-signature": "dummy_sig",
      },
      body: rawPayload,
    });

    const res = await webhookPost(req);
    // Should NOT return 403 Forbidden CSRF error
    expect(res.status).not.toBe(403);
  });

  it("permits automated cron tasks (/api/cron/expire-holds) without CSRF Origin check", async () => {
    process.env.CRON_SECRET = "production_cron_secret_test_123456";
    const req = new Request("http://localhost:3000/api/cron/expire-holds", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.CRON_SECRET}`,
      },
    });

    const res = await cronExpireHolds(req);
    expect(res.status).not.toBe(403);
  });
});

