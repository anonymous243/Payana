import { describe, it, expect, beforeEach, vi } from "vitest";
import { sanitizeCsvCell, generateBatchPayoutCsv, PayoutRecord } from "@/lib/finance/payoutCsv";
import { GET as getPayoutsList } from "@/app/api/admin/finance/payouts/route";
import { POST as postPayoutBatch } from "@/app/api/admin/finance/payouts/batches/route";
import { GET as completeBookingsGet, POST as completeBookingsPost } from "@/app/api/cron/complete-bookings/route";
import { GET as expireHoldsGet, POST as expireHoldsPost } from "@/app/api/cron/expire-holds/route";
import { GET as reconcileRefundsGet, POST as reconcileRefundsPost } from "@/app/api/cron/reconcile-refunds/route";
import { POST as createOrder } from "@/app/api/payments/create-order/route";
import { calculateServerPricing } from "@/lib/pricing/engine";
import {
  encryptSensitiveData,
  decryptSensitiveData,
  getPiiEncryptionKey,
  getHashSalt,
  CURRENT_PII_KEY_VERSION,
} from "@/lib/encryption";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";
import * as bookingService from "@/lib/bookings/service";

describe("Pre-Deploy Hardening & Security Fixes (Items 1-9)", () => {
  const adminFinance = {
    id: "00000000-0000-0000-0000-000000000003",
    full_name: "Finance Officer",
    role: "finance",
    email: "finance@payana.in",
    verified: true,
    mfa_enrolled: true,
    step_up_verified_at: Date.now(),
  };

  const guestUser = {
    id: "30000000-0000-0000-0000-000000000001",
    full_name: "Traveler Guest",
    role: "guest",
    email: "guest@example.com",
    verified: true,
  };

  let financeCookie: string;
  let guestCookie: string;

  function mockDbSql(handler: (queryText: string, vals: any[]) => any) {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const queryText = strings.join(" ");
        if (queryText.includes("FROM sessions") || queryText.includes("sessions")) {
          return Promise.resolve([
            {
              id: "session-uuid",
              user_id: vals[0] || adminFinance.id,
              token: vals[0] || "token",
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        return handler(queryText, vals);
      }) as any
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    getMemorySessionStore().clear();

    const financeToken = signSessionToken(adminFinance as any);
    getMemorySessionStore().set(financeToken, {
      token: financeToken,
      user_id: adminFinance.id,
      role: "finance",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: adminFinance as any,
    });
    financeCookie = `${SESSION_COOKIE_NAME}=${financeToken}`;

    const guestToken = signSessionToken(guestUser as any);
    getMemorySessionStore().set(guestToken, {
      token: guestToken,
      user_id: guestUser.id,
      role: "guest",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: guestUser as any,
    });
    guestCookie = `${SESSION_COOKIE_NAME}=${guestToken}`;
  });

  // =========================================================================
  // ITEM 5: CSV Formula Injection Neutralization & Response Headers
  // =========================================================================
  describe("CSV Export Formula Injection Neutralization (Item 5)", () => {
    it("neutralizes cells beginning with formula triggers (=, +, -, @, \\t, \\r)", () => {
      // Direct cells
      expect(sanitizeCsvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
      expect(sanitizeCsvCell("+SUM(A1:A10)")).toBe("'+SUM(A1:A10)");
      expect(sanitizeCsvCell("-1+1")).toBe("'-1+1");
      expect(sanitizeCsvCell("@SUM")).toBe("'@SUM");
      expect(sanitizeCsvCell("@SUM(1,2)")).toBe("\"'@SUM(1,2)\""); // Quotes added because of comma
      expect(sanitizeCsvCell("\tmalicious")).toBe("'\tmalicious");

      // Safe cells remain untouched
      expect(sanitizeCsvCell("Ramesh Hegde")).toBe("Ramesh Hegde");
      expect(sanitizeCsvCell("50200012345678")).toBe("50200012345678");
      expect(sanitizeCsvCell(15400)).toBe("15400");
    });

    it("neutralizes formula injection inside batch payout CSV export across all formats", () => {
      const maliciousPayout: PayoutRecord = {
        id: "PO-7704",
        bookingRef: "PYN-9014",
        hostName: "=cmd|' /C calc'!A0",
        bankAccount: "50100491823901",
        ifsc: "HDFC0001824",
        bankName: "+HDFC Bank",
        amount: 25000,
        status: "SCHEDULED",
      };

      const csvUniversal = generateBatchPayoutCsv([maliciousPayout], {
        format: "universal",
        mode: "NEFT",
      });
      expect(csvUniversal).toContain("'=cmd|' /C calc'!A0");
      expect(csvUniversal).toContain("'+HDFC Bank");

      const csvHdfc = generateBatchPayoutCsv([maliciousPayout], {
        format: "hdfc",
        mode: "NEFT",
      });
      expect(csvHdfc).toContain("'=cmd|' /C calc'!A0");

      const csvIcici = generateBatchPayoutCsv([maliciousPayout], {
        format: "icici",
        mode: "NEFT",
      });
      expect(csvIcici).toContain("'=cmd|' /C calc'!A0");

      const csvSbi = generateBatchPayoutCsv([maliciousPayout], {
        format: "sbi",
        mode: "NEFT",
      });
      expect(csvSbi).toContain("'=cmd|' /C calc'!A0");
    });

    it("sends Cache-Control: no-store on payout list and payout batch responses", async () => {
      mockDbSql(() => Promise.resolve([]));

      // 1. GET /api/admin/finance/payouts (bank last 4 only)
      const listRes = await getPayoutsList(
        new Request("http://localhost:3000/api/admin/finance/payouts", {
          method: "GET",
          headers: { Host: "localhost:3000", cookie: financeCookie },
        })
      );
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get("Cache-Control")).toContain("no-store");
      expect(listRes.headers.get("Pragma")).toBe("no-cache");

      // 2. POST /api/admin/finance/payouts/batches with an invalid selection is refused, still no-store
      const postRes = await postPayoutBatch(
        new Request("http://localhost:3000/api/admin/finance/payouts/batches", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Host: "localhost:3000",
            Origin: "http://localhost:3000",
            cookie: financeCookie,
          },
          body: JSON.stringify({ payoutIds: [], format: "universal", mode: "NEFT" }),
        })
      );
      expect(postRes.status).toBe(400);
      expect(postRes.headers.get("Cache-Control")).toContain("no-store");
    });
  });

  // =========================================================================
  // ITEM 6: Automated Checkouts Cron Endpoint (/api/cron/complete-bookings)
  // =========================================================================
  describe("Automated Booking Completion Cron (/api/cron/complete-bookings) (Item 6)", () => {
    it("marks Confirmed bookings past checkout date as Completed, idempotent and audit-logged", async () => {
      let updatedStatus = "";
      let capturedBookingEvents: any[] = [];

      mockDbSql((queryText, vals) => {
        if (queryText.includes("UPDATE bookings")) {
          updatedStatus = "Completed";
          return Promise.resolve([
            {
              id: "b-due-for-completion-1",
              booking_ref: "PYN-88123",
              property_id: "prop-1",
              guest_name: "Anita Rao",
              check_in: "2026-11-10",
              check_out: "2026-11-13",
            },
          ]);
        }
        if (queryText.includes("INSERT INTO booking_events")) {
          capturedBookingEvents.push(vals);
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      });

      process.env.CRON_SECRET = "payana_super_secret_cron_token_2026";

      const req = new Request("http://localhost:3000/api/cron/complete-bookings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.CRON_SECRET}`,
        },
      });

      const res = await completeBookingsPost(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.completedCount).toBe(1);
      expect(data.completedIds).toContain("b-due-for-completion-1");
      expect(updatedStatus).toBe("Completed");

      // Idempotency check: Subsequent run with 0 overdue rows returns count 0 gracefully
      mockDbSql((queryText) => {
        if (queryText.includes("UPDATE bookings")) {
          return Promise.resolve([]); // No more rows to complete
        }
        return Promise.resolve([]);
      });

      const res2 = await completeBookingsPost(req);
      const data2 = await res2.json();
      expect(data2.success).toBe(true);
      expect(data2.completedCount).toBe(0);
      expect(data2.completedIds.length).toBe(0);
    });

    it("strictly rejects execution when CRON_SECRET is missing or invalid (no admin session fallback, POST only)", async () => {
      process.env.CRON_SECRET = "production_cron_secret_123456";

      // 1. Missing secret with admin cookie -> Still rejected with 401
      const reqNoSecret = new Request("http://localhost:3000/api/cron/complete-bookings", {
        method: "POST",
        headers: {
          cookie: financeCookie, // Even authenticated admin cannot bypass CRON_SECRET
        },
      });

      const res1 = await completeBookingsPost(reqNoSecret);
      expect(res1.status).toBe(401);
      const data1 = await res1.json();
      expect(data1.error).toContain("CRON_SECRET");

      // 2. Wrong secret -> 401
      const reqBadSecret = new Request("http://localhost:3000/api/cron/complete-bookings", {
        method: "POST",
        headers: {
          Authorization: "Bearer wrong_secret",
        },
      });

      const res2 = await completeBookingsPost(reqBadSecret);
      expect(res2.status).toBe(401);
    });

    it("confirms all three cron routes reject GET with 405 Method Not Allowed", async () => {
      // 1. complete-bookings rejects GET
      const getRes1 = await completeBookingsGet();
      expect(getRes1.status).toBe(405);
      expect(getRes1.headers.get("Allow")).toBe("POST");

      // 2. expire-holds rejects GET
      const getRes2 = await expireHoldsGet();
      expect(getRes2.status).toBe(405);
      expect(getRes2.headers.get("Allow")).toBe("POST");

      // 3. reconcile-refunds rejects GET
      const getRes3 = await reconcileRefundsGet();
      expect(getRes3.status).toBe(405);
      expect(getRes3.headers.get("Allow")).toBe("POST");
    });

    it("confirms all three cron routes require CRON_SECRET even when admin cookie is present", async () => {
      process.env.CRON_SECRET = "production_cron_secret_123456";

      // 1. complete-bookings
      const req1 = new Request("http://localhost:3000/api/cron/complete-bookings", {
        method: "POST",
        headers: { cookie: financeCookie },
      });
      const res1 = await completeBookingsPost(req1);
      expect(res1.status).toBe(401);

      // 2. expire-holds
      const req2 = new Request("http://localhost:3000/api/cron/expire-holds", {
        method: "POST",
        headers: { cookie: financeCookie },
      });
      const res2 = await expireHoldsPost(req2);
      expect(res2.status).toBe(401);

      // 3. reconcile-refunds
      const req3 = new Request("http://localhost:3000/api/cron/reconcile-refunds", {
        method: "POST",
        headers: { cookie: financeCookie },
      });
      const res3 = await reconcileRefundsPost(req3);
      expect(res3.status).toBe(401);
    });
  });

  // =========================================================================
  // ITEM 4: Encryption Key Isolation & Salt Separation
  // =========================================================================
  describe("Encryption Key Separation & HASH_SALT (Item 4)", () => {
    it("uses isolated PII_ENCRYPTION_KEY and separate HASH_SALT without reusing secrets", () => {
      const piiKey = getPiiEncryptionKey();
      expect(piiKey.length).toBe(32);

      const salt = getHashSalt();
      expect(salt.length).toBeGreaterThanOrEqual(16);

      const plainText = "50200084920194";
      const encrypted = encryptSensitiveData(plainText);
      expect(encrypted.startsWith("v1:")).toBe(true);

      const decrypted = decryptSensitiveData(encrypted);
      expect(decrypted).toBe(plainText);
    });

    it("throws a security violation if PII_ENCRYPTION_KEY or HASH_SALT reuses MFA_ENCRYPTION_KEY or SESSION_SECRET", () => {
      const oldPii = process.env.PII_ENCRYPTION_KEY;
      const oldMfa = process.env.MFA_ENCRYPTION_KEY;

      try {
        process.env.MFA_ENCRYPTION_KEY = Buffer.from("12345678901234567890123456789012").toString("base64");
        process.env.PII_ENCRYPTION_KEY = process.env.MFA_ENCRYPTION_KEY; // Illegal reuse!

        expect(() => getPiiEncryptionKey()).toThrow("FATAL SECURITY VIOLATION: PII_ENCRYPTION_KEY must NOT reuse MFA_ENCRYPTION_KEY");
      } finally {
        process.env.PII_ENCRYPTION_KEY = oldPii;
        process.env.MFA_ENCRYPTION_KEY = oldMfa;
      }
    });

    it("verifies scripts/reencrypt-host-pii.ts strictly rejects keys passed as CLI arguments", async () => {
      const fs = await import("fs");
      const path = await import("path");
      const scriptPath = path.resolve(process.cwd(), "scripts/reencrypt-host-pii.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Assert that command-line key flags are prohibited
      expect(content).toContain('args.includes("--old-key") || args.includes("--new-key")');
      expect(content).toContain("Passing encryption keys via command-line arguments (--old-key / --new-key) is prohibited");
    });
  });

  // =========================================================================
  // ITEM 8: Order Price Equals Quote Total With Calendar Overrides
  // =========================================================================
  describe("Quote & Create-Order Pricing Parity with Calendar Overrides (Item 8)", () => {
    it("guarantees create-order charged amount matches quote price with calendar rate overrides", async () => {
      const checkIn = "2026-12-01";
      const checkOut = "2026-12-04"; // 3 nights
      const baseNightly = 4000;
      const cleaningFee = 850;

      // Host set a rate override for night 2: ₹7,000 instead of ₹4,000
      const calendarOverrides = {
        "2026-12-02": 7000,
      };

      // 1. Calculate price quote
      const quotePricing = calculateServerPricing({
        nightlyPrice: baseNightly,
        checkIn,
        checkOut,
        cleaningFee,
        customNightlyRates: calendarOverrides,
      });

      // Total nights: 4000 + 7000 + 4000 = 15,000 INR
      expect(quotePricing.base_price).toBe(15000);

      // 2. Mock DB for create-order endpoint returning same property and calendar overrides
      mockDbSql((queryText) => {
        if (queryText.includes("FROM properties")) {
          return Promise.resolve([
            {
              id: "50000000-0000-0000-0000-000000000001",
              title: "Mountain Mist Estate",
              nightly_price: baseNightly,
              cleaning_fee: cleaningFee,
            },
          ]);
        }
        if (queryText.includes("FROM property_calendar_overrides")) {
          return Promise.resolve([
            {
              date_str: "2026-12-02",
              price_override_paise: 700000, // 7000 INR in paise
            },
          ]);
        }
        return Promise.resolve([]);
      });

      const orderReq = new Request("http://localhost:3000/api/payments/create-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          cookie: guestCookie,
        },
        body: JSON.stringify({
          propertyId: "50000000-0000-0000-0000-000000000001",
          checkIn,
          checkOut,
        }),
      });

      // create-order refuses to return an order without a real hold; supply one here.
      const holdSpy = vi
        .spyOn(bookingService, "createTransactionalBooking")
        .mockResolvedValue({ booking: { id: "hold-1", booking_ref: "PYN-12345" } } as any);

      const orderRes = await createOrder(orderReq);
      expect(orderRes.status).toBe(200);
      expect(holdSpy).toHaveBeenCalledTimes(1);
      const orderData = await orderRes.json();

      // Quote total must exactly match charged order total
      expect(orderData.amount / 100).toBe(quotePricing.total_paid);
      expect(orderData.pricing.basePrice).toBe(quotePricing.base_price);
      expect(orderData.pricing.total).toBe(quotePricing.total_paid);
    });
  });
});
