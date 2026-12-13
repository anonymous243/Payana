# PAYANA — PRODUCTION RELEASE CHECKLIST

**Platform:** Payana Marketplace  
**Version:** 0.1.0-prod  
**Target Environments:** Staging (Railway Preview) & Production (Railway Dedicated)  
**Date:** November 19, 2026  

---

## 1. Pre-Deployment Configuration Gate

### 1.1 Environment Variables Audit
Ensure all variables from `.env.example` are populated in the deployment platform (e.g. Railway Variables):

- [ ] `DATABASE_URL`: Production PostgreSQL connection string (least-privilege `payana_app` role, SSL mode enabled).
- [ ] `SESSION_SECRET`: Minimum 64-character hex string generated via `openssl rand -hex 32`.
- [ ] `OTP_HMAC_KEY`: Minimum 64-character hex string generated via `openssl rand -hex 32`.
- [ ] `MFA_ENCRYPTION_KEY`: Exactly 32 bytes base64 generated via `openssl rand -base64 32`.
- [ ] `PII_ENCRYPTION_KEY`: Exactly 32 bytes base64 (must **not** match `MFA_ENCRYPTION_KEY` or `SESSION_SECRET`).
- [ ] `HASH_SALT`: 16+ character salt string for anonymizing IP addresses and audit entries.
- [ ] `CRON_SECRET`: 32+ character bearer secret used by background cron tasks.
- [ ] `SUPER_ADMIN_EMAILS`: Comma-separated platform admin emails (e.g., `admin@payana.in`).
- [ ] `NEXT_PUBLIC_APP_URL`: Canonical domain (`https://payana.in` for prod, `https://staging.payana.in` for staging).
- [ ] `RAZORPAY_KEY_ID`: Sandbox key (`rzp_test_*`) for Staging; Production key (`rzp_live_*`) for Live.
- [ ] `NEXT_PUBLIC_RAZORPAY_KEY_ID`: Matching client-side key.
- [ ] `RAZORPAY_KEY_SECRET`: Razorpay API secret.
- [ ] `RAZORPAY_WEBHOOK_SECRET`: Secret configured in Razorpay Webhook dashboard for `https://<domain>/api/payments/webhook`.
- [ ] `LIVE_PAYMENTS_ENABLED`: Set to `"0"` until formal CA signoff and legal approval. Set to `"1"` only when authorizing live real-money capture.
- [ ] `R2_ACCOUNT_ID`: Cloudflare R2 Account ID.
- [ ] `R2_ACCESS_KEY_ID`: Cloudflare R2 Access Key ID.
- [ ] `R2_SECRET_ACCESS_KEY`: Cloudflare R2 Secret Access Key.
- [ ] `R2_BUCKET_NAME`: Public listing photos bucket (`payana-media`).
- [ ] `R2_PUBLIC_URL`: CDN URL for public photos (`https://media.payana.in`).
- [ ] `R2_PRIVATE_BUCKET_NAME`: Private documents bucket (`payana-private-documents`).
- [ ] `RESEND_API_KEY`: API key for transactional emails.
- [ ] `RESEND_FROM_EMAIL`: Verified sender address (`Payana <confirmations@payana.in>`).

---

## 2. Database Migration & Initialization

- [ ] **Run Migrations:**
  ```bash
  npm run migrate
  ```
  *Ensure `All migrations finished successfully` is logged.*
- [ ] **Verify Schema Migration Status:**
  ```sql
  SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC;
  ```
- [ ] **Seed Initial Super Admin (One-time):**
  ```bash
  node --experimental-strip-types scripts/seed-super-admin.ts
  ```
- [ ] **Enroll Super Admin TOTP MFA:**
  ```bash
  node --experimental-strip-types scripts/enroll-admin-mfa.ts
  ```
- [ ] **Verify DB Connection & Health:**
  Visit `/api/health/db` and confirm `{ status: "ok", latencyMs: <number> }`.

---

## 3. Staging Deployment & Functional Smoke Tests

- [ ] **1. Public Storefront:**
  - Verify homepage loads with search bar, filters, and stay cards.
  - Switch language to Kannada (`kn`) and Hindi (`hi`). Verify scripts render correctly and no UI overflows occur.
