import { getDbPool, withTransaction } from "../db";
import { TaxDocumentRecord, TaxDocumentType, InvoicePdfData } from "./types";
import { renderTaxInvoicePdf } from "./pdf";

/**
 * Computes Indian Financial Year:
 * April 1 of year Y to March 31 of year Y+1.
 * e.g., Nov 2026 -> "2026-27"; Feb 2027 -> "2026-27"
 */
export function getIndianFinancialYear(date: Date = new Date()): string {
  const month = date.getMonth(); // 0 = Jan, 3 = Apr, 11 = Dec
  const year = date.getFullYear();
  if (month >= 3) {
    // April to December
    return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
  } else {
    // January to March
    return `${year - 1}-${String(year % 100).padStart(2, "0")}`;
  }
}

/**
 * Formats GST-compliant sequential document number (max 16 alphanumeric characters).
 * Example: INV-202627-00001, CN-202627-00001
 */
export function formatDocumentNumber(
  documentType: TaxDocumentType,
  financialYear: string,
  sequenceNumber: number
): string {
  const prefix =
    documentType === "TAX_INVOICE"
      ? "INV"
      : documentType === "CREDIT_NOTE"
      ? "CN"
      : "HST";
  const fyClean = financialYear.replace("-", ""); // e.g. 202627
  const seqPadded = String(sequenceNumber).padStart(5, "0"); // e.g. 00001
  return `${prefix}-${fyClean}-${seqPadded}`;
}

/**
 * Atomically increments and returns the next sequence number for a document type in a financial year.
 */
export async function getNextDocumentSequence(
  client: any,
  documentType: TaxDocumentType,
  financialYear: string
): Promise<number> {
  const res = await client.query(
    `INSERT INTO tax_document_sequences (document_type, financial_year, last_sequence)
     VALUES ($1, $2, 1)
     ON CONFLICT (document_type, financial_year)
     DO UPDATE SET last_sequence = tax_document_sequences.last_sequence + 1
     RETURNING last_sequence`,
    [documentType, financialYear]
  );
  return Number(res.rows[0].last_sequence);
}

/**
 * Retrieves existing Tax Document or issues a fresh sequential one atomically.
 */
