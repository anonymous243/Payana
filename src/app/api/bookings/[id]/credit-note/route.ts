import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getDbPool } from "@/lib/db";
import { createErrorResponse } from "@/lib/errors";
import {
  getOrCreateCreditNote,
  generateTaxDocumentPdf,
  authorizeTaxDocumentAccess,
} from "@/lib/invoices/service";
import { TaxDocumentRecord } from "@/lib/invoices/types";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { error: "Authentication required to access credit note." },
        { status: 401 }
      );
    }

    const { id: bookingId } = await params;
    if (!bookingId) {
      return NextResponse.json(
        { error: "Booking ID is required." },
        { status: 400 }
      );
    }

    const pool = getDbPool();
    // 1. Fetch booking to verify cancellation status
    const bookingRes = await pool.query(
      `SELECT b.*, r.amount as refund_record_amount, r.reason as refund_record_reason
       FROM bookings b
       LEFT JOIN refunds r ON r.booking_id = b.id
       WHERE b.id = $1`,
      [bookingId]
    );

    if (bookingRes.rows.length === 0) {
      return NextResponse.json(
        { error: "Booking not found." },
        { status: 404 }
      );
    }

    const booking = bookingRes.rows[0];
    const isCancelled =
      String(booking.status || "").toLowerCase().includes("cancel") ||
      Boolean(booking.cancelled_at);

    if (!isCancelled) {
      return NextResponse.json(
        { error: "Credit notes are only issued for cancelled reservations." },
        { status: 400 }
      );
    }

    // Determine refund amount
    const refundPaise =
      Math.round(Number(booking.refund_record_amount || 0) * 100) ||
      Math.round(Number(booking.excess_refund_paise || 0)) ||
      Math.round(Number(booking.total_paid || 0) * 100);

    const reason =
      booking.refund_record_reason ||
      booking.refund_reason ||
      "Reservation cancelled per policy";

    // 2. Retrieve or issue Credit Note
    const document: TaxDocumentRecord = await getOrCreateCreditNote(
      bookingId,
      refundPaise,
      reason
    );

    // 3. Strict IDOR Check
    const isAuthorized = await authorizeTaxDocumentAccess(document, {
      id: String(user.id),
      role: user.role,
    });
    if (!isAuthorized) {
      return NextResponse.json(
        { error: "Forbidden: You do not have permission to view this credit note." },
        { status: 403 }
      );
    }

    // 4. Return PDF or JSON
    const url = new URL(req.url);
    const format = url.searchParams.get("format");
    const acceptHeader = req.headers.get("accept") || "";

    if (format === "pdf" || acceptHeader.includes("application/pdf")) {
      const pdfBytes = await generateTaxDocumentPdf(document);
      return new NextResponse(Buffer.from(pdfBytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${document.document_number}.pdf"`,
          "Cache-Control": "private, no-cache, no-store, must-revalidate",
        },
      });
    }

    return NextResponse.json({
      success: true,
      document,
      download_url: `/api/bookings/${bookingId}/credit-note?format=pdf`,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to generate or retrieve credit note.", err);
  }
}
