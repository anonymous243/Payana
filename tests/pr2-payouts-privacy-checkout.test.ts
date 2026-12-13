import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { GET as webhooksGet, POST as webhooksPost } from "@/app/api/admin/finance/webhooks/route";
import { GET as bookingsGet } from "@/app/api/bookings/route";
import { POST as dpdpErasurePost } from "@/app/api/account/dpdp/erasure/route";
import { GET as completeBookingsGet } from "@/app/api/cron/complete-bookings/route";
import { GET as expireHoldsGet } from "@/app/api/cron/expire-holds/route";
import { GET as reconcileRefundsGet } from "@/app/api/cron/reconcile-refunds/route";
import { GET as getPropertyById } from "@/app/api/properties/[id]/route";
import { POST as postStayQuote } from "@/app/api/stays/[id]/quote/route";
import { maskDataForRole } from "@/lib/masking";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

function makeCookie(payload: Parameters<typeof signSessionToken>[0]) {
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: String(payload.id || ""),
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at:
      typeof payload.step_up_verified_at === "number" ? payload.step_up_verified_at : null,
    revoked: false,
    user: payload as any,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function mockDbSql(handler: ((queryText: string, vals: any[]) => any) | null) {
  if (!handler) {
    vi.restoreAllMocks();
    return;
  }
  vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
    ((strings: any, ...vals: any[]) => {
      const queryText = strings.join(" ");
      if (queryText.includes("FROM sessions")) {
        return Promise.resolve([
          {
            id: "session-uuid",
            user_id: vals[0] || "00000000-0000-0000-0000-000000000010",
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

describe("PR 2: Payouts, Host PII Privacy, Cron POST-only, Webhook Replay, and Checkout", () => {
  const financeCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000010",
    email: "finance@payana.in",
    full_name: "Finance Lead",
    role: "finance",
    verified: true,
    mfa_enrolled: true,
    step_up_verified_at: Date.now(),
  });

  const opsCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000011",
    email: "ops@payana.in",
    full_name: "Ops Inspector",
    role: "ops_inspector",
    verified: true,
    mfa_enrolled: true,
  });

  const guestCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000012",
    email: "guest@payana.in",
    full_name: "Guest User",
    role: "guest",
    verified: true,
  });

  beforeEach(() => {
    mockDbSql(null);
  });

  // 6. Payouts for Cancelled / non-Completed bookings can never be batched or paid:
  //    asserted on real PostgreSQL in tests/payout-lifecycle.test.ts.

  // 7. Hosts never receive guest ID numbers; mask phone and email by booking status
  it("strips guest ID numbers for hosts and masks phone/email for non-active bookings", async () => {
    const cancelledRecord = {
      id: "b-1",
      status: "Cancelled",
      guest_email: "ananya.rao@example.com",
      guest_phone: "9876543210",
      id_number: "ABCDE1234F",
      idNumber: "1234-5678-9012",
    };
    const maskedCancelled = maskDataForRole(cancelledRecord, "host");
    expect(maskedCancelled.id_number).toBeUndefined();
    expect(maskedCancelled.idNumber).toBeUndefined();
    expect(maskedCancelled.guest_email).not.toBe("ananya.rao@example.com");
    expect(maskedCancelled.guest_phone).not.toBe("9876543210");

    const confirmedRecord = {
      id: "b-2",
      status: "Confirmed",
      guest_email: "ananya.rao@example.com",
      guest_phone: "9876543210",
      id_number: "ABCDE1234F",
    };
    const maskedConfirmed = maskDataForRole(confirmedRecord, "host");
    expect(maskedConfirmed.id_number).toBeUndefined();
    expect(maskedConfirmed.guest_email).toBe("ananya.rao@example.com");
    expect(maskedConfirmed.guest_phone).toBe("9876543210");

    // Verify GET /api/bookings applies host masking
    const hostCookie = makeCookie({
      id: "00000000-0000-0000-0000-000000000022",
      email: "host@payana.in",
      full_name: "Host User",
      role: "host",
      verified: true,
    });
    mockDbSql((queryText) => {
      if (queryText.toLowerCase().includes("from bookings")) {
        return Promise.resolve([
          {
            id: "b-3",
            booking_ref: "PYN-HOST-3",
            status: "Pending Payment",
            guest_email: "guest.secret@example.com",
            guest_phone: "9811122233",
            id_number: "DL-1234567890",
          },
        ]);
      }
      return Promise.resolve([]);
    });

    const bookingsRes = await bookingsGet(
      new Request("http://localhost:3000/api/bookings", {
        headers: { cookie: hostCookie },
      })
    );
    expect(bookingsRes.status).toBe(200);
    const bookingsData = await bookingsRes.json();
    expect(bookingsData.bookings[0].id_number).toBeUndefined();
    expect(bookingsData.bookings[0].guest_email).not.toBe("guest.secret@example.com");
    expect(bookingsData.bookings[0].guest_phone).not.toBe("9811122233");
  });

  // 8. verifyCsrfOrigin on DPDP routes
  it("enforces verifyCsrfOrigin on DPDP POST route", async () => {
    const evilHeaders = {
      "Content-Type": "application/json",
      Host: "payana.in",
      Origin: "https://evil.example.com",
      cookie: guestCookie,
    };

    const resErasure = await dpdpErasurePost(
      new Request("https://payana.in/api/account/dpdp/erasure", {
        method: "POST",
        headers: evilHeaders,
        body: JSON.stringify({}),
      })
    );
    expect(resErasure.status).toBe(403);
  });

  // 9. Cron routes POST-only
  it("rejects GET requests on all cron routes with 405 Method Not Allowed", async () => {
    const r1 = await completeBookingsGet();
    const r2 = await expireHoldsGet();
    const r3 = await reconcileRefundsGet();
    expect(r1.status).toBe(405);
    expect(r2.status).toBe(405);
    expect(r3.status).toBe(405);
    expect(r1.headers.get("Allow")).toBe("POST");
    expect(r2.headers.get("Allow")).toBe("POST");
    expect(r3.headers.get("Allow")).toBe("POST");
  });

  // 10. Webhook replay requires named permission + step-up MFA
  it("requires finance:read/finance:write and step-up MFA on /api/admin/finance/webhooks", async () => {
    const getForbidden = await webhooksGet(
      new Request("http://localhost:3000/api/admin/finance/webhooks", {
        headers: { cookie: opsCookie },
      })
    );
    expect(getForbidden.status).toBe(403);

    const getAllowed = await webhooksGet(
      new Request("http://localhost:3000/api/admin/finance/webhooks", {
        headers: { cookie: financeCookie },
      })
    );
    expect(getAllowed.status).toBe(200);

    // Finance user without recent step-up gets 403 STEP_UP_REQUIRED when step-up enforced
    const noStepUpFinanceCookie = makeCookie({
      id: "00000000-0000-0000-0000-000000000010",
      email: "finance@payana.in",
      full_name: "Finance Lead",
      role: "finance",
      verified: true,
      mfa_enrolled: true,
    });

    const postNoStepUp = await webhooksPost(
      new Request("http://localhost:3000/api/admin/finance/webhooks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          "x-require-stepup": "1",
          cookie: noStepUpFinanceCookie,
        },
        body: JSON.stringify({ event_id: "evt_test_1" }),
      })
    );
    expect(postNoStepUp.status).toBe(403);
    const noStepUpBody = await postNoStepUp.json();
    expect(noStepUpBody.code).toBe("STEP_UP_REQUIRED");

    const postWithStepUp = await webhooksPost(
      new Request("http://localhost:3000/api/admin/finance/webhooks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          "x-require-stepup": "1",
          cookie: financeCookie,
        },
        body: JSON.stringify({ event_id: "evt_test_1" }),
      })
    );
    expect(postWithStepUp.status).toBe(200);
  });

  // 11. Checkout loads real property & server quote without mockData; test with DB UUID
  it("removes mockData from checkout and serves property + server quote for a database UUID", async () => {
    const checkoutSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/checkout/page.tsx"),
      "utf8"
    );
    expect(checkoutSrc).not.toContain("@/data/mockData");
    expect(checkoutSrc).toContain("/api/properties/");
    expect(checkoutSrc).toContain("/quote");

    const dbUuid = crypto.randomUUID();
    vi.spyOn(dbModule, "getDbPool").mockReturnValue({
      query: async (queryText: string) => {
        if (queryText.toLowerCase().includes("from properties")) {
          return {
            rows: [
              {
                id: dbUuid,
                inventory_model: "ENTIRE_PROPERTY",
                total_units: 1,
                max_guests: 4,
                status: "PUBLISHED",
              },
            ],
          };
        }
        return { rows: [] };
      },
    } as any);
    mockDbSql((queryText) => {
      const q = queryText.toLowerCase();
      if (q.includes("from properties")) {
        return Promise.resolve([
          {
            id: dbUuid,
            title: "Coorg Cardamom Estate",
            city: "Coorg",
            state: "Karnataka",
            category: "Estate",
            inventory_model: "ENTIRE_PROPERTY",
            nightly_price: 8000,
            cleaning_fee: 850,
            max_guests: 4,
            status: "PUBLISHED",
          },
        ]);
      }
      return Promise.resolve([]);
    });

    const propRes = await getPropertyById(
      new Request(`http://localhost:3000/api/properties/${dbUuid}`),
      { params: Promise.resolve({ id: dbUuid }) }
    );
    expect(propRes.status).toBe(200);
    const propData = await propRes.json();
    expect(propData.property.id).toBe(dbUuid);

    const quoteRes = await postStayQuote(
      new Request(`http://localhost:3000/api/stays/${dbUuid}/quote`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          checkIn: "2026-12-20",
          checkOut: "2026-12-22",
          guests: 2,
        }),
      }),
      { params: Promise.resolve({ id: dbUuid }) }
    );
    expect(quoteRes.status).toBe(200);
    const quoteData = await quoteRes.json();
    expect(quoteData.property_id).toBe(dbUuid);
    expect(quoteData.quote.nights).toBe(2);
    expect(quoteData.quote.total_paid).toBeGreaterThan(0);
  });
});
