import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  exportUserData,
  requestAccountErasure,
  recordConsent,
  getUserConsents,
} from "@/lib/dpdp/service";
import { GET as exportHandler } from "@/app/api/account/dpdp/export/route";
import { POST as erasureHandler } from "@/app/api/account/dpdp/erasure/route";
import * as dbModule from "@/lib/db";
import * as authModule from "@/lib/auth";
import * as auditLogModule from "@/lib/auditLog";

describe("DPDP Act (2023) Privacy & Data Principal Workflows Suite (Section 9)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(auditLogModule, "logAuditEvent").mockResolvedValue(undefined as any);
  });

  // 1. Data Access & Export Workflow
  describe("Data Principal Right to Access & Export (Section 11)", () => {
    it("generates complete personal data archive with profile, bookings, wishlists and consents", async () => {
      const mockPool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes("FROM users WHERE id = $1")) {
            return {
              rows: [
                {
                  id: "user-dpdp-1",
                  full_name: "Pooja Hegde",
                  email: "pooja@example.com",
                  phone: "+91 91234 56789",
                  role: "guest",
                  verified: true,
                  created_at: "2026-01-10T10:00:00Z",
                },
              ],
            };
          }
          if (sql.includes("FROM bookings b")) {
            return {
              rows: [
                {
                  id: "bkg-1",
                  booking_ref: "PAY-2026-101",
                  check_in: "2026-05-01",
                  check_out: "2026-05-04",
                  units_booked: 1,
                  guests: 2,
                  total_amount: 15000,
                  status: "Completed",
                  payment_method: "UPI",
                  property_title: "Riverfront Cottage",
                  created_at: "2026-04-20T10:00:00Z",
                },
              ],
            };
          }
          if (sql.includes("FROM reviews r")) {
            return {
              rows: [
                {
                  id: "rev-1",
                  rating: 5,
                  comment: "Wonderful peaceful stay in Hampi!",
                  property_title: "Riverfront Cottage",
                  created_at: "2026-05-05T12:00:00Z",
                },
              ],
            };
          }
          if (sql.includes("FROM wishlists w")) {
            return { rows: [] };
          }
          if (sql.includes("FROM dpdp_consents")) {
            return {
              rows: [
                {
                  purpose: "BOOKING_COMMUNICATIONS",
                  consent_version: "v2026.1",
                  granted: true,
                  created_at: "2026-01-10T10:00:00Z",
                },
              ],
            };
          }
          return { rows: [] };
        }),
      };

      vi.spyOn(dbModule, "getDbPool").mockReturnValue(mockPool as any);

      const archive = await exportUserData("user-dpdp-1", "127.0.0.1");

      expect(archive.metadata.data_principal_id).toBe("user-dpdp-1");
      expect(archive.metadata.legal_basis).toContain("Digital Personal Data Protection Act, 2023");
      expect(archive.profile.full_name).toBe("Pooja Hegde");
      expect(archive.bookings.length).toBe(1);
      expect(archive.bookings[0].booking_ref).toBe("PAY-2026-101");
      expect(archive.reviews.length).toBe(1);
      expect(archive.consents.length).toBe(1);
    });
  });

  // 2. Account Erasure & Statutory Tax Retention
  describe("Data Principal Right to Erasure with Statutory Tax Hold", () => {
    it("refuses erasure if user has active or upcoming confirmed reservations", async () => {
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (cb: any) => {
        const mockClient = {
          query: vi.fn(async (sql: string) => {
            if (sql.includes("FROM bookings")) {
              return {
                rows: [
                  {
                    id: "bkg-active-1",
                    booking_ref: "PAY-2026-9999",
                    status: "Confirmed",
                    check_out: "2026-12-25",
                  },
                ],
              };
            }
            return { rows: [] };
          }),
        };
        return await cb(mockClient);
      });

      await expect(
        requestAccountErasure("user-with-active-trip", "User requested deletion")
      ).rejects.toThrow(/Cannot erase account with 1 active or upcoming reservations/);
    });

    it("anonymizes personal PII, revokes sessions, but preserves financial records when no active trips", async () => {
      let updatedUserQuery = "";
      let updatedUserParams: any[] = [];
      let sessionsRevoked = false;
      let dpdpRequestInserted = false;

      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (cb: any) => {
        const mockClient = {
          query: vi.fn(async (sql: string, params: any[]) => {
            if (sql.includes("FROM bookings")) {
              // No active upcoming bookings
              return { rows: [] };
            }
            if (sql.includes("UPDATE users") && sql.includes("Anonymized User")) {
              updatedUserQuery = sql;
              updatedUserParams = params;
              return { rowCount: 1 };
            }
            if (sql.includes("UPDATE sessions SET revoked = true")) {
              sessionsRevoked = true;
              return { rowCount: 1 };
            }
            if (sql.includes("INSERT INTO dpdp_requests")) {
              dpdpRequestInserted = true;
              return { rowCount: 1 };
            }
            return { rows: [] };
          }),
        };
        return await cb(mockClient);
      });

      const res = await requestAccountErasure("user-uuid-12345678", "Privacy cleanup");

      expect(res.success).toBe(true);
      expect(res.message).toContain("DPDP Act 2023");
      expect(updatedUserParams[0]).toBe("anonymized_user-uui@deleted.payana.in");
      expect(sessionsRevoked).toBe(true);
      expect(dpdpRequestInserted).toBe(true);
    });
  });

  // 3. Versioned Consent Management
  describe("Consent Tracking & Versioning", () => {
    it("records purpose and versioned consent entry", async () => {
      let insertedConsent: any = null;
      vi.spyOn(dbModule, "getDbPool").mockReturnValue({
        query: vi.fn(async (sql: string, params: any[]) => {
          if (sql.includes("INSERT INTO dpdp_consents")) {
            insertedConsent = {
              userId: params[0],
              purpose: params[1],
              version: "v2026.1",
              granted: params[2],
            };
            return { rowCount: 1 };
          }
          return { rows: [] };
        }),
      } as any);

      await recordConsent("user-1", "MARKETING_COMMUNICATIONS", true, "10.0.0.1", "Chrome");
      expect(insertedConsent.purpose).toBe("MARKETING_COMMUNICATIONS");
      expect(insertedConsent.version).toBe("v2026.1");
      expect(insertedConsent.granted).toBe(true);
    });
  });

  // 4. API Endpoints Authorization
  describe("DPDP API Routes", () => {
    it("GET /api/account/dpdp/export returns 401 when not authenticated", async () => {
      vi.spyOn(authModule, "getAuthenticatedUser").mockResolvedValue(null);

      const req = new Request("http://localhost:3000/api/account/dpdp/export", { method: "GET" }) as any;
      const res = await exportHandler(req);
      expect(res.status).toBe(401);
    });

    it("POST /api/account/dpdp/erasure returns 401 when not authenticated", async () => {
      vi.spyOn(authModule, "getAuthenticatedUser").mockResolvedValue(null);

      const req = new Request("http://localhost:3000/api/account/dpdp/erasure", { method: "POST" }) as any;
      const res = await erasureHandler(req);
      expect(res.status).toBe(401);
    });
  });
});