- [ ] **2. Guest Authentication:**
  - Request OTP with email and test phone number.
  - Verify OTP code delivery or console log in staging mode.
  - Complete sign-in and confirm session cookie (`payana_session`) is set with `HttpOnly; Secure; SameSite=Lax`.
- [ ] **3. Stay Details & Quote:**
  - Open stay detail page (`/stays/[id]`).
  - Select valid dates and verify instant quote breakdown (room tariff, cleaning fee, GST slabs, total).
- [ ] **4. Test Booking Flow:**
  - Complete test booking with simulated Razorpay payment.
  - Verify booking confirmation page displays booking reference (`PYN-XXXXXX`).
  - Verify booking row exists in `bookings` table with `status = 'CONFIRMED'`.
  - Verify immutable price snapshot is saved.
- [ ] **5. Invoices & Tax Documents:**
  - Download guest tax invoice (`GET /api/bookings/[id]/invoice`).
  - Verify PDF generation, sequence number (`INV-2026-...`), GST breakdown, and tamper-proof hash.
- [ ] **6. Cancellation & Refund Lifecycle:**
  - Request cancellation preview (`POST /api/bookings/[id]/cancel-preview`).
  - Confirm cancellation terms match property cancellation policy snapshot.
  - Submit cancellation request (`POST /api/bookings/[id]/cancel`).
  - Confirm booking status updates to `CANCELLED`, inventory is released, and refund row is scheduled as `PENDING`.
- [ ] **7. DPDP Compliance Smoke Test:**
  - Request data export from account settings (`/api/account/dpdp/export`).
  - Confirm JSON download contains profile, bookings, and consent logs.
- [ ] **8. Host Onboarding Smoke Test:**
  - Access `/host/onboard` and submit listing draft.
  - Upload listing photo and KYC identity document.
  - Verify listing photo routes to public bucket and KYC routes to private bucket.
- [ ] **9. Admin Access & IDOR Defense:**
  - Attempt accessing `/admin` as guest; verify 401/403 redirection.
  - Login as admin with step-up MFA.
  - Verify property moderation, booking inspection, and audit logs.

---

## 4. Live Production Activation Gate (Payments & Legal)

Do NOT execute this section without explicit written authorization:

- [ ] **Chartered Accountant (CA) Sign-off:**
  - Written confirmation that GST slabs (0%, 5%, 12%, 18%) and SAC code mapping comply with current Indian GST laws for homestays and commercial hospitality.
  - Confirmation of platform service fee GST (18%) and SAC code 998599.
  - Confirmation of TDS under Section 194-O (1%) deduction on gross booking value payable to e-commerce hosts.
- [ ] **Razorpay Live Merchant Account:**
  - Live account KYC approved and verified by Razorpay compliance.
  - Corporate bank account linked for automated settlement.
  - Webhook URL configured with live webhook secret for `payment.captured`, `order.paid`, and `refund.processed`.
- [ ] **Activate Live Payments:**
  - Update `RAZORPAY_KEY_ID` to `rzp_live_*`.
  - Update `RAZORPAY_KEY_SECRET` to production secret.
  - Set `LIVE_PAYMENTS_ENABLED="1"`.
- [ ] **Verify First Small Real-Money Transaction:**
  - Execute a ₹100 live booking using a personal credit card or UPI.
  - Verify bank deduction, webhook confirmation, and tax invoice generation.
  - Perform live refund from admin dashboard and verify settlement credit to source account.

---

## 5. Ongoing Monitoring & Operations

- [ ] **Health Endpoint Monitoring:**
  - Configure uptime monitor (UptimeRobot, BetterStack, or Pingdom) to poll `/api/health` every 60 seconds.
- [ ] **Scheduled Cron Tasks:**
  - Set up Railway Cron or GitHub Actions workflow to trigger every 5 minutes:
    - `POST /api/cron/expire-holds` with `Authorization: Bearer <CRON_SECRET>`
    - `POST /api/cron/reconcile-refunds` with `Authorization: Bearer <CRON_SECRET>`
    - `POST /api/cron/complete-bookings` with `Authorization: Bearer <CRON_SECRET>`
- [ ] **CSP Violation Monitoring:**
  - Monitor logs for POST requests to `/api/csp-report`.
- [ ] **Audit Trail Archival:**
  - Schedule monthly archival of `audit_logs` and `booking_events` to immutable cold storage.

