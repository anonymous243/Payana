/**
 * Payana Corporate Netbanking Batch Payout CSV Formatter
 * 
 * Direct bank netbanking bulk disbursement generator for Indian Current Accounts.
 * Zero 3rd-party API dependencies (Works with HDFC Corporate Enet, ICICI CIB, SBI CINB, and Universal CMS).
 */

export interface PayoutRecord {
  id: string; // Payout Reference e.g. "PO-7704"
  bookingRef: string; // Booking Reference e.g. "PAY-2026-9014"
  hostName: string; // Beneficiary Full Name
  bankAccount: string; // Full Bank Account Number e.g. "50100491823901"
  ifsc: string; // 11-character Indian Financial System Code e.g. "SBIN0004102"
  bankName: string; // Bank name e.g. "State Bank of India"
  branchName?: string; // Branch name e.g. "Rishikesh Main"
  amount: number; // In INR e.g. 16728.00
  phone?: string; // Host Mobile for SMS notification
  email?: string; // Host Email for Credit Advice
  checkInTime?: string;
  escrowMaturesAt?: string;
  status: string;
}

export type BankFormat = "universal" | "hdfc" | "icici" | "sbi";
export type TransferMode = "NEFT" | "RTGS" | "IMPS" | "AUTO";

export interface BatchCsvOptions {
  format: BankFormat;
  mode: TransferMode;
  debitAccount?: string; // Corporate Current Account number
  companyName?: string;
}

const DEFAULT_DEBIT_ACCOUNT = "50200084920194"; // ZORVAK Studios LLP Current Account
const DEFAULT_COMPANY_NAME = "ZORVAK STUDIOS LLP - PAYANA";

/**
 * Neutralizes CSV formula injection (DDE / CSV Injection).
 * If a cell value begins with =, +, -, @, \t, or \r, prepends a single quote (')
 * to force spreadsheet software (Excel, LibreOffice, Google Sheets) to interpret
 * the content as a string literal rather than an executable formula or command.
 */
