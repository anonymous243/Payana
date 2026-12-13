import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createErrorResponse } from "@/lib/errors";
import {
  getOrCreateTaxInvoice,
  generateTaxDocumentPdf,
  authorizeTaxDocumentAccess,
} from "@/lib/invoices/service";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { error: "Authentication required to access tax invoice." },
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

    // Retrieve or issue the Tax Invoice
    const document = await getOrCreateTaxInvoice(bookingId);

    // Strict IDOR Check
    const isAuthorized = await authorizeTaxDocumentAccess(document, {
      id: String(user.id),
      role: user.role,
    });
    if (!isAuthorized) {
      return NextResponse.json(
        { error: "Forbidden: You do not have permission to view this tax invoice." },
        { status: 403 }
      );
    }

    // Check requested format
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
      download_url: `/api/bookings/${bookingId}/invoice?format=pdf`,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to generate or retrieve tax invoice.", err);
  }
}
