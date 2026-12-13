import { describe, it, expect, vi, afterEach } from "vitest";
import { verifyOtpSpamProtection } from "@/lib/spam";
import { isValidGaMeasurementId } from "@/components/Analytics";
import nextConfig from "../next.config";

describe("Option 1 Hardening: OTP Spam Protection, GA4 Safety & Image Compression", () => {
  const originalTurnstile = process.env.TURNSTILE_SECRET_KEY;

  afterEach(() => {
    if (originalTurnstile === undefined) {
      delete process.env.TURNSTILE_SECRET_KEY;
    } else {
      process.env.TURNSTILE_SECRET_KEY = originalTurnstile;
    }
    vi.restoreAllMocks();
  });

  it("rejects non-empty honeypot field with 400", async () => {
    const res = await verifyOtpSpamProtection({
      identifier: "guest@example.com",
      honeypot: "https://spam.example.com",
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
  });

  it("blocks disposable email domains", async () => {
    const res = await verifyOtpSpamProtection({
      identifier: "bot123@mailinator.com",
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
  });

  it("enforces Cloudflare Turnstile fail-closed when TURNSTILE_SECRET_KEY is configured", async () => {
    process.env.TURNSTILE_SECRET_KEY = "test-secret-key";

    const missingToken = await verifyOtpSpamProtection({
      identifier: "guest@example.com",
    });
    expect(missingToken.ok).toBe(false);
    expect(missingToken.status).toBe(400);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: false }),
      })
    );
    const failedVerify = await verifyOtpSpamProtection({
      identifier: "guest@example.com",
      turnstileToken: "bad-token",
      clientIp: "1.2.3.4",
    });
    expect(failedVerify.ok).toBe(false);
    expect(failedVerify.status).toBe(403);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true }),
      })
    );
    const validVerify = await verifyOtpSpamProtection({
      identifier: "guest@example.com",
      turnstileToken: "valid-token",
      clientIp: "1.2.3.4",
    });
    expect(validVerify.ok).toBe(true);
  });

  it("validates GA4 Measurement IDs strictly to prevent script injection", () => {
    expect(isValidGaMeasurementId("G-ABC123XYZ9")).toBe(true);
    expect(isValidGaMeasurementId("G-123'; alert(1);//")).toBe(false);
    expect(isValidGaMeasurementId("")).toBe(false);
    expect(isValidGaMeasurementId(undefined)).toBe(false);
  });

  it("enables Next.js AVIF/WebP image optimization", () => {
    expect(nextConfig.images?.unoptimized).not.toBe(true);
    expect(nextConfig.images?.formats).toContain("image/avif");
    expect(nextConfig.images?.formats).toContain("image/webp");
  });
});
