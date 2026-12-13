import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getIndianFinancialYear,
  formatDocumentNumber,
  getNextDocumentSequence,
  getOrCreateTaxInvoice,
  getOrCreateCreditNote,
  generateTaxDocumentPdf,
  authorizeTaxDocumentAccess,
} from "@/lib/invoices/service";
import { GET as invoiceRouteHandler } from "@/app/api/bookings/[id]/invoice/route";
import { GET as creditNoteRouteHandler } from "@/app/api/bookings/[id]/credit-note/route";
import * as dbModule from "@/lib/db";
import * as authModule from "@/lib/auth";
import { TaxDocumentRecord } from "@/lib/invoices/types";

describe("Booking Invoices & Tax Documents Suite (Section 8)", () => {
  // 1. Indian Financial Year Unit Tests
  describe("Indian Financial Year Calculation", () => {
    it("correctly identifies April to December as year-(year+1)", () => {
      expect(getIndianFinancialYear(new Date("2026-04-01"))).toBe("2026-27");
      expect(getIndianFinancialYear(new Date("2026-11-16"))).toBe("2026-27");
      expect(getIndianFinancialYear(new Date("2026-12-31"))).toBe("2026-27");
    });

    it("correctly identifies January to March as (year-1)-year", () => {
      expect(getIndianFinancialYear(new Date("2027-01-01"))).toBe("2026-27");
      expect(getIndianFinancialYear(new Date("2027-03-31"))).toBe("2026-27");
      expect(getIndianFinancialYear(new Date("2026-02-15"))).toBe("2025-26");
    });
  });

  // 2. Sequential Number Formatting Tests
  describe("GST-Compliant Document Numbering", () => {
    it("formats TAX_INVOICE numbers within 16-character statutory limits", () => {
      const num = formatDocumentNumber("TAX_INVOICE", "2026-27", 1);
      expect(num).toBe("INV-202627-00001");
      expect(num.length).toBeLessThanOrEqual(16);
    });

    it("formats CREDIT_NOTE numbers within 16-character statutory limits", () => {
      const num = formatDocumentNumber("CREDIT_NOTE", "2026-27", 42);
      expect(num).toBe("CN-202627-00042");
      expect(num.length).toBeLessThanOrEqual(16);
    });
  });

  // 3. Document Creation & Idempotency Tests
  describe("Database Invoice Generation & Snapshot Fidelity", () => {
    it("creates sequential tax invoice from booking snapshot and returns existing on subsequent calls", async () => {
      let sequenceCounter = 0;
      const documentsStore: TaxDocumentRecord[] = [];

      const mockClient = {
        query: vi.fn(async (sql: string, params: any[]) => {
          if (sql.includes("tax_document_sequences")) {
            sequenceCounter += 1;
            return { rows: [{ last_sequence: sequenceCounter }] };
          }
          if (sql.includes("FROM tax_documents") && sql.includes("TAX_INVOICE")) {
            const found = documentsStore.filter(
              (d) => d.booking_id === params[0] && d.document_type === "TAX_INVOICE"
            );
            return { rows: found };
          }
          if (sql.includes("SELECT b.*,")) {
            return {
              rows: [
                {
                  id: "bkg-uuid-1",
                  booking_ref: "PAY-2026-9001",
                  created_at: "2026-11-16T10:00:00Z",
                  guest_name: "Rahul Verma",
                  guest_email: "rahul@example.com",
                  property_title: "Heritage Havelí",
                  property_state: "Karnataka",
                  price_breakdown: {
                    room_tariff_paise: 500000,
                    cleaning_fee_paise: 50000,
                    room_gst_paise: 60000,
                    guest_fee_paise: 15000,
                    guest_fee_gst_paise: 2700,
                    total_payable_paise: 627700,
                    place_of_supply: "Karnataka",
                  },
                },
              ],
            };
          }
          if (sql.includes("INSERT INTO tax_documents")) {
            const doc: TaxDocumentRecord = {
              id: "doc-uuid-1",
              booking_id: params[0],
              document_type: "TAX_INVOICE",
              document_number: params[1],
              financial_year: params[2],
              sequence_number: params[3],
              issue_date: new Date().toISOString(),
              currency: "INR",
              taxable_amount_paise: params[4],
              cgst_paise: params[5],
              sgst_paise: params[6],
              igst_paise: params[7],
              total_tax_paise: params[8],
              total_amount_paise: params[9],
              place_of_supply: params[10],
              recipient_name: params[11],
              recipient_email: params[12],
              recipient_phone: params[13],
              financial_snapshot: params[14],
              metadata: params[15],
            };
            documentsStore.push(doc);
            return { rows: [doc] };
          }
          return { rows: [] };
        }),
      };

      // Call 1: Creates new invoice
      const invoice1 = await getOrCreateTaxInvoice("bkg-uuid-1", mockClient);
      expect(invoice1.document_number).toBe("INV-202627-00001");
      expect(invoice1.total_amount_paise).toBe(627700);

      // Call 2: Returns existing without generating new sequence
      const invoice2 = await getOrCreateTaxInvoice("bkg-uuid-1", mockClient);
      expect(invoice2.document_number).toBe("INV-202627-00001");
      expect(sequenceCounter).toBe(1);
    });
  });

  // 4. Credit Note Generation
  describe("Cancellation Credit Notes", () => {
    it("generates credit note with proportional tax credit for cancelled booking", async () => {
      let sequenceCounter = 0;
      const documentsStore: TaxDocumentRecord[] = [];

      const mockClient = {
        query: vi.fn(async (sql: string, params: any[]) => {
          if (sql.includes("tax_document_sequences")) {
            sequenceCounter += 1;
            return { rows: [{ last_sequence: sequenceCounter }] };
          }
          if (sql.includes("document_type = 'CREDIT_NOTE'")) {
            const found = documentsStore.filter(
              (d) => d.booking_id === params[0] && d.document_type === "CREDIT_NOTE"
            );
            return { rows: found };
          }
          if (sql.includes("document_type = 'TAX_INVOICE'")) {
            return {
              rows: [
                {
                  id: "doc-orig-1",
                  booking_id: params[0],
                  document_type: "TAX_INVOICE",
                  document_number: "INV-202627-00001",
                  financial_year: "2026-27",
                  sequence_number: 1,
                  taxable_amount_paise: 500000,
                  cgst_paise: 30000,
                  sgst_paise: 30000,
                  igst_paise: 0,
                  total_tax_paise: 60000,
                  total_amount_paise: 560000,
                  place_of_supply: "Karnataka",
                  recipient_name: "Rahul Verma",
                },
              ],
            };
          }
          if (sql.includes("SELECT b.*,")) {
            return {
              rows: [{ id: "bkg-uuid-1", booking_ref: "PAY-2026-9001", status: "Cancelled" }],
            };
          }
          if (sql.includes("INSERT INTO tax_documents")) {
            const doc: TaxDocumentRecord = {
              id: "doc-cn-1",
              booking_id: params[0],
              document_type: "CREDIT_NOTE",
              document_number: params[1],
              financial_year: params[2],
              sequence_number: params[3],
              issue_date: new Date().toISOString(),
              currency: "INR",
              taxable_amount_paise: params[4],
              cgst_paise: params[5],
              sgst_paise: params[6],
              igst_paise: params[7],
              total_tax_paise: params[8],
              total_amount_paise: params[9],
              place_of_supply: params[10],
              recipient_name: params[11],
              recipient_email: params[12],
              recipient_phone: params[13],
              financial_snapshot: params[14],
              metadata: params[15],
            };
            documentsStore.push(doc);
            return { rows: [doc] };
          }
          return { rows: [] };
        }),
      };

      const creditNote = await getOrCreateCreditNote(
        "bkg-uuid-1",
        280000, // 50% refund
        "Guest requested cancellation before cutoff",
        mockClient
      );

      expect(creditNote.document_number).toBe("CN-202627-00001");
      expect(creditNote.total_amount_paise).toBe(280000);
      expect(creditNote.cgst_paise).toBe(15000); // 50% of 30000
      expect(creditNote.sgst_paise).toBe(15000);
    });
  });

  // 5. PDF Generation & Magic Bytes
  describe("Binary PDF Generation (pdf-lib)", () => {
    it("renders valid PDF document starting with %PDF- header", async () => {
      const mockDoc: TaxDocumentRecord = {
        id: "doc-test-1",
        booking_id: "bkg-test-1",
        document_type: "TAX_INVOICE",
        document_number: "INV-202627-00001",
        financial_year: "2026-27",
        sequence_number: 1,
        issue_date: "2026-11-16T12:00:00Z",
        currency: "INR",
        taxable_amount_paise: 500000,
        cgst_paise: 30000,
        sgst_paise: 30000,
        igst_paise: 0,
        total_tax_paise: 60000,
        total_amount_paise: 560000,
        place_of_supply: "Karnataka",
        recipient_name: "Aditi Roy",
        recipient_email: "aditi@example.com",
        recipient_phone: "+91 98765 43210",
        financial_snapshot: {
          room_tariff_paise: 500000,
          room_gst_paise: 60000,
          total_payable_paise: 560000,
          room_gst_rate_percent: 12,
        },
      };

      // Mock DB pool query for booking details
      vi.spyOn(dbModule, "getDbPool").mockReturnValue({
        query: vi.fn(async () => ({
          rows: [
            {
              id: "bkg-test-1",
              booking_ref: "PAY-2026-8800",
              property_title: "Coffee Plantation Estate",
              property_address: "Estate Road 4",
              property_city: "Chikmagalur",
              property_state: "Karnataka",
              check_in: "2026-12-10",
              check_out: "2026-12-12",
              nights: 2,
              guests: 2,
              payment_id: "pay_test_890123",
            },
          ],
        })),
      } as any);

      const pdfBytes = await generateTaxDocumentPdf(mockDoc);
      expect(pdfBytes).toBeInstanceOf(Uint8Array);
      expect(pdfBytes.length).toBeGreaterThan(100);

      // Verify PDF magic bytes '%PDF-'
      const header = Buffer.from(pdfBytes.slice(0, 5)).toString("utf-8");
      expect(header).toBe("%PDF-");
    });
  });

  // 6. IDOR Authorization
  describe("Strict IDOR Authorization", () => {
    it("allows booking guest to access invoice", async () => {
      vi.spyOn(dbModule, "getDbPool").mockReturnValue({
        query: vi.fn(async () => ({
          rows: [{ guest_id: "guest-123", user_id: "guest-123", owner_id: "host-456", host_id: "host-456" }],
        })),
      } as any);

      const doc: any = { booking_id: "bkg-1" };
      const authorized = await authorizeTaxDocumentAccess(doc, { id: "guest-123", role: "guest" });
      expect(authorized).toBe(true);
    });

    it("allows property host to access invoice", async () => {
      vi.spyOn(dbModule, "getDbPool").mockReturnValue({
        query: vi.fn(async () => ({
          rows: [{ guest_id: "guest-123", user_id: "guest-123", owner_id: "host-456", host_id: "host-456" }],
        })),
      } as any);

      const doc: any = { booking_id: "bkg-1" };
      const authorized = await authorizeTaxDocumentAccess(doc, { id: "host-456", role: "host" });
      expect(authorized).toBe(true);
    });

    it("allows finance admin to access any invoice", async () => {
      const doc: any = { booking_id: "bkg-1" };
      const authorized = await authorizeTaxDocumentAccess(doc, { id: "admin-789", role: "FINANCE" });
      expect(authorized).toBe(true);
    });

    it("rejects unauthorized third-party user with false", async () => {
      vi.spyOn(dbModule, "getDbPool").mockReturnValue({
        query: vi.fn(async () => ({
          rows: [{ guest_id: "guest-123", user_id: "guest-123", owner_id: "host-456", host_id: "host-456" }],
        })),
      } as any);

      const doc: any = { booking_id: "bkg-1" };
      const authorized = await authorizeTaxDocumentAccess(doc, { id: "intruder-999", role: "guest" });
      expect(authorized).toBe(false);
    });
  });

  // 7. API Routes Verification
  describe("Invoice & Credit Note API Routes", () => {
    it("rejects unauthenticated requests with 401", async () => {
      vi.spyOn(authModule, "getAuthenticatedUser").mockResolvedValue(null);

      const req = new Request("http://localhost:3000/api/bookings/bkg-1/invoice", { method: "GET" }) as any;
      const res = await invoiceRouteHandler(req, { params: Promise.resolve({ id: "bkg-1" }) });
      expect(res.status).toBe(401);
    });

    it("rejects credit note request if reservation is not cancelled with 400", async () => {
      vi.spyOn(authModule, "getAuthenticatedUser").mockResolvedValue({ id: "guest-1", role: "guest" } as any);
      vi.spyOn(dbModule, "getDbPool").mockReturnValue({
        query: vi.fn(async () => ({
          rows: [{ id: "bkg-active", status: "Confirmed", cancelled_at: null }],
        })),
      } as any);

      const req = new Request("http://localhost:3000/api/bookings/bkg-active/credit-note", { method: "GET" }) as any;
      const res = await creditNoteRouteHandler(req, { params: Promise.resolve({ id: "bkg-active" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("only issued for cancelled reservations");
    });
  });
});
