import { describe, it, expect, vi } from "vitest";
import {
  recordWebhookEvent,
  processPaymentCapture,
  expireStaleHolds,
} from "@/lib/payments/service";
import { verifyPaymentSignature, verifyWebhookSignature } from "@/lib/payments/razorpay";
import crypto from "crypto";

describe("Payment Safety Hardening (Task 1 & Task 1.5)", () => {
  describe("Cryptographic Signature Verification", () => {
    const testSecret = "test_secret_key_1234567890abcdef";
    const orderId = "order_test_999";
    const paymentId = "pay_test_888";

    it("verifies valid payment signature using timing-safe comparison", () => {
      const validSig = crypto
        .createHmac("sha256", testSecret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");

      const result = verifyPaymentSignature({
        orderId,
        paymentId,
        signature: validSig,
        secret: testSecret,
      });

      expect(result).toBe(true);
    });

    it("rejects tampered payment signatures", () => {
      const tamperedSig = "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890";
      const result = verifyPaymentSignature({
        orderId,
        paymentId,
        signature: tamperedSig,
        secret: testSecret,
      });

      expect(result).toBe(false);
    });

    it("verifies webhook signature correctly", () => {
      const body = JSON.stringify({ event: "payment.captured", id: "evt_123" });
      const webhookSig = crypto
        .createHmac("sha256", testSecret)
        .update(body)
        .digest("hex");

      const result = verifyWebhookSignature({
        body,
        signature: webhookSig,
        secret: testSecret,
      });

      expect(result).toBe(true);
    });
  });

  describe("Webhook Deduplication (recordWebhookEvent)", () => {
    it("returns isDuplicate: false on first event, and isDuplicate: true on retry", async () => {
      const processedEvents = new Map<string, any>();

      const mockClient = {
        query: vi.fn(async (text: string, params: any[]) => {
          if (text.includes("SELECT id, status FROM processed_webhook_events")) {
            const eventId = params[0];
            if (processedEvents.has(eventId)) {
              return { rows: [{ id: processedEvents.get(eventId).id, status: "PROCESSED" }] };
            }
            return { rows: [] };
          }
          if (text.includes("INSERT INTO processed_webhook_events")) {
            const [eventId, eventType, source, bookingId, payload] = params;
            if (processedEvents.has(eventId)) {
              return { rows: [] };
            }
            const record = { id: `uuid_${Date.now()}`, eventId, eventType };
            processedEvents.set(eventId, record);
            return { rows: [record] };
          }
          return { rows: [] };
        }),
      };

      // 1st attempt: Fresh event
      const res1 = await recordWebhookEvent(mockClient, {
        eventId: "evt_razorpay_unique_101",
        eventType: "payment.captured",
        bookingId: "PYN-12345",
      });
      expect(res1.isDuplicate).toBe(false);
      expect(res1.eventRecordId).toBeDefined();

      // 2nd attempt: Retry with same eventId
      const res2 = await recordWebhookEvent(mockClient, {
        eventId: "evt_razorpay_unique_101",
        eventType: "payment.captured",
        bookingId: "PYN-12345",
      });
      expect(res2.isDuplicate).toBe(true);
    });
  });

  describe("Payment Capture Idempotency & Validation", () => {
    it("returns alreadyConfirmed: true without modifying booking if already Confirmed", async () => {
      const mockBooking = {
        id: "b_001",
        booking_ref: "PYN-55555",
        status: "Confirmed",
        escrow_status: "Holding (24h Window)",
        total_paid: 12000,
        total_amount: 12000,
      };

      const mockClient = {
        query: vi.fn(async (text: string) => {
          if (text.includes("SELECT * FROM bookings")) {
            return { rows: [mockBooking] };
          }
          return { rows: [] };
        }),
      };

      const result = await processPaymentCapture({
        bookingRef: "PYN-55555",
        paymentId: "pay_xyz123",
        amountInPaise: 1200000,
        currency: "INR",
        client: mockClient,
      });

      expect(result.success).toBe(true);
      expect(result.alreadyConfirmed).toBe(true);
      expect(result.booking.status).toBe("Confirmed");
    });

    it("rejects payment capture if amount does not match booking total", async () => {
      const mockBooking = {
        id: "b_001",
        booking_ref: "PYN-55555",
        status: "Pending Payment",
        total_amount: 12000,
      };

      const mockClient = {
        query: vi.fn(async (text: string) => {
          if (text.includes("SELECT * FROM bookings")) {
            return { rows: [mockBooking] };
          }
          return { rows: [] };
        }),
      };

      const result = await processPaymentCapture({
        bookingRef: "PYN-55555",
        paymentId: "pay_xyz123",
        amountInPaise: 50000, // 500 INR instead of 12000 INR
        currency: "INR",
        client: mockClient,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Amount validation failed");
    });

    it("rejects payment capture if currency is not INR", async () => {
      const mockBooking = {
        id: "b_001",
        booking_ref: "PYN-55555",
        status: "Pending Payment",
        total_amount: 12000,
      };

      const mockClient = {
        query: vi.fn(async (text: string) => {
          if (text.includes("SELECT * FROM bookings")) {
            return { rows: [mockBooking] };
          }
          return { rows: [] };
        }),
      };

      const result = await processPaymentCapture({
        bookingRef: "PYN-55555",
        paymentId: "pay_xyz123",
        amountInPaise: 1200000,
        currency: "USD",
        client: mockClient,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Currency validation failed");
    });
  });

  describe("Sweep Job (expireStaleHolds)", () => {
    it("expires pending bookings with lapsed holds and releases allocations", async () => {
      const expiredList = [
        { id: "b_exp_1", booking_ref: "PYN-EXP1", property_id: "p1", hold_expires_at: "2026-11-06T10:00:00Z" },
        { id: "b_exp_2", booking_ref: "PYN-EXP2", property_id: "p2", hold_expires_at: "2026-11-06T10:05:00Z" },
      ];

      const mockClient = {
        query: vi.fn(async (text: string) => {
          if (text.includes("hold_expires_at < NOW()") && text.includes("FROM bookings")) {
            return { rows: expiredList };
          }
          if (text.includes("UPDATE bookings SET status = 'EXPIRED'")) {
            return { rows: [] };
          }
          if (text.includes("UPDATE inventory_allocations SET status = 'RELEASED' WHERE booking_id")) {
            return { rows: [] };
          }
          if (text.includes("UPDATE inventory_allocations") && text.includes("WHERE status = 'HELD'")) {
            return { rowCount: 4, rows: [{ id: "alloc1" }, { id: "alloc2" }, { id: "alloc3" }, { id: "alloc4" }] };
          }
          if (text.includes("INSERT INTO booking_events")) {
            return { rows: [] };
          }
          return { rows: [] };
        }),
      };

      const result = await expireStaleHolds(mockClient);

      expect(result.expiredBookingsCount).toBe(2);
      expect(result.releasedAllocationsCount).toBe(4);
      expect(result.expiredBookingIds).toEqual(["b_exp_1", "b_exp_2"]);
    });
  });
});