export function sanitizeCsvCell(val: string | number | undefined | null): string {
  if (val === undefined || val === null) return "";
  const raw = String(val);
  const isFormula = /^[=+\-@\t\r]/.test(raw) || /^[=+\-@\t\r]/.test(raw.trim());
  let str = raw.trim();
  if (isFormula) {
    str = "'" + (raw.startsWith("\t") || raw.startsWith("\r") ? raw : str);
  }
  // If string contains comma, quote, or newline/tab, escape quotes and wrap in quotes
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const escapeCsvField = sanitizeCsvCell;

function resolveTransferMode(amount: number, requestedMode: TransferMode): "NEFT" | "RTGS" | "IMPS" {
  if (requestedMode === "AUTO") {
    // RTGS is required for >= 2,00,000 INR; NEFT for < 2,00,000 INR
    return amount >= 200000 ? "RTGS" : "NEFT";
  }
  if (requestedMode === "RTGS" && amount < 200000) {
    // Gracefully downgrade RTGS to NEFT if under 2 Lakhs threshold
    return "NEFT";
  }
  return requestedMode;
}

function formatDateDDMMYYYY(d = new Date()): string {
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

export function generateBatchPayoutCsv(payouts: PayoutRecord[], options: BatchCsvOptions): string {
  const debitAcc = options.debitAccount || DEFAULT_DEBIT_ACCOUNT;
  const company = options.companyName || DEFAULT_COMPANY_NAME;
  const dateStr = formatDateDDMMYYYY();

  if (options.format === "hdfc") {
    // HDFC Bank Enet Corporate Bulk Payment Format
    const headers = [
      "Transaction Type",
      "Beneficiary Code",
      "Beneficiary Account No",
      "Instrument Amount",
      "Beneficiary Name",
      "Drawee Location",
      "Print Location",
      "Bene Address 1",
      "Customer Ref No",
      "Payment Details 1",
      "Debit Account No",
      "IFSC Code",
      "Bene Bank Name",
      "Bene Email",
    ];

    const rows = payouts.map((p) => {
      const mode = resolveTransferMode(p.amount, options.mode);
      return [
        escapeCsvField(mode === "IMPS" ? "IMPS" : mode === "RTGS" ? "RTGS" : "NEFT"),
        escapeCsvField(p.id),
        escapeCsvField(p.bankAccount),
        escapeCsvField(p.amount.toFixed(2)),
        escapeCsvField(p.hostName),
        escapeCsvField("BANGALORE"),
        escapeCsvField("BANGALORE"),
        escapeCsvField(p.bankName),
        escapeCsvField(p.bookingRef),
        escapeCsvField(`PAYANA PAYOUT ${p.bookingRef}`),
        escapeCsvField(debitAcc),
        escapeCsvField(p.ifsc.toUpperCase()),
        escapeCsvField(p.bankName),
        escapeCsvField(p.email || "host@payana.in"),
      ].join(",");
    });

    return [headers.join(","), ...rows].join("\r\n");
  }

  if (options.format === "icici") {
    // ICICI Bank Corporate Internet Banking (CIB) Format
    const headers = [
      "CLIENT CODE",
      "DEBIT ACC NO",
      "VALUE DATE",
      "TXN TYPE",
      "AMOUNT",
      "BENE NAME",
      "BENE ACC NO",
      "BENE IFSC",
      "REMARKS",
    ];

    const rows = payouts.map((p) => {
      const mode = resolveTransferMode(p.amount, options.mode);
      return [
        escapeCsvField("PAYANA"),
        escapeCsvField(debitAcc),
        escapeCsvField(dateStr),
        escapeCsvField(mode),
        escapeCsvField(p.amount.toFixed(2)),
        escapeCsvField(p.hostName),
        escapeCsvField(p.bankAccount),
        escapeCsvField(p.ifsc.toUpperCase()),
        escapeCsvField(`PAYOUT-${p.bookingRef}`),
      ].join(",");
    });

    return [headers.join(","), ...rows].join("\r\n");
  }

  if (options.format === "sbi") {
    // State Bank of India (SBI CINB / CMP) Format
    const headers = [
      "Payment Type",
      "Beneficiary Name",
      "Beneficiary Account Number",
      "Amount",
      "Beneficiary IFSC Code",
      "Debit Account Number",
      "Narration / Remarks",
    ];

    const rows = payouts.map((p) => {
      const mode = resolveTransferMode(p.amount, options.mode);
      return [
        escapeCsvField(mode),
        escapeCsvField(p.hostName),
        escapeCsvField(p.bankAccount),
        escapeCsvField(p.amount.toFixed(2)),
        escapeCsvField(p.ifsc.toUpperCase()),
        escapeCsvField(debitAcc),
        escapeCsvField(`PAYANA ${p.bookingRef}`),
      ].join(",");
    });

    return [headers.join(","), ...rows].join("\r\n");
  }

  // Universal / Standard Indian Corporate Netbanking CSV
  const headers = [
    "Payment Reference",
    "Debit Account Number",
    "Beneficiary Account Number",
    "Beneficiary Name",
    "Beneficiary IFSC",
    "Beneficiary Bank",
    "Amount (INR)",
    "Transfer Mode",
    "Beneficiary Mobile",
    "Beneficiary Email",
    "Payment Remarks / Narration",
    "Entity Name",
    "Value Date",
  ];

  const rows = payouts.map((p) => {
    const mode = resolveTransferMode(p.amount, options.mode);
    return [
      escapeCsvField(p.id),
      escapeCsvField(debitAcc),
      escapeCsvField(p.bankAccount),
      escapeCsvField(p.hostName),
      escapeCsvField(p.ifsc.toUpperCase()),
      escapeCsvField(p.bankName),
      escapeCsvField(p.amount.toFixed(2)),
      escapeCsvField(mode),
      escapeCsvField(p.phone || ""),
      escapeCsvField(p.email || ""),
      escapeCsvField(`PAYANA HOST PAYOUT ${p.bookingRef}`),
      escapeCsvField(company),
      escapeCsvField(dateStr),
    ].join(",");
  });

  return [headers.join(","), ...rows].join("\r\n");
}

