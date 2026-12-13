import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { InvoicePdfData } from "./types";

/**
 * Formats integer paise into Indian currency string: e.g. 250000 paise -> "Rs. 2,500.00"
 */
function formatPaiseToINR(paise: number): string {
  const rupees = (Math.abs(paise) / 100).toFixed(2);
  const [intPart, decPart] = rupees.split(".");
  
  // Indian numbering regex
  let lastThree = intPart.substring(intPart.length - 3);
  const otherNumbers = intPart.substring(0, intPart.length - 3);
  if (otherNumbers !== "") {
    lastThree = "," + lastThree;
  }
  const formattedInt = otherNumbers.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + lastThree;
  const prefix = paise < 0 ? "-Rs. " : "Rs. ";
  return `${prefix}${formattedInt}.${decPart}`;
}

export async function renderTaxInvoicePdf(data: InvoicePdfData): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // Standard A4 points
  const { width, height } = page.getSize();

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  // Palette
  const brandDark = rgb(0.047, 0.169, 0.141);     // #0C2B24
  const brandGold = rgb(0.831, 0.639, 0.349);     // #D4A359
  const textDark = rgb(0.12, 0.18, 0.16);         // #1F2E29
  const textMuted = rgb(0.38, 0.45, 0.42);        // #61736B
  const borderLight = rgb(0.88, 0.90, 0.89);      // #E0E5E3
  const tableBg = rgb(0.97, 0.98, 0.97);          // #F7F9F8
  const warningRed = rgb(0.72, 0.15, 0.15);       // #B91C1C

  let y = height - 40;

  // 1. TOP HEADER DECORATION
  page.drawRectangle({
    x: 36,
    y: y - 2,
    width: width - 72,
    height: 3,
    color: brandDark,
  });
  y -= 25;

  // 2. COMPANY & BRAND EMBLEM
  page.drawText("PAYANA", {
    x: 36,
    y,
    size: 20,
    font: fontBold,
    color: brandDark,
  });

  page.drawText("E-COMMERCE HOSPITALITY OPERATOR", {
    x: 130,
    y: y + 3,
    size: 7.5,
    font: fontBold,
    color: brandGold,
  });

  // Document Title Pill (Top Right)
  const isCreditNote = data.documentType === "CREDIT_NOTE";
  const docTitle = isCreditNote
    ? "TAX CREDIT NOTE [SEC 34 CGST ACT]"
    : "TAX INVOICE [SEC 9(5) CGST ACT]";

  page.drawText(docTitle, {
    x: width - 36 - fontBold.widthOfTextAtSize(docTitle, 10),
    y: y + 2,
    size: 10,
    font: fontBold,
    color: isCreditNote ? warningRed : brandDark,
  });

  y -= 14;
  page.drawText("Payana Travel Technologies & ZORVAK Studios LLP", {
    x: 36,
    y,
    size: 8,
    font: fontRegular,
    color: textMuted,
  });

  const docNumText = `${isCreditNote ? "Credit Note No:" : "Invoice No:"} ${data.documentNumber}`;
  page.drawText(docNumText, {
    x: width - 36 - fontBold.widthOfTextAtSize(docNumText, 9),
    y,
    size: 9,
    font: fontBold,
    color: textDark,
  });

  y -= 12;
  page.drawText("Gangawati, Koppal District, Karnataka 583227 | support@payana.in", {
    x: 36,
    y,
    size: 7.5,
    font: fontRegular,
    color: textMuted,
  });

  const dateText = `Date of Issue: ${data.issueDate.slice(0, 10)}`;
  page.drawText(dateText, {
    x: width - 36 - fontRegular.widthOfTextAtSize(dateText, 8),
    y,
    size: 8,
    font: fontRegular,
    color: textMuted,
  });

  y -= 18;
  page.drawLine({
    start: { x: 36, y },
    end: { x: width - 36, y },
    thickness: 0.75,
    color: borderLight,
  });

  y -= 20;

  // 3. TWO-COLUMN METADATA BOX (Recipient & Stay Details)
  const boxTop = y;
  const colWidth = (width - 72 - 16) / 2;

  // Left Column: Bill To / Recipient
  page.drawText("RECIPIENT (GUEST DETAILS)", {
    x: 36,
    y,
    size: 8,
    font: fontBold,
    color: brandGold,
  });
  y -= 14;
  page.drawText(data.recipientName || "Verified Guest", {
    x: 36,
    y,
    size: 10,
    font: fontBold,
    color: textDark,
  });
  y -= 12;
  if (data.recipientEmail) {
    page.drawText(`Email: ${data.recipientEmail}`, {
      x: 36,
      y,
      size: 8,
      font: fontRegular,
      color: textMuted,
    });
    y -= 11;
  }
  if (data.recipientPhone) {
    page.drawText(`Phone: ${data.recipientPhone}`, {
      x: 36,
      y,
      size: 8,
      font: fontRegular,
      color: textMuted,
    });
    y -= 11;
  }
  page.drawText(`Place of Supply: ${data.placeOfSupply || "Karnataka (State Code 29)"}`, {
    x: 36,
    y,
    size: 8,
    font: fontRegular,
    color: textDark,
  });

  // Right Column: Stay Information
  let rightY = boxTop;
  const rightX = 36 + colWidth + 16;
  page.drawText("RESERVATION & PROPERTY DETAILS", {
    x: rightX,
    y: rightY,
    size: 8,
    font: fontBold,
    color: brandGold,
  });
  rightY -= 14;
  page.drawText(data.propertyName, {
    x: rightX,
    y: rightY,
    size: 9.5,
    font: fontBold,
    color: textDark,
  });
  rightY -= 12;
  page.drawText(`Location: ${data.city}, ${data.state}`, {
    x: rightX,
    y: rightY,
    size: 8,
    font: fontRegular,
    color: textMuted,
  });
  rightY -= 11;
  page.drawText(`Booking Ref: ${data.bookingRef}`, {
    x: rightX,
    y: rightY,
    size: 8,
    font: fontBold,
    color: brandDark,
  });
  rightY -= 11;
  page.drawText(`Duration: ${data.checkIn} to ${data.checkOut} (${data.nights} Nights, ${data.guests} Guests)`, {
    x: rightX,
    y: rightY,
    size: 8,
    font: fontRegular,
    color: textDark,
  });

  y = Math.min(y, rightY) - 18;

  // If Credit Note: Render Original Reference Alert
  if (isCreditNote && data.originalInvoiceNumber) {
    page.drawRectangle({
      x: 36,
      y: y - 26,
      width: width - 72,
      height: 28,
      color: rgb(0.99, 0.95, 0.95),
      borderColor: warningRed,
      borderWidth: 0.75,
    });
    page.drawText(`ORIGINAL TAX INVOICE REFERENCE: ${data.originalInvoiceNumber}`, {
      x: 44,
      y: y - 12,
      size: 8,
      font: fontBold,
      color: warningRed,
    });
    page.drawText(`Reason: ${data.cancellationReason || "Guest-initiated trip cancellation per stated policy"}`, {
      x: 44,
      y: y - 22,
      size: 7.5,
      font: fontRegular,
      color: textMuted,
    });
    y -= 36;
  }

  // 4. ITEMIZATION TABLE
  page.drawRectangle({
    x: 36,
    y: y - 18,
    width: width - 72,
    height: 20,
    color: tableBg,
  });

  // Table Headers
  page.drawText("ITEM DESCRIPTION", { x: 44, y: y - 12, size: 8, font: fontBold, color: brandDark });
  page.drawText("SAC", { x: 260, y: y - 12, size: 8, font: fontBold, color: brandDark });
  page.drawText("TAXABLE VALUE", { x: 330, y: y - 12, size: 8, font: fontBold, color: brandDark });
  page.drawText("GST RATE", { x: 430, y: y - 12, size: 8, font: fontBold, color: brandDark });
  page.drawText("AMOUNT (INR)", { x: 505, y: y - 12, size: 8, font: fontBold, color: brandDark });

  y -= 28;

  // Table Rows Helper
  const drawTableRow = (desc: string, sac: string, taxablePaise: number, rateStr: string, totalPaise: number) => {
    page.drawText(desc, { x: 44, y, size: 8, font: fontRegular, color: textDark });
    page.drawText(sac, { x: 260, y, size: 8, font: fontRegular, color: textMuted });
    page.drawText(formatPaiseToINR(taxablePaise), { x: 330, y, size: 8, font: fontRegular, color: textDark });
    page.drawText(rateStr, { x: 430, y, size: 8, font: fontRegular, color: textMuted });
    const totStr = formatPaiseToINR(totalPaise);
    page.drawText(totStr, { x: width - 36 - fontBold.widthOfTextAtSize(totStr, 8) - 8, y, size: 8, font: fontBold, color: textDark });
    
    y -= 14;
    page.drawLine({ start: { x: 36, y: y + 6 }, end: { x: width - 36, y: y + 6 }, thickness: 0.5, color: borderLight });
    y -= 4;
  };

  // Row 1: Room Tariff
  const roomTaxablePaise = data.roomTariffPaise;
  const roomTotalPaise = roomTaxablePaise + data.roomGstPaise;
  drawTableRow(
    `Accommodation (${data.nights} Night${data.nights > 1 ? "s" : ""})`,
    "9963",
    roomTaxablePaise,
    `${data.gstRatePercent}% GST`,
    roomTotalPaise
  );

  // Row 2: Cleaning Fee (if any)
  if (data.cleaningFeePaise > 0) {
    drawTableRow("Host Cleaning & Preparation Fee", "9963", data.cleaningFeePaise, "Exempt/Inc.", data.cleaningFeePaise);
  }

  // Row 3: Platform Convenience Fee
  if (data.guestFeePaise > 0) {
    const feeGst = data.guestFeeGstPaise;
    drawTableRow("Platform Convenience Fee", "9983", data.guestFeePaise, "18% GST", data.guestFeePaise + feeGst);
  }

  // Row 4: Credit Note adjustment (if Credit Note)
  if (isCreditNote && data.refundAmountPaise) {
    drawTableRow("Less: Cancellation Retained Charge", "9997", -(data.totalAmountPaise - data.refundAmountPaise), "-", -(data.totalAmountPaise - data.refundAmountPaise));
  }

  y -= 8;

  // 5. TOTALS & TAX BREAKDOWN BOX
  const totalsY = y;
  const totalsWidth = 240;
  const totalsX = width - 36 - totalsWidth;

  page.drawRectangle({
    x: totalsX,
    y: totalsY - 76,
    width: totalsWidth,
    height: 76,
    color: tableBg,
    borderColor: borderLight,
    borderWidth: 0.75,
  });

  let ty = totalsY - 14;
  const drawTotalLine = (label: string, valueStr: string, isGrand = false) => {
    page.drawText(label, { x: totalsX + 12, y: ty, size: isGrand ? 9 : 8, font: isGrand ? fontBold : fontRegular, color: isGrand ? brandDark : textMuted });
    page.drawText(valueStr, { x: totalsX + totalsWidth - (isGrand ? fontBold.widthOfTextAtSize(valueStr, 9) : fontRegular.widthOfTextAtSize(valueStr, 8)) - 12, y: ty, size: isGrand ? 9 : 8, font: isGrand ? fontBold : fontRegular, color: isGrand ? brandDark : textDark });
    ty -= 14;
  };

  if (data.isInterState) {
    drawTotalLine("Integrated GST (IGST):", formatPaiseToINR(data.igstPaise));
  } else {
    drawTotalLine("Central GST (CGST):", formatPaiseToINR(data.cgstPaise));
    drawTotalLine("State GST (SGST):", formatPaiseToINR(data.sgstPaise));
  }

  const finalAmount = isCreditNote && data.refundAmountPaise ? data.refundAmountPaise : data.totalAmountPaise;
  const finalLabel = isCreditNote ? "TOTAL REFUND CREDIT:" : "TOTAL INVOICE VALUE:";
  drawTotalLine(finalLabel, formatPaiseToINR(finalAmount), true);

  // Left of Totals: Payment Verification Reference
  let payY = totalsY - 14;
  page.drawText("PAYMENT & SETTLEMENT VERIFICATION", { x: 36, y: payY, size: 7.5, font: fontBold, color: brandGold });
  payY -= 12;
  page.drawText(`Payment Gateway: Razorpay (India)`, { x: 36, y: payY, size: 7.5, font: fontRegular, color: textDark });
  payY -= 11;
  const pId = data.paymentId || "rzp_test_simulated_hold";
  page.drawText(`Gateway Payment ID: ${pId}`, { x: 36, y: payY, size: 7.5, font: fontRegular, color: textMuted });
  payY -= 11;
  if (data.isSimulatedPayment || data.isSimulatedRefund) {
    page.drawText("[SIMULATED SANDBOX TRANSACTION - NO LIVE MONEY DISBURSED]", {
      x: 36,
      y: payY,
      size: 7,
      font: fontBold,
      color: warningRed,
    });
  }

  y = totalsY - 95;

  // 6. STATUTORY LEGAL DECLARATION
  page.drawRectangle({
    x: 36,
    y: y - 56,
    width: width - 72,
    height: 56,
    color: rgb(0.98, 0.98, 0.98),
    borderColor: borderLight,
    borderWidth: 0.5,
  });

  let legY = y - 12;
  page.drawText("STATUTORY E-COMMERCE OPERATOR DECLARATION (SECTION 9(5) CGST ACT 2017):", {
    x: 44,
    y: legY,
    size: 7,
    font: fontBold,
    color: brandDark,
  });
  legY -= 10;
  const disclaimer1 = "This tax document is issued by Payana Travel Technologies & ZORVAK Studios LLP as an Electronic Commerce Operator";
  const disclaimer2 = "under Section 9(5) of the Central Goods and Services Tax Act, 2017. Payana is legally responsible for collection and remittance";
  const disclaimer3 = "of GST on accommodation services supplied through its platform by unregistered host partners. All amounts in Indian Rupees (INR).";
  page.drawText(disclaimer1, { x: 44, y: legY, size: 6.5, font: fontRegular, color: textMuted });
  legY -= 9;
  page.drawText(disclaimer2, { x: 44, y: legY, size: 6.5, font: fontRegular, color: textMuted });
  legY -= 9;
  page.drawText(disclaimer3, { x: 44, y: legY, size: 6.5, font: fontRegular, color: textMuted });

  // 7. FOOTER
  page.drawText("This is an electronically generated document requiring no physical signature. | Payana Hospitality Cloud", {
    x: 36,
    y: 28,
    size: 6.5,
    font: fontOblique,
    color: textMuted,
  });

  return await pdfDoc.save();
}
