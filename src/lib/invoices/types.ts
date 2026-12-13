export type TaxDocumentType = "TAX_INVOICE" | "CREDIT_NOTE" | "HOST_SETTLEMENT";

export interface TaxDocumentRecord {
  id: string;
  booking_id: string;
  document_type: TaxDocumentType;
  document_number: string;
  financial_year: string;
  sequence_number: number;
  issue_date: string;
  currency: string;
  taxable_amount_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  total_tax_paise: number;
  total_amount_paise: number;
  place_of_supply: string;
  recipient_name: string;
  recipient_email: string;
  recipient_phone: string;
  financial_snapshot: any;
  pdf_hash?: string;
  metadata?: any;
  created_at?: string;
}

export interface InvoicePdfData {
  documentType: TaxDocumentType;
  documentNumber: string;
  financialYear: string;
  issueDate: string;
  bookingRef: string;
  placeOfSupply: string;
  
  // Recipient (Guest or Host)
  recipientName: string;
  recipientEmail?: string;
  recipientPhone?: string;
  
  // Stay Details
  propertyName: string;
  propertyAddress: string;
  city: string;
  state: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  
  // Financials (in paise)
  roomTariffPaise: number;
  cleaningFeePaise: number;
  roomGstPaise: number;
  guestFeePaise: number;
  guestFeeGstPaise: number;
  totalAmountPaise: number;
  
  // Tax breakdown
  isInterState: boolean;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  gstRatePercent: number;
  
  // Payment / Refund references
  paymentId?: string;
  paymentMethod?: string;
  isSimulatedPayment?: boolean;
  
  // Credit Note specific
  originalInvoiceNumber?: string;
  cancellationReason?: string;
  refundAmountPaise?: number;
  isSimulatedRefund?: boolean;
}
