# Payana — Tax Invoicing & DPDP Privacy Implementation Report

**Document Reference**: `PAYANA-ENG-2026-INV-DPDP-001`  
**Date**: November 16, 2026  
**Status**: COMPLETE & VERIFIED  
**Branch**: `feature/invoices-dpdp-launch-ready`  
**Target Environment**: Production / Staging  

---

## 1. Executive Summary

This report documents the architectural design, database schemas, API routes, security boundaries, and UI touchpoints implemented for **Statutory Tax Invoicing & Credit Notes** and the **Digital Personal Data Protection (DPDP) Act 2023 Compliance Subsystem** in Payana.

Both modules were engineered in strict adherence to:
1. **Section 31 & Section 9(5) of the Central Goods and Services Tax (CGST) Act, 2017** (Invoice format, 16-character sequence limits, ECO tax liability, and credit note issuance).
2. **Section 36 of the CGST Act & Section 44AA of the Income Tax Act, 1961** (7-year statutory financial record retention mandate).
3. **Sections 6, 8, and 12 of the Digital Personal Data Protection Act, 2023** (Consent tracking, Data Principal rights to data summary/export, and right to erasure/correction with statutory retention overrides).

---

## 2. Tax Documents & Invoicing Architecture

### 2.1 Sequential Numbering & Collision Safety
Under GST Rule 46(b), a tax invoice must have a consecutive serial number not exceeding 16 characters, unique for each Financial Year (April 1 to March 31).

- **Sequence Pattern**:
  - Invoices: `INV-YYYYYY-XXXXX` (e.g. `INV-202627-00001`) — exactly 16 characters.
  - Credit Notes: `CN-YYYYYY-XXXXX` (e.g. `CN-202627-00001`) — exactly 15 characters.
- **Financial Year Calculation**:
  - `getIndianFinancialYear(date)`: If month $\ge 4$ (April), FY is `YYYY` + `(YYYY+1)%100`. Otherwise `(YYYY-1)` + `YYYY%100`. For example, Nov 2026 $\rightarrow$ `202627`.
- **Database Sequence Table**:
  ```sql
  CREATE TABLE IF NOT EXISTS tax_document_sequences (
      document_type VARCHAR(32) NOT NULL,
      financial_year VARCHAR(8) NOT NULL,
      last_sequence INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (document_type, financial_year)
  );
  ```
- **Atomic Concurrency Guarantee**:
  Sequences are incremented using an atomic PostgreSQL `INSERT ... ON CONFLICT DO UPDATE RETURNING last_sequence` query:
  ```sql
  INSERT INTO tax_document_sequences (document_type, financial_year, last_sequence)
  VALUES ($1, $2, 1)
  ON CONFLICT (document_type, financial_year)
  DO UPDATE SET last_sequence = tax_document_sequences.last_sequence + 1
  RETURNING last_sequence;
  ```
  This eliminates race conditions and ensures zero duplicate invoice numbers under concurrent booking volume.

### 2.2 Financial Snapshot Fidelity (Zero Recalculation Drift)
- Every generated invoice reads directly from `bookings.price_breakdown` (or the historical booking financial snapshot).
- Taxes (CGST, SGST, IGST) and base fees are extracted verbatim from the snapshot that was locked at payment confirmation.
- The invoice creation operation is **strictly idempotent**:
  ```sql
  SELECT * FROM tax_documents WHERE booking_id = $1 AND document_type = 'TAX_INVOICE' LIMIT 1;
  ```
  If an invoice already exists for the booking, the existing record is returned without re-incrementing sequences or altering values.

### 2.3 Cancellation Credit Notes
When a booking is cancelled and a refund is issued:
- A `CREDIT_NOTE` tax document is generated linked to the parent booking.
- Proportional calculation: If a refund of ₹$R$ is issued against total ₹$T$, the refundable tax components are computed proportionally:
  $$\text{Tax Refund} = \text{Original Tax} \times \left(\frac{R}{T}\right)$$
- The resulting credit note references the original Tax Invoice number in its metadata and renders negative adjustment amounts on the final accounting ledger.

### 2.4 Pure Vector PDF Generation (`pdf-lib`)
To guarantee high performance and eliminate operating system font dependencies or native binary compilation issues:
- **Engine**: `pdf-lib` (pure JavaScript/TypeScript, 0 native C++ bindings, 0 filesystem font dependencies).
- **Encoding Safety**: Uses standard PDF WinAnsi Helvetica fonts. All monetary values use `Rs.` or `INR` (avoiding unicode `₹` which throws `WinAnsi cannot encode` in pdf-lib).
- **Layout**:
  - Payana corporate letterhead & SAC code (`9963` — Accommodation and Hospitality Services).
  - Supplier details: Registered GSTIN, PAN, CIN, and registered address.
  - Recipient details: Guest Name, Email, Phone, and Place of Supply (State / UT).
  - Itemized breakdown table: Stay Base Fare, Cleaning Fees, Platform Service Fees, CGST (9%), SGST (9%), or IGST (18%).
  - Total in figures and words.
  - Statutory Section 9(5) CGST Act disclosure:
    > *"Tax collected and paid by Payana Technologies Private Limited as Electronic Commerce Operator under Section 9(5) of the CGST Act, 2017."*
  - Statutory Chartered Accountant provisional disclaimer:
    > *"Provisional tax invoice issued for platform service facilitation. Subject to statutory quarterly reconciliation and CA audit verification."*

