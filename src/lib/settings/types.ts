export interface KycDocRule {
  id: string;
  label: string;
  category: string;
  enabled: boolean;
  required: boolean;
  requiresDocNumber: boolean;
  docNumberLabel: string;
  docNumberPlaceholder: string;
  docNumberLength?: number | null;
  docNumberRegex?: string | null;
  description: string;
}

export const DEFAULT_KYC_DOC_RULES: KycDocRule[] = [
  // Number labels/lengths/patterns for known ids are always taken from lib/kyc/docNumbers.ts.
  {
    id: "aadhaar",
    label: "Aadhaar Card",
    category: "Identity Proof",
    enabled: true,
    required: true,
    requiresDocNumber: true,
    docNumberLabel: "12-digit Aadhaar Number",
    docNumberPlaceholder: "e.g. 2345 6789 0123",
    docNumberLength: 12,
    docNumberRegex: "^[2-9][0-9]{11}$",
    description: "Government photo identity proof of the host.",
  },
  {
    id: "pan",
    label: "PAN Card",
    category: "Tax Compliance",
    enabled: true,
    required: true,
    requiresDocNumber: true,
    docNumberLabel: "10-character PAN",
    docNumberPlaceholder: "e.g. ABCPK1234F",
    docNumberLength: 10,
    docNumberRegex: "^[A-Z]{5}[0-9]{4}[A-Z]$",
    description: "Income tax PAN of the host.",
  },
  {
    id: "passport",
    label: "Indian Passport",
    category: "Identity Proof",
    enabled: true,
    required: false,
    requiresDocNumber: true,
    docNumberLabel: "8-character Passport Number",
    docNumberPlaceholder: "e.g. K1234567",
    docNumberLength: 8,
    docNumberRegex: "^[A-Z][0-9]{7}$",
    description: "Optional additional identity proof.",
  },
  {
    id: "voter_id",
    label: "Voter ID (EPIC)",
    category: "Identity Proof",
    enabled: true,
    required: false,
    requiresDocNumber: true,
    docNumberLabel: "10-character EPIC Number",
    docNumberPlaceholder: "e.g. ABC1234567",
    docNumberLength: 10,
    docNumberRegex: "^[A-Z]{3}[0-9]{7}$",
    description: "Optional additional identity proof.",
  },
  {
    id: "driving_licence",
    label: "Driving Licence",
    category: "Identity Proof",
    enabled: true,
    required: false,
    requiresDocNumber: true,
    docNumberLabel: "15-character Driving Licence Number",
    docNumberPlaceholder: "e.g. KA01 20190012345",
    docNumberLength: 15,
    docNumberRegex: "^[A-Z]{2}[0-9]{2}[0-9A-Z]{11}$",
    description: "Optional additional identity proof.",
  },
  {
    id: "property_deed",
    label: "Property Title Deed / Sale Deed / Khata Extract",
    category: "Property Ownership",
    enabled: false,
    required: false,
    requiresDocNumber: true,
    docNumberLabel: "Survey / Khata / Property Registration Number",
    docNumberPlaceholder: "e.g. SY-481/2 or KHATA-9102",
    docNumberLength: null,
    docNumberRegex: null,
    description: "Proof of ownership or legal power of attorney to lease for hospitality.",
  },
  {
    id: "electricity_bill",
    label: "Utility Bill (Electricity / Water / Property Tax)",
    category: "Premise Verification",
    enabled: false,
    required: false,
    requiresDocNumber: true,
    docNumberLabel: "Electricity Consumer / RR / Account Number",
    docNumberPlaceholder: "e.g. 10-digit consumer account ID",
    docNumberLength: null,
    docNumberRegex: null,
    description: "Recent bill (last 3 months) confirming operational status and physical address.",
  },
  {
    id: "rental_agreement",
    label: "Lease / Rental Agreement & Landlord NOC",
    category: "Tenant / Operator Clearance",
    enabled: false,
    required: false,
    requiresDocNumber: true,
    docNumberLabel: "Registered Agreement / Stamp Paper Number",
    docNumberPlaceholder: "e.g. REG-2026-XXXX",
    docNumberLength: null,
    docNumberRegex: null,
    description: "Sub-lease authorization from property owner for rental hosting.",
  },
  {
    id: "cancelled_cheque",
    label: "Cancelled Cheque / Bank Passbook Copy",
    category: "Disbursal Settlement",
    enabled: false,
    required: false,
    requiresDocNumber: true,
    docNumberLabel: "Bank Account Number (9 to 18 digits)",
    docNumberPlaceholder: "e.g. 50100491823901",
    docNumberLength: null,
    docNumberRegex: "^[0-9]{9,18}$",
    description: "Verification of beneficiary name and IFSC for instant IMPS / NEFT payouts.",
  },
];

export interface PlatformSettings {
  hostFeeRate: number; // e.g. 4 (%)
  guestFeeRate: number; // e.g. 5 (%)
  gstRate: number; // e.g. 18 (%)
  escrowWindowHours: number; // e.g. 24 (hours)
  minNightlyPriceINR?: number; // Configurable nightly rate bounds (default: 500)
  maxNightlyPriceINR?: number; // Configurable nightly rate bounds (default: 100000)
  broadcastActive: boolean;
  broadcastSeverity: "info" | "warning" | "urgent";
  broadcastMessage: string;
  corporateDebitAccount: string;
  corporateBankIfsc: string;
  supportPhone: string;
  supportEmail: string;
  updatedAt: string;
  updatedBy: string;
  phone_login_enabled?: boolean;
  prices_include_gst?: boolean;
  cleaning_fee_in_gst_tariff?: boolean;
  discounts_affect_gst_slab?: boolean;
  platform_fee_gst_rate_bps?: number;
  tds_194o_rate_bps?: number | null;
  gst_tcs_rate_bps?: number | null;
  tax_settings_confirmed_by_ca?: boolean;
  tax_settings_ca_reference?: {
    ca_name: string;
    confirmation_date: string;
    document_reference: string;
  } | null;
  kyc_doc_rules?: KycDocRule[];
  /**
   * Maintenance mode: when true, no new bookings or payment orders can be created.
   * Payments already in flight still confirm (verify + webhook are never blocked).
   * Changed only through /api/admin/maintenance (settings:manage + step-up), never the
   * general settings save.
   */
  bookings_paused?: boolean;
  bookings_paused_message?: string | null;
  bookings_paused_at?: string | null;
  bookings_paused_by?: string | null;
  /** Subscription renewal dates shown on System Health; changed only via /api/admin/health/renewals. */
  service_renewals?: import("./renewals").ServiceRenewal[];
}

/** Keys that only the dedicated maintenance route may change. */
export const MAINTENANCE_SETTING_KEYS = [
  "bookings_paused",
  "bookings_paused_message",
  "bookings_paused_at",
  "bookings_paused_by",
  "service_renewals",
] as const;
