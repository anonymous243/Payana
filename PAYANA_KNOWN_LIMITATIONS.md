# PAYANA — KNOWN LIMITATIONS & OPERATIONAL BOUNDARIES

**Platform:** Payana Marketplace  
**Version:** 0.1.0-prod  
**Date:** November 19, 2026  

---

## 1. Financial & Payment Boundaries

### 1.1 Test-Mode Payment Gateway Active
- **Current State:** Payment processing is configured with Razorpay Sandbox credentials (`rzp_test_*`) with `LIVE_PAYMENTS_ENABLED=0`.
- **Reasoning:** Live real-money transactions, automatic debit, and live payment captures are intentionally blocked to ensure zero financial exposure prior to formal Chartered Accountant (CA) tax review and legal verification.
- **Path to Activation:** Upon obtaining CA written approval for GST and Section 194-O TDS rules and active Razorpay corporate KYC, live keys (`rzp_live_*`) and `LIVE_PAYMENTS_ENABLED=1` can be activated.

### 1.2 Semi-Automated Corporate Net Banking Payouts
- **Current State:** Host payouts are generated as bank batch CSV files (supporting standard HDFC, ICICI, SBI, and universal formats) adhering to strict Maker-Checker approval and step-up MFA.
- **Reasoning:** Direct autonomous API bank wire transfers (e.g. via RazorpayX) are deliberately disabled to prevent accidental or rogue automated fund drain.
- **Operational Requirement:** The platform finance officer reviews pending payouts in the admin dashboard and executes batch uploads via corporate net banking.

---

## 2. Multilingual & Content Localization

### 2.1 Initial Regional Language Coverage
- **Active Locales:** English (`en` — default), Kannada (`kn`), and Hindi (`hi`).
- **Scaffolded Locales:** Telugu (`te`), Tamil (`ta`), Malayalam (`ml`), and Marathi (`mr`) types, flags, and locale detection structures are established in `src/lib/i18n/config.ts`. Full UI dictionaries for these four regional languages will be authored during subsequent regional rollout phases.
- **Guaranteed Fallback:** Any request for an unpopulated language or key safely defaults to English without blank screens or runtime errors.

### 2.2 User-Generated Content (UGC)
- **Host Listing Content:** Property titles and descriptions support host-provided localized versions stored in `properties.translations` (JSONB).
- **Guest Reviews:** Free-text review comments submitted by guests are displayed in the original language submitted by the author. Automated machine translation is intentionally not executed on reviews to avoid inaccurate or altered sentiment.

### 2.3 English-Language Admin Interfaces
- **Admin Scope:** Internal administrative dashboards, system health metrics, financial settlement summaries, and low-level audit logs are maintained in English.
- **Reasoning:** Standardizes operational records and audit logs for statutory regulatory compliance and technical debugging.

---

## 3. Media & Storage

### 3.1 Cloudflare R2 Credentials Dependency
- **Current State:** When Cloudflare R2 credentials (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`) are present, uploads route directly to S3-compatible R2 storage with public/private bucket separation.
- **Fallback Behavior:** If R2 environment variables are omitted, upload routes fall back to base64 data URIs for non-production development testing.
- **Production Requirement:** Live production deployment must have active Cloudflare R2 buckets (`payana-media` and `payana-private-documents`).

### 3.2 Client-Side Image Compression
- **Current State:** Images are uploaded up to 15MB per file with MIME type validation (JPEG, PNG, WebP, AVIF).
- **Post-Launch Roadmap:** Dynamic on-the-fly thumbnail generation and server-side AVIF/WebP transcoding pipeline will be introduced via Cloudflare Images or edge workers.

---

## 4. Email & Notifications

### 4.1 Resend API Configuration
- **Current State:** When `RESEND_API_KEY` is configured, transactional emails (booking confirmations, cancellation notifications, OTP delivery) are dispatched via Resend.
- **Fallback Behavior:** When `RESEND_API_KEY` is unconfigured, OTPs and notifications fall back to secure server console logging.
- **Production Requirement:** Production deployment must configure valid DNS records (SPF, DKIM, DMARC) for `@payana.in` to ensure inbox delivery.

---

## 5. Summary Matrix of Post-Launch Improvements

| Item | Area | Current Behavior | Target Post-Launch State |
|:---|:---:|:---|:---|
| **Expanded Languages** | i18n | `en`, `kn`, `hi` active; others scaffolded | Populate dictionaries for `te`, `ta`, `ml`, `mr` |
| **Image Optimization** | Media | Client-uploaded formats saved directly to R2 | Automated Edge AVIF/WebP compression |
| **Direct Bank API Payouts** | Finance | Manual corporate batch CSV upload | Optional direct API integration with dual-authorization |
| **SMS Gateway Integration** | Auth | Email OTP with dual-path phone flag ready | Direct integration with Fast2SMS or Gupshup for SMS OTP |