export async function getOrCreateTaxInvoice(
  bookingId: string,
  externalClient?: any
): Promise<TaxDocumentRecord> {
  const runner = async (client: any) => {
    // 1. Idempotency Check
    const existing = await client.query(
      `SELECT * FROM tax_documents 
       WHERE booking_id = $1 AND document_type = 'TAX_INVOICE' 
       ORDER BY created_at ASC LIMIT 1`,
      [bookingId]
    );

    if (existing.rows.length > 0) {
      return existing.rows[0] as TaxDocumentRecord;
    }

    // 2. Fetch Booking & Property Details
    const bookingRes = await client.query(
      `SELECT b.*, 
              p.title as property_title, 
              p.street_address as property_address,
              p.city as property_city, 
              p.state as property_state,
              u.full_name as user_full_name,
              u.email as user_email,
              u.phone as user_phone
       FROM bookings b
       LEFT JOIN properties p ON b.property_id = p.id
       LEFT JOIN users u ON b.guest_id = u.id OR b.user_id = u.id
       WHERE b.id = $1`,
      [bookingId]
    );

    if (bookingRes.rows.length === 0) {
      throw new Error(`Booking with ID ${bookingId} not found.`);
    }

    const booking = bookingRes.rows[0];
    const fy = getIndianFinancialYear(new Date(booking.created_at || Date.now()));
    const seq = await getNextDocumentSequence(client, "TAX_INVOICE", fy);
    const documentNumber = formatDocumentNumber("TAX_INVOICE", fy, seq);

    // 3. Extract Immutable Financial Snapshot
    let snapshot: any = {};
    try {
      snapshot =
        typeof booking.price_breakdown === "string"
          ? JSON.parse(booking.price_breakdown)
          : booking.price_breakdown || {};
    } catch {
      snapshot = {};
    }

    const roomTariffPaise =
      Math.round(Number(snapshot.room_tariff_paise)) ||
      Math.round(Number(booking.total_amount || 0) * 100);

    const cleaningFeePaise = Math.round(Number(snapshot.cleaning_fee_paise)) || 0;
    const roomGstPaise = Math.round(Number(snapshot.room_gst_paise)) || 0;
    const guestFeePaise = Math.round(Number(snapshot.guest_fee_paise)) || 0;
    const guestFeeGstPaise = Math.round(Number(snapshot.guest_fee_gst_paise)) || 0;
    
    const totalTaxPaise = roomGstPaise + guestFeeGstPaise;
    const totalAmountPaise =
      Math.round(Number(snapshot.total_payable_paise)) ||
      (roomTariffPaise + cleaningFeePaise + roomGstPaise + guestFeePaise + guestFeeGstPaise);

    // Place of Supply (State)
    const placeOfSupply =
      snapshot.place_of_supply || booking.property_state || "Karnataka";
    const isInterState = placeOfSupply.toLowerCase() !== "karnataka";

    const cgstPaise = isInterState ? 0 : Math.round(totalTaxPaise / 2);
    const sgstPaise = isInterState ? 0 : totalTaxPaise - cgstPaise;
    const igstPaise = isInterState ? totalTaxPaise : 0;

    const recipientName = booking.guest_name || booking.user_full_name || "Verified Guest";
    const recipientEmail = booking.guest_email || booking.user_email || "";
    const recipientPhone = booking.guest_phone || booking.user_phone || "";

    // 4. Insert Tax Document Record
    const insertRes = await client.query(
      `INSERT INTO tax_documents (
         booking_id, document_type, document_number, financial_year, sequence_number,
         issue_date, currency, taxable_amount_paise, cgst_paise, sgst_paise, igst_paise,
         total_tax_paise, total_amount_paise, place_of_supply, recipient_name,
         recipient_email, recipient_phone, financial_snapshot, metadata
       )
       VALUES ($1, 'TAX_INVOICE', $2, $3, $4, NOW(), 'INR', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        bookingId,
        documentNumber,
        fy,
        seq,
        roomTariffPaise + cleaningFeePaise + guestFeePaise,
        cgstPaise,
        sgstPaise,
        igstPaise,
        totalTaxPaise,
        totalAmountPaise,
        placeOfSupply,
        recipientName,
        recipientEmail,
        recipientPhone,
        JSON.stringify(snapshot),
        JSON.stringify({
          booking_ref: booking.booking_ref,
          payment_id: booking.payment_id,
          payment_method: booking.payment_method,
        }),
      ]
    );

    return insertRes.rows[0] as TaxDocumentRecord;
  };

  if (externalClient) {
    return await runner(externalClient);
  }
  return await withTransaction(runner);
}

/**
 * Retrieves existing Credit Note or creates a fresh sequential one for a cancelled reservation.
 */
export async function getOrCreateCreditNote(
  bookingId: string,
  refundPaise: number,
  reason: string,
  externalClient?: any
): Promise<TaxDocumentRecord> {
  const runner = async (client: any) => {
    // 1. Idempotency Check
    const existing = await client.query(
      `SELECT * FROM tax_documents 
       WHERE booking_id = $1 AND document_type = 'CREDIT_NOTE' 
       ORDER BY created_at ASC LIMIT 1`,
      [bookingId]
    );

    if (existing.rows.length > 0) {
      return existing.rows[0] as TaxDocumentRecord;
    }

    // 2. Fetch original tax invoice reference
    const origInvoice = await getOrCreateTaxInvoice(bookingId, client);

    const bookingRes = await client.query(
      `SELECT b.*, p.title as property_title, p.state as property_state
       FROM bookings b
       LEFT JOIN properties p ON b.property_id = p.id
       WHERE b.id = $1`,
      [bookingId]
    );

    const booking = bookingRes.rows[0];
    const fy = getIndianFinancialYear(new Date());
    const seq = await getNextDocumentSequence(client, "CREDIT_NOTE", fy);
    const documentNumber = formatDocumentNumber("CREDIT_NOTE", fy, seq);

    // Compute credit note tax adjustment proportional to refund
    const totalPaid = origInvoice.total_amount_paise || 1;
    const ratio = Math.min(1, Math.max(0, refundPaise / totalPaid));

    const creditTaxablePaise = Math.round(origInvoice.taxable_amount_paise * ratio);
    const creditCgstPaise = Math.round(origInvoice.cgst_paise * ratio);
    const creditSgstPaise = Math.round(origInvoice.sgst_paise * ratio);
    const creditIgstPaise = Math.round(origInvoice.igst_paise * ratio);
    const creditTotalTaxPaise = creditCgstPaise + creditSgstPaise + creditIgstPaise;

    const insertRes = await client.query(
      `INSERT INTO tax_documents (
         booking_id, document_type, document_number, financial_year, sequence_number,
         issue_date, currency, taxable_amount_paise, cgst_paise, sgst_paise, igst_paise,
         total_tax_paise, total_amount_paise, place_of_supply, recipient_name,
         recipient_email, recipient_phone, financial_snapshot, metadata
       )
       VALUES ($1, 'CREDIT_NOTE', $2, $3, $4, NOW(), 'INR', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        bookingId,
        documentNumber,
        fy,
        seq,
        creditTaxablePaise,
        creditCgstPaise,
        creditSgstPaise,
        creditIgstPaise,
        creditTotalTaxPaise,
        refundPaise,
        origInvoice.place_of_supply,
        origInvoice.recipient_name,
        origInvoice.recipient_email,
        origInvoice.recipient_phone,
        origInvoice.financial_snapshot,
        JSON.stringify({
          original_invoice_number: origInvoice.document_number,
          cancellation_reason: reason,
          booking_ref: booking?.booking_ref,
          refund_paise: refundPaise,
        }),
      ]
    );

    return insertRes.rows[0] as TaxDocumentRecord;
  };

  if (externalClient) {
    return await runner(externalClient);
  }
  return await withTransaction(runner);
}