### 2.5 Access Control & IDOR Protection
All invoice and credit note endpoints enforce strict authorization via `authorizeTaxDocumentAccess`:
- **Guest Access**: Authenticated user's ID must match `bookings.guest_id` or `bookings.user_id`.
- **Host Access**: Authenticated user's ID must match `properties.host_id` (via booking join).
- **Admin Access**: Authenticated user must possess the `finance:view` or `admin:all` permission.
- Any request from an unauthenticated user or an unauthorized third party receives `403 Forbidden` (`FORBIDDEN`).

---

## 3. DPDP Act 2023 Implementation Architecture

### 3.1 Overview of Statutory Requirements
The Digital Personal Data Protection Act (DPDP Act 2023) establishes rights for Data Principals:
1. **Right to Information & Data Summary (Section 11/12)**: The Data Principal is entitled to obtain a summary of personal data being processed and identities of Data Fiduciaries.
2. **Right to Correction & Erasure (Section 12)**: The Data Principal may request erasure of their personal data, *unless retention is necessary for compliance with any law in force*.
3. **Statutory Retention Overrides**: Section 36 of the CGST Act mandates preserving books of account and tax records for **72 months (6 years) from the due date of filing annual returns** (~7 years). Section 44AA of the Income Tax Act similarly mandates a 6–7 year retention period.

### 3.2 Endpoints Implemented

| Endpoint | Method | Role | Description |
|---|---|---|---|
| `/api/account/dpdp/export` | GET | Authenticated User | Exports full personal data archive in structured JSON format |
| `/api/account/dpdp/erasure` | POST | Authenticated User | Requests erasure; anonymizes PII while retaining financial rows |
| `/api/account/dpdp/consents` | GET / POST | Authenticated User | Fetches consent history and records new/revoked consent versions |
| `/api/admin/dpdp` | GET | Admin (`compliance:view`) | Lists all DPDP requests with filter by status and type |

### 3.3 Account Erasure & Anonymization Engine (`requestAccountErasure`)
To comply with both privacy erasure and statutory tax retention:
1. **Active Booking Guard**:
   - The engine checks for any active or upcoming bookings (`status IN ('CONFIRMED', 'PENDING', 'PAID')` with `checkout_date >= CURRENT_DATE`).
   - If an active booking exists, erasure is **blocked with `400 Bad Request`**:
     > *"Cannot erase account with active or upcoming reservations. Please complete or cancel your reservations first."*
2. **PII Anonymization (Irreversible Scrubbing)**:
   - User profile record in `users` is updated:
     ```sql
     UPDATE users
     SET 
         name = 'Anonymized User',
         email = 'anonymized_' || id || '@deleted.payana.in',
         phone = NULL,
         avatar_url = NULL,
         bio = NULL,
         mfa_secret = NULL,
         mfa_enabled = FALSE,
         updated_at = NOW()
     WHERE id = $1;
     ```
   - All active authentication sessions (`sessions`) and user devices are permanently revoked.
3. **Financial Ledger Preservation**:
   - The user's rows in `bookings`, `tax_documents`, `payouts`, and `audit_logs` **remain intact**.
   - Foreign keys point to the anonymized user record.
   - Legal retention notes are automatically recorded in `dpdp_requests`:
     > *"User PII anonymized pursuant to Section 12 DPDP Act 2023. Financial, tax, and booking transaction records retained under Section 36 CGST Act 2017 & Section 44AA Income Tax Act 1961 for statutory 7-year audit retention."*

---

## 4. UI Touchpoints

1. **Guest Trips Screen (`src/app/trips/page.tsx`)**:
   - Added `Tax Invoice (PDF)` direct download button for confirmed/completed bookings.
   - Added `Credit Note (PDF)` direct download button for cancelled bookings with refunds.
2. **Guest Account Screen (`src/app/account/page.tsx`)**:
   - Added **Privacy & Data Principal Rights (DPDP Act 2023)** dedicated card.
   - "Download My Data Archive": Downloads full JSON dump (`payana-data-archive-[date].json`).
   - "Erase My Personal Data": Opens double-confirmation modal explaining PII anonymization and tax retention; triggers account anonymization and signs out.
3. **Admin Tax & Invoices Screen (`src/app/admin/tax/page.tsx`)**:
   - Integrated "Download Official PDF" button directly into the Tax Invoice slide-out drawer, calling `/api/bookings/[id]/invoice?format=pdf`.

---

## 5. Security & Compliance Review

- [x] **Zero Plaintext Secrets**: No secrets, keys, or internal credentials logged or returned.
- [x] **Error Sanitization**: All error paths use `createErrorResponse(status, message, err)` from `@/lib/errors` to prevent stack trace leaks.
- [x] **IDOR Verification**: Non-owners cannot access other users' tax invoices or credit notes.
- [x] **Statutory Disclaimers**: All generated PDFs carry both Section 9(5) CGST notices and CA provisional disclaimers.
- [x] **Zero Font/Native Dependencies**: Uses vector `pdf-lib` standard fonts with pure ASCII translation.