/**
 * Builds the PDF binary for any TaxDocument record.
 */
export async function generateTaxDocumentPdf(
  document: TaxDocumentRecord
): Promise<Uint8Array> {
  const pool = getDbPool();
  const bookingRes = await pool.query(
    `SELECT b.*, 
            p.title as property_title,
            p.street_address as property_address,
            p.city as property_city,
            p.state as property_state
     FROM bookings b
     LEFT JOIN properties p ON b.property_id = p.id
     WHERE b.id = $1`,
    [document.booking_id]
  );

  const booking = bookingRes.rows[0] || {};
  let snapshot: any = {};
  try {
    snapshot =
      typeof document.financial_snapshot === "string"
        ? JSON.parse(document.financial_snapshot)
        : document.financial_snapshot || {};
  } catch {
    snapshot = {};
  }

  const metadata = document.metadata || {};
  const isInterState = (document.igst_paise || 0) > 0;
  const isCreditNote = document.document_type === "CREDIT_NOTE";

  const pdfData: InvoicePdfData = {
    documentType: document.document_type,
    documentNumber: document.document_number,
    financialYear: document.financial_year,
    issueDate: document.issue_date || new Date().toISOString(),
    bookingRef: booking.booking_ref || `PAY-${booking.id?.slice(0, 8)}`,
    placeOfSupply: document.place_of_supply || "Karnataka",
    
    recipientName: document.recipient_name || "Verified Guest",
    recipientEmail: document.recipient_email,
    recipientPhone: document.recipient_phone,

    propertyName: booking.property_title || "Payana Heritage Stay",
    propertyAddress: booking.property_address || "Heritage Enclave",
    city: booking.property_city || "Hampi",
    state: booking.property_state || "Karnataka",
    checkIn: String(booking.check_in || "N/A"),
    checkOut: String(booking.check_out || "N/A"),
    nights: Number(booking.nights) || Number(snapshot.nights) || 1,
    guests: Number(booking.guests) || 2,

    roomTariffPaise: Number(snapshot.room_tariff_paise) || Number(document.taxable_amount_paise) || 0,
    cleaningFeePaise: Number(snapshot.cleaning_fee_paise) || 0,
    roomGstPaise: Number(snapshot.room_gst_paise) || Number(document.total_tax_paise) || 0,
    guestFeePaise: Number(snapshot.guest_fee_paise) || 0,
    guestFeeGstPaise: Number(snapshot.guest_fee_gst_paise) || 0,
    totalAmountPaise: Number(document.total_amount_paise),

    isInterState,
    cgstPaise: Number(document.cgst_paise) || 0,
    sgstPaise: Number(document.sgst_paise) || 0,
    igstPaise: Number(document.igst_paise) || 0,
    gstRatePercent: Number(snapshot.room_gst_rate_percent) || 12,

    paymentId: booking.payment_id || metadata.payment_id || "rzp_test_simulated_hold",
    paymentMethod: booking.payment_method || "UPI",
    isSimulatedPayment: true, // Safety: strictly labeled in test/simulation

    originalInvoiceNumber: metadata.original_invoice_number,
    cancellationReason: metadata.cancellation_reason,
    refundAmountPaise: isCreditNote ? Number(document.total_amount_paise) : undefined,
    isSimulatedRefund: isCreditNote,
  };

  return await renderTaxInvoicePdf(pdfData);
}

/**
 * Enforces strict IDOR and authorization on document access.
 */
export async function authorizeTaxDocumentAccess(
  document: TaxDocumentRecord,
  user: { id: string; role?: string }
): Promise<boolean> {
  if (!user || !user.id) return false;

  const role = (user.role || "").toUpperCase();
  // Admins with finance or operations clearance
  if (["SUPER_ADMIN", "ADMIN", "FINANCE", "OPS", "SUPPORT"].includes(role)) {
    return true;
  }

  // Check if user is the booking's guest or the property's host
  const pool = getDbPool();
  const res = await pool.query(
    `SELECT b.guest_id, b.user_id, p.owner_id, p.host_id
     FROM bookings b
     LEFT JOIN properties p ON b.property_id = p.id
     WHERE b.id = $1`,
    [document.booking_id]
  );

  if (res.rows.length === 0) return false;
  const row = res.rows[0];

  const isGuest =
    String(row.guest_id) === String(user.id) ||
    String(row.user_id) === String(user.id);
  const isHost =
    String(row.owner_id) === String(user.id) ||
    String(row.host_id) === String(user.id);

  return isGuest || isHost;
}
