# Payana Platform Operations & Security Architecture Guide

## 1. Cloudflare R2 Object Storage Configuration

Payana uses two segregated Cloudflare R2 buckets for public assets vs sensitive host/guest documents. **Do not rename existing live buckets.**

### Bucket Reference Matrix
| Bucket Purpose | Live Cloudflare R2 Bucket Name | Public CDN / Endpoint | Access Control Policy | Allowed Prefixes |
| :--- | :--- | :--- | :--- | :--- |
| **Public Listing Media** | `payana-media` | `https://media.payana.in` | Public Read (Cloudflare Custom Domain) | `listings/`, `photos/`, `thumbnails/` |
| **Private Compliance Documents** | `payana-private-documents` | *No public domain* | Private S3 API only (Admin 5-min presigned GET URLs) | `kyc/`, `deeds/`, `bank/` |

---

## 2. PostgreSQL Role Hardening & Immutability Architecture

To guarantee the immutability of `audit_logs` and protect the production database, Payana enforces least-privilege role segregation.

### Connection Profiles & Migration Execution
1. **Application Runtime Web Service (`payana_app`)**:
   - Web Service Connection string: `DATABASE_URL=postgres://payana_app:APP_SECRET@db.railway.internal:5432/railway`
   - Runtime permissions: Full CRUD on all operational tables (`bookings`, `properties`, `users`, `sessions`, `refunds`, etc.).
   - **Audit Logs Immutability**: Strictly granted `SELECT` and `INSERT` only. `UPDATE`, `DELETE`, and `TRUNCATE` are revoked and blocked by statement-level trigger.
   - **Security Policy**: `MIGRATION_DATABASE_URL` is **prohibited** on the web service container to prevent remote DDL privilege escalation.

2. **Migration Runner (Owner Role - Trusted Machine / One-Off Job Only)**:
   - Migrations (`npm run migrate`) are never executed automatically inside web request handlers or by the public web container.
   - Run migrations from a trusted administrator machine or a one-off Railway CLI session using the database owner credentials:
     ```bash
     # Run migrations as a one-off ephemeral container with owner connection:
     railway run --service PostgreSQL "npm run migrate"
     
     # Or from a trusted admin machine:
     DATABASE_URL="postgres://postgres:OWNER_SECRET@monorail.proxy.rlwy.net:PORT/railway" npm run migrate
     ```

### Role Setup & Dynamic Grants Script
- `scripts/setup-db-roles.sql`: Dynamically generates table and sequence grants from `information_schema.tables` and `information_schema.sequences`, adds `ALTER DEFAULT PRIVILEGES`, and creates the statement-level BEFORE TRUNCATE trigger on `audit_logs`.
- `scripts/verify-db-roles.ts`: Runs as `payana_app` to smoke test:
  - Immutability assertions: `UPDATE`, `DELETE`, and `TRUNCATE` on `audit_logs` fail with permission denied.
  - Core app queries: login lookup & session insert, property locking `SELECT ... FOR UPDATE`, booking creation, webhook deduplication & confirmation, refund lifecycle (`PENDING` -> `REFUNDED`), and admin data reads.

---

## 3. Scheduled Cron Tasks & Railway Configuration

Railway Cron triggers run hold expirations and refund reconciliations via authenticated HTTP requests. **Query parameters (e.g. `?secret=`) are strictly prohibited** to prevent credentials leaking into access logs.

### Cron Endpoints & HTTP Methods
| Route | Method | Cadence | Purpose |
| :--- | :---: | :---: | :--- |
| `/api/cron/expire-holds` | `POST` | Every 5 min (`*/5 * * * *`) | Releases expired 15-minute reservation holds and restores inventory. |
| `/api/cron/reconcile-refunds`| `POST` | Every 10 min (`*/10 * * * *`)| Sweeps stale `PENDING` refunds older than 5 minutes against Razorpay Payments API. |
| `/api/cron/complete-bookings` | `POST` | Hourly at :30 (`30 * * * *`) | Marks Confirmed/CheckedIn bookings past checkout date as Completed (idempotent, audit-logged). |

*Note: All cron endpoints strictly accept POST requests and authenticate exclusively via CRON_SECRET headers. GET requests and admin session fallbacks are strictly prohibited.*

### Authentication Headers
Every request must include one of the following exact headers:
- `Authorization: Bearer <CRON_SECRET>`
- `x-cron-secret: <CRON_SECRET>`

Both secrets are hashed with `SHA-256` before constant-time comparison (`crypto.timingSafeEqual`) to prevent length-dependent timing attacks.

### Railway Deployment Architecture: Two Setup Options

#### Option A: Dedicated Railway Cron Services (Recommended)
Configure two lightweight Cron Services in your Railway Project:
1. **Service 1: `payana-cron-expire-holds`**
   - **Schedule**: `*/5 * * * *`
   - **Command**:
     ```bash
     curl -fsS -X POST "https://payana.in/api/cron/expire-holds" \
       -H "Authorization: Bearer ${CRON_SECRET}" \
       -H "Content-Type: application/json"
     ```
2. **Service 2: `payana-cron-reconcile-refunds`**
   - **Schedule**: `*/10 * * * *`
   - **Command**:
     ```bash
     curl -fsS -X POST "https://payana.in/api/cron/reconcile-refunds" \
       -H "Authorization: Bearer ${CRON_SECRET}" \
       -H "Content-Type: application/json"
     ```

#### Option B: Single Runner Script
Deploy `scripts/run-cron.sh` with `APP_URL` and `CRON_SECRET` configured in environment:
```bash
# Expire holds job
./scripts/run-cron.sh expire-holds

# Reconcile refunds job
./scripts/run-cron.sh reconcile-refunds
```

---

## 4. Step-Up Multi-Factor Authentication Architecture

High-risk administrative operations require fresh re-authentication via `/api/admin/auth/step-up`.
- `step_up_verified_at` is stamped onto the admin's database session row.
- Validity window: **5 minutes** (300 seconds).
- **Rate-limited**: Max 5 attempts per 5 minutes per administrator IP.
- **Enforced on**:
  - One-click refunds & dispute actions (`/api/admin/disputes/action`)
  - Payout batch approvals (`/api/admin/finance/batch-payout`)
  - Escrow releases (`/api/admin/escrow/action`)
  - Team & role modifications (`/api/admin/team`, `/api/admin/users`)
  - Presigned private document key downloads (`/api/admin/documents/[...key]`)

### TOTP Technical Specification & Dedicated Encryption Key
- **Algorithm**: RFC 6238 TOTP (HMAC-SHA1, 30-second time step, 6 digits).
- **Dedicated Encryption Key (`MFA_ENCRYPTION_KEY`)**:
  - 32 bytes base64-encoded, completely separate from `SESSION_SECRET`.
  - Stored ciphertexts are prefixed with a key version: `v1:<iv>:<tag>:<cipher>`.
  - Generate key: `openssl rand -base64 32`.
- **Online Key Rotation (`scripts/rotate-mfa-key.ts`)**:
  - Safely re-encrypts all stored secrets in `user_mfa` without service disruption using env variables:
    ```bash
    OLD_MFA_KEY="<old_base64_32bytes>" NEW_MFA_KEY="<new_base64_32bytes>" NEW_KEY_VERSION="v2" DATABASE_URL="..." npx tsx scripts/rotate-mfa-key.ts
    ```
  - Or pipe securely via standard input (JSON or two lines):
    ```bash
    echo '{"oldKey":"<old_key>","newKey":"<new_key>"}' | DATABASE_URL="..." npx tsx scripts/rotate-mfa-key.ts
    ```
- **CLI MFA Enrollment & Reset Utilities**:
  - **Enroll Administrator MFA (`scripts/enroll-admin-mfa.ts`)**:
    Generates TOTP credentials and stores them encrypted at rest. File export (`--export-file`) is strictly prohibited.
    **Mandatory Verification**: The script requires the administrator to enter a valid current 6-digit TOTP code before setting `verified = true` in PostgreSQL.
    **Terminal-Only Reveal**: The setup key and OTPAUTH URI are printed to stdout **only upon explicit interactive request** (`--show-key` or prompt confirmation), never written to disk, and never stored in logs.
    
    *Bash / Linux / macOS*:
    ```bash
    MIGRATION_DATABASE_URL="..." npx tsx scripts/enroll-admin-mfa.ts --email "admin@payana.in"
    ```

    *Windows PowerShell (Read-Host -AsSecureString with Conversion)*:
    ```powershell
    # Prompt securely using -AsSecureString so input is not echoed to console or stored in PS history:
    $secureUrl = Read-Host "Enter PostgreSQL Owner URL" -AsSecureString
    $env:MIGRATION_DATABASE_URL = [System.Net.NetworkCredential]::new("", $secureUrl).Password
    # (Or on PowerShell 7+: $env:MIGRATION_DATABASE_URL = Read-Host "Enter PostgreSQL Owner URL" -MaskInput)
    npx tsx scripts/enroll-admin-mfa.ts --email "admin@payana.in"
    # Clean up environment variable after enrollment:
    Remove-Item Env:\MIGRATION_DATABASE_URL
    ```

    *Windows Command Prompt (cmd.exe)*:
    ```cmd
    :: Windows Command Prompt (cmd.exe):
    :: NOTE: cmd's "set /p" echoes input characters on screen as you type. Use PowerShell for masked input.
    set /p MIGRATION_DATABASE_URL=Enter PostgreSQL Owner URL: 
    npx tsx scripts/enroll-admin-mfa.ts --email "admin@payana.in"
    :: Clear session variable when finished:
    set MIGRATION_DATABASE_URL=
    ```

  - **Reset Administrator MFA (`scripts/reset-admin-mfa.ts`)**:
    Removes MFA enrollment, **immediately revokes all active sessions** for that administrator, and records an audit log entry (`ADMIN_MFA_RESET`):
    ```bash
    ADMIN_EMAIL="admin@payana.in" MIGRATION_DATABASE_URL="..." npx tsx scripts/reset-admin-mfa.ts
    # Or pass argument:
    npx tsx scripts/reset-admin-mfa.ts --email "admin@payana.in"
    ```
    *Windows PowerShell*:
    ```powershell
    # Prompt securely using -AsSecureString:
    $secureUrl = Read-Host "Enter PostgreSQL Owner URL" -AsSecureString
    $env:MIGRATION_DATABASE_URL = [System.Net.NetworkCredential]::new("", $secureUrl).Password
    npx tsx scripts/reset-admin-mfa.ts --email "admin@payana.in"
    Remove-Item Env:\MIGRATION_DATABASE_URL
    ```
    Remove-Item Env:\MIGRATION_DATABASE_URL
    ```
- **Zero Bypass Guarantee**: Hardcoded test codes (879210, TEST_STEP_UP_PASS, etc.) are strictly eliminated from `src/`. Cryptographic verification or SHA-256 hashed recovery codes are required across all environments (`production`, `development`, `test`).
- **Replay Defense**: Enforces `currentStep > last_used_step`; reusing the same 6-digit code within its 30-second window is rejected.
- **Recovery Codes**: 8 emergency recovery codes hashed using `SHA-256`.

### Host PII Encryption & Key Separation (`PII_ENCRYPTION_KEY`, `HASH_SALT`)
- **Isolation Policy**: `PII_ENCRYPTION_KEY` and `HASH_SALT` are strictly isolated from `MFA_ENCRYPTION_KEY` and `SESSION_SECRET`. Reusing keys across boundaries causes a startup panic (`validateProductionConfig`).
- **Encrypted Fields**: Indian PAN and Bank Account Numbers are encrypted at rest using AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`).
- **IP Hashing**: Signatures/agreements hash client IPs with `SHA-256(HASH_SALT + ":" + ip)`.
- **Online Key Rotation (`scripts/reencrypt-host-pii.ts`)**:
  - Re-encrypts host profile data without downtime. Keys are accepted **strictly via environment variables or stdin** (CLI arguments like `--old-key` and `--new-key` are blocked to prevent leaking keys into process listings):
    ```bash
    # Via environment variables:
    OLD_PII_KEY="<old_base64_32bytes>" NEW_PII_KEY="<new_base64_32bytes>" NEW_PII_VERSION="v2" DATABASE_URL="..." npx tsx scripts/reencrypt-host-pii.ts
    ```
  - Dry run mode test via stdin:
    ```bash
    echo '{"oldKey":"<old_key>","newKey":"<new_key>","dryRun":true}' | DATABASE_URL="..." npx tsx scripts/reencrypt-host-pii.ts
    ```

---

## 5. Canonical Environment Variables for Railway Production

Every secret has a single, canonical name across the entire codebase. No duplicate or conflicting secret names are permitted.

| Variable Name | Required | Purpose |
| :--- | :---: | :--- |
| `DATABASE_URL` | Yes | App runtime PostgreSQL connection string (`payana_app` least-privilege role) |
| `TEST_DATABASE_URL` | Testing | Dedicated PostgreSQL connection string used in integration test suites |
| `SUPER_ADMIN_EMAILS` | Setup/Migration | Comma-delimited list of authorized super admin emails for seeding and migration |
| `MFA_ENCRYPTION_KEY` | Yes | Dedicated 32-byte base64 encryption key for AES-256-GCM TOTP secret encryption |
| `PII_ENCRYPTION_KEY` | Yes | Dedicated 32-byte base64 encryption key for AES-256-GCM host PAN and bank account data |
| `HASH_SALT` | Yes | Dedicated 32+ char salt for immutable client IP hashes in host onboarding agreements |
| `OTP_HMAC_KEY` | Yes | Dedicated 32+ char secret for salted HMAC-SHA256 one-time password hashing in `auth_otps` |
| `SESSION_SECRET` | Yes | 64+ char secret for HMAC-SHA256 session token and cookie signing |
| `NEXT_PUBLIC_APP_URL` | Yes | Base domain URL (`https://payana.in`) for strict CSRF Origin verification |
| `CRON_SECRET` | Yes | 64+ char bearer secret for `/api/cron/*` endpoints (header authentication only) |
| `RAZORPAY_KEY_ID` | Yes | Live Razorpay Key ID (`rzp_live_...`) |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Yes | Client-side public Razorpay Key ID for frontend checkout modal |
| `RAZORPAY_KEY_SECRET` | Yes | Live Razorpay Key Secret |
| `RAZORPAY_WEBHOOK_SECRET` | Yes | Razorpay webhook HMAC-SHA256 signature verification secret |
| `CASHFREE_CLIENT_ID` | Optional | Cashfree Verification Suite client ID for automated bank account validation |
| `CASHFREE_CLIENT_SECRET` | Optional | Cashfree Verification Suite client secret |
| `DECENTRO_CLIENT_ID` | Optional | Decentro Banking API client ID for IMPS penny drop verification |
| `DECENTRO_CLIENT_SECRET` | Optional | Decentro Banking API client secret |
| `R2_ACCOUNT_ID` | Yes | Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | Yes | Cloudflare R2 access key |
| `R2_SECRET_ACCESS_KEY`| Yes | Cloudflare R2 secret key |
| `R2_BUCKET_NAME` | Yes | Public listing media bucket (`payana-media`) |
| `R2_PUBLIC_URL` | Yes | Public CDN URL (`https://media.payana.in`) |
| `R2_PRIVATE_BUCKET_NAME`| Yes | Private KYC & deeds bucket (`payana-private-documents`) |
| `RESEND_API_KEY` | Yes | Resend API key for transactional emails |
| `RESEND_FROM_EMAIL` | Yes | Sender address (`Payana <confirmations@payana.in>`) |

*(Note: `MIGRATION_DATABASE_URL` is omitted from the web service; it is provided only during one-off migration execution from a trusted terminal).*

---

## 6. Exact 4-Step Production Setup & Deployment Order

Execute this exact sequence when initializing or migrating a production environment:

### Step 1: Full Database Backup
Before executing any DDL or privilege modifications, take an authoritative snapshot:
```bash
pg_dump --format=custom --no-owner --no-privileges \
  "postgres://postgres:OWNER_SECRET@db.railway.internal:5432/railway" > payana_prod_pre_security_backup.dump
```

### Step 2: Database Migration with Super Admin Emails
Run migrations with `SUPER_ADMIN_EMAILS` set. Migration 009 promotes only those listed emails to `super_admin`, demoting any legacy untrusted admins to `support` and establishing the `admin_team_members` authoritative schema:
```bash
SUPER_ADMIN_EMAILS="sanju87921@gmail.com,anonymous24tr@gmail.com" \
DATABASE_URL="postgres://postgres:OWNER_SECRET@monorail.proxy.rlwy.net:PORT/railway" \
npx tsx scripts/migrate.ts
```

### Step 3: Seed Super Administrators
Seed or verify super administrator entries in `users` and `admin_team_members` using `scripts/seed-super-admin.ts`:
```bash
MIGRATION_DATABASE_URL="postgres://postgres:OWNER_SECRET@monorail.proxy.rlwy.net:PORT/railway" \
SUPER_ADMIN_EMAILS="sanju87921@gmail.com,anonymous24tr@gmail.com" \
npx tsx scripts/seed-super-admin.ts
```

### Step 4: Admin TOTP Multi-Factor Authentication Enrollment
1. Navigate to `https://payana.in/admin/login`.
2. Authenticate using email and standard OTP sent to your admin mailbox.
3. Because TOTP is not yet enrolled, the platform strictly gates all admin access and routes directly to the forced MFA setup screen (`/admin/auth/mfa/setup`).
4. Scan the RFC 6238 QR code using Google Authenticator or 1Password.
5. Save the 8 emergency recovery codes securely.
6. Enter the 6-digit TOTP verification code to activate your administrator credentials. All subsequent administrative logins and step-up actions will strictly require OTP + TOTP.

---

## 7. Production Deployment Runbook & Branch Protection

Follow this step-by-step runbook for every production release to ensure zero downtime, guaranteed database consistency, and least-privilege security.

### Phase A: Pre-Deploy Safeguards & CI Verification

1. **Step 1: Production Database Backup Snapshot**:
   Take an authoritative binary dump of PostgreSQL before any deployment activity:
   ```bash
   pg_dump --format=custom --no-owner --no-privileges \
     "$MIGRATION_DATABASE_URL" > "payana_pre_deploy_backup_$(date +%Y%m%d_%H%M%S).dump"
   ```

2. **Step 2: Create Release Branch and Pull Request**:
   - Never push directly to `main`.
   - Create a clean branch from `main`: `git checkout -b release/vX.Y.Z`.
   - Open a Pull Request on GitHub against `main`.

3. **Step 3: Wait for GitHub Actions CI to Pass (Green)**:
   - Ensure the `Payana Continuous Integration & Security Suite` completes with all checks passing:
     - ESLint linting
     - Dependency audit (`npm audit --omit=dev --audit-level=high`)
     - Migration runner on ephemeral PostgreSQL 16
     - Role setup (`scripts/setup-db-roles.sql`) with masked random password
     - Role permissions verification (`scripts/verify-db-roles.ts` as `payana_app`)
     - Vitest suite (all test files green, 0 failures)
     - Next.js production build (`npm run build`)

4. **Step 4: Production Environment Variables Audit**:
   Verify in Railway Dashboard -> Project -> Variables that all canonical keys are present:
   - `DATABASE_URL` (Points to `payana_app` role, never owner)
   - `MFA_ENCRYPTION_KEY` (32 bytes base64)
   - `PII_ENCRYPTION_KEY` (32 bytes base64, isolated from MFA)
   - `HASH_SALT` (32+ char salt, isolated from secrets)
   - `SESSION_SECRET` (64+ chars)
   - `CRON_SECRET` (64+ chars)
   - `NEXT_PUBLIC_APP_URL` (`https://payana.in`)
   - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PRIVATE_BUCKET_NAME`, `R2_PUBLIC_URL`
   - `RESEND_API_KEY`, `RESEND_FROM_EMAIL`

### Phase B: Database Schema & Role Hardening

5. **Step 5: Run Pending Database Migrations**:
   Execute migrations using the owner connection string from an admin terminal or one-off Railway CLI runner:
   ```bash
   DATABASE_URL="$MIGRATION_DATABASE_URL" npm run migrate
   ```

6. **Step 6: Update Role Grants & Verify Least-Privilege**:
   Execute the role configuration script to grant DML on new tables to `payana_app` and verify immutability:
   ```bash
   psql -v ON_ERROR_STOP=1 "$MIGRATION_DATABASE_URL" \
     -c "SET app.db_password = '$APP_DB_PASSWORD';" \
     -f scripts/setup-db-roles.sql

   APP_DATABASE_URL="postgres://payana_app:$APP_DB_PASSWORD@host:5432/railway" \
     npx tsx scripts/verify-db-roles.ts
   ```

7. **Step 7: Audit Property Listings Before Deploy**:
   Execute `scripts/review-properties.sql` using psql or Railway database query console:
   ```bash
   psql "$MIGRATION_DATABASE_URL" -f scripts/review-properties.sql
   ```
   Inspect all properties:
   - Ensure test/demo properties have `status = 'DRAFT'` or are unlisted.
   - Confirm only real, verified homestays have `status = 'Active'` or `status = 'Published'`.

### Phase C: Merge, Deploy & Verification

8. **Step 8: Merge Pull Request into `main`**:
   - Merge the approved PR into `main` using squash merge.
   - Railway will detect the commit on `main` and trigger the production build and container redeployment.

9. **Step 9: Verify Scheduled Cron Triggers**:
   Ensure Railway Cron services (or external scheduler) are active:
   - `/api/cron/expire-holds` (`*/5 * * * *`, POST only)
   - `/api/cron/reconcile-refunds` (`*/10 * * * *`, POST only)
   - `/api/cron/complete-bookings` (`30 * * * *`, POST only)

10. **Step 10: Post-Deploy Smoke Checks**:
    - **Storefront**: Visit `https://payana.in/stays` and confirm Active stays load correctly.
    - **Single Stay**: Visit an active stay page `https://payana.in/stays/<valid-id>` (verifying SSR metadata and layout).
    - **404 Behavior**: Visit `https://payana.in/stays/00000000-0000-0000-0000-000000000099` and confirm true HTTP 404 is returned.
    - **Cache Headers**: Check `curl -I https://payana.in/api/properties` returns `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`.
    - **Admin Login & Step-Up**: Log in to `/admin/login`, enter OTP + TOTP, verify dashboard renders.
    - **Cron Routes**: Confirm `curl -X GET https://payana.in/api/cron/complete-bookings` returns HTTP 405 Method Not Allowed.

11. **Step 11: Production Rollback Plan**:
    - **Application Layer**: In Railway Dashboard -> Deployments -> find the previous stable deployment and click **"Redeploy"** (instant zero-downtime rollback).
    - **Database Layer**: If an irrecoverable schema failure occurred:
      1. Stop the web service container in Railway.
      2. Restore the database from the snapshot taken in Step 1:
         ```bash
         pg_restore --clean --if-exists --no-owner --no-privileges \
           -d "$MIGRATION_DATABASE_URL" payana_pre_deploy_backup_*.dump
         ```
      3. Redeploy the previous application version.

---

### Phase D: GitHub Branch Protection & Railway "Wait for CI" Setup

#### GitHub Branch Protection Rules (for `main` branch)
1. In your GitHub repository, navigate to **Settings** -> **Branches**.
2. Click **Add rule** or edit the existing rule for branch pattern: `main`.
3. Check the following enforcement settings:
   - [x] **Require a pull request before merging**
     - [x] Require approvals (at least 1 approval)
     - [x] Dismiss stale pull request approvals when new commits are pushed
   - [x] **Require status checks to pass before merging**
     - [x] Require branches to be up to date before merging
     - Search and select: `Vitest & Real PostgreSQL Integration Tests`
   - [x] **Do not allow bypassing the above settings** (enforces rules even for repository administrators).
4. Click **Save changes**.

#### Railway "Wait for CI" Configuration
To prevent Railway from deploying broken code before GitHub Actions CI finishes:
1. In the **Railway Dashboard**, select your project and click the web service (`payana`).
2. Go to the **Settings** tab.
3. Under the **Deploy** section, find **"Wait for CI"** (or **"Deployment Triggers"**).
4. Enable **Wait for CI to pass before deploying**.
5. Select the GitHub check `Vitest & Real PostgreSQL Integration Tests`.
6. Save. Railway will now automatically pause deployment until GitHub Actions marks the commit green.

---

## 8. Staging Environment Architecture, Isolation & Security Runbook

Payana enforces strict physical and cryptographic segregation between Staging and Production environments.

### Staging Environment Reference Matrix
| Dimension | Production (`payana.in`) | Staging (`staging.payana.in`) |
| :--- | :--- | :--- |
| **`APP_ENV`** | `production` | `staging` |
| **`NEXT_PUBLIC_APP_ENV`** | `production` (Required at build time) | `staging` (Required at build time) |
| **PostgreSQL Database** | Production PostgreSQL (`db.railway.internal`) | Dedicated Staging PostgreSQL service |
| **Database Verification** | Monitored production pool | Positive match on `STAGING_DB_HOST` |
| **Razorpay Gateway** | Production Keys (test mode or `rzp_live_*` with `LIVE_PAYMENTS_ENABLED=1`) | Test Sandbox Credentials (`rzp_test_*`) |
| **Cloudflare R2 Media** | `payana-media` (Public) | `payana-staging-media` |
| **Cloudflare R2 Documents** | `payana-private-documents` (Private S3) | `payana-staging-private` |
| **Outgoing Email Dispatch** | Real traveler & host inboxes via Resend | `STAGING_EMAIL_ALLOWLIST` or sink only |
| **SMS Dispatch** | Enabled via MSG91 (DLT) | Strictly disabled in staging |
| **Search Engine Indexing** | Indexed (`robots.txt`, sitemap.xml) | `noindex, nofollow, noarchive` (`X-Robots-Tag`) |
| **Visual Environment Banner** | None | Visible Amber `<StagingBanner />` fixed on top |
| **Staging Admin Access** | Multi-Factor Authentication | Passwordless Email OTP + CLI enroll script |
| **Perimeter Security** | Public Internet (Cloudflare WAF) | Cloudflare Access Zero Trust Gate |

---

### Critical: Build-Time Invariant & Never Copy Production Secrets

> [!CAUTION]
> **NEVER DUPLICATE PRODUCTION SECRETS INTO STAGING**: When creating the `staging` environment in Railway, Railway allows "copying variables from production". **Do NOT copy production secrets wholesale without immediate replacement.** Staging must maintain completely independent cryptographic keys, storage buckets, and database instances.

#### Mandatory Staging Variable Replacement Checklist
When setting up Railway Staging, verify every variable against this checklist:
- [ ] **`APP_ENV`**: Must be set to `staging`.
- [ ] **`NEXT_PUBLIC_APP_ENV`**: Must be set to `staging` **before build time**. (Baked into client bundles during `next build`).
- [ ] **`DATABASE_URL`**: Must point exclusively to the staging PostgreSQL service.
- [ ] **`STAGING_DB_HOST`**: Set to the exact `<host>:<port>/<database>` of the staging database. The runtime and seeder will refuse to run if `DATABASE_URL` does not positively match this target.
- [ ] **`RAZORPAY_KEY_ID` & `NEXT_PUBLIC_RAZORPAY_KEY_ID`**: Must be sandbox test keys starting with `rzp_test_`. (Live keys `rzp_live_*` are blocked by startup validation).
- [ ] **`RAZORPAY_KEY_SECRET` & `RAZORPAY_WEBHOOK_SECRET`**: Replace with test sandbox secrets.
- [ ] **`SESSION_SECRET`**: Generate a fresh, random 32+ character secret for staging.
- [ ] **`MFA_ENCRYPTION_KEY`**: Generate a fresh 32-byte base64 encryption key (never reuse production).
- [ ] **`PII_ENCRYPTION_KEY`**: Generate a fresh 32-byte base64 encryption key (never reuse production).
- [ ] **`HASH_SALT`**: Generate a fresh 16+ character salt (never reuse production).
- [ ] **`CRON_SECRET`**: Generate a distinct staging cron secret.
- [ ] **`R2_BUCKET_NAME` & `R2_PRIVATE_BUCKET_NAME`**: Set to isolated staging buckets (e.g. `payana-staging-media`, `payana-staging-private`).
- [ ] **`STAGING_EMAIL_ALLOWLIST`**: Set to team emails and wildcard domains (e.g. `admin@payana.in,*@payana.in,sanju87921@gmail.com`).
- [ ] **`STAGING_EMAIL_SINK`**: (Optional) Destination inbox for non-allowlisted emails (e.g. `staging.sink@payana.in`).
- [ ] **`RESEND_FROM_EMAIL`**: `Payana Staging <staging@payana.in>`.
- [ ] **`ALLOW_DEV_LOGIN`**: Stays **OFF** (omitted or unset). Staging does NOT use static bypasses; it uses real email OTP verification and the admin MFA enroll script behind Cloudflare Access.

---

### Step-by-Step Railway Staging Setup

1. **Step 1: Create a "staging" Environment in Railway**:
   - In Railway, open your project (`payana`).
   - Click the environment dropdown in the upper left (defaults to `production`).
   - Click **Create Environment** -> name it `staging`.

2. **Step 2: Add Staging PostgreSQL Service**:
   - Inside the `staging` environment, click **New Service** -> **Database** -> **Add PostgreSQL**.
   - Note the generated host, port, and database name.

3. **Step 3: Configure Staging Environment Variables**:
   In Railway Dashboard -> Project `payana` -> Environment `staging` -> Service `payana` -> **Variables**:
   ```ini
   APP_ENV=staging
   NODE_ENV=production
   NEXT_PUBLIC_APP_ENV=staging
   NEXT_PUBLIC_APP_URL=https://staging.payana.in
   DATABASE_URL=postgres://postgres:STAGING_SECRET@staging-db-host:5432/railway
   STAGING_DB_HOST=staging-db-host:5432/railway
   RAZORPAY_KEY_ID=rzp_test_YourStagingKey
   RAZORPAY_KEY_SECRET=YourStagingSecret
   RAZORPAY_WEBHOOK_SECRET=YourStagingWebhookSecret
   NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_YourStagingKey
   SESSION_SECRET=A_DEDICATED_STAGING_SESSION_SECRET_AT_LEAST_32_CHARS
   MFA_ENCRYPTION_KEY=A_DEDICATED_32_BYTE_BASE64_STAGING_MFA_KEY==
   PII_ENCRYPTION_KEY=A_DEDICATED_32_BYTE_BASE64_STAGING_PII_KEY==
   HASH_SALT=A_DEDICATED_STAGING_HASH_SALT_32_CHARS_MIN
   CRON_SECRET=A_DEDICATED_STAGING_CRON_SECRET_32_CHARS_MIN
   STAGING_EMAIL_ALLOWLIST=admin@payana.in,*@payana.in,sanju87921@gmail.com
   STAGING_EMAIL_SINK=staging.sink@payana.in
   RESEND_FROM_EMAIL=Payana Staging <staging@payana.in>
   ```

4. **Step 4: Seed Staging Database**:
   From an authorized administrative terminal:
   ```bash
   APP_ENV=staging \
   STAGING_DB_HOST="staging-db-host:5432/railway" \
   STAGING_ADMIN_EMAIL="admin@payana.in" \
   STAGING_EMAIL_ALLOWLIST="admin@payana.in,*@payana.in,sanju87921@gmail.com" \
   DATABASE_URL="postgres://postgres:STAGING_SECRET@staging-db-host:5432/railway" \
   npm run seed:staging
   ```
   *Note: `STAGING_ADMIN_EMAIL` is strictly required from environment, must NOT use a `.invalid` domain, and must be present on `STAGING_EMAIL_ALLOWLIST` (the seeder will fail closed and refuse to run if unset or unapproved). This guarantees that login OTPs can actually be received by the administrator for passwordless sign-in and subsequent TOTP setup via `scripts/enroll-admin-mfa.ts` or the `/admin/auth/mfa/setup` web flow.*

---

### Cloudflare Access Zero-Trust Configuration (Protecting Staging)

To prevent unauthorized public discovery or probing of `staging.payana.in`:
1. Log in to **Cloudflare One / Zero Trust Dashboard** (`dash.teams.cloudflare.com`).
2. Navigate to **Access** -> **Applications** -> click **Add an Application**.
3. Select **Self-hosted**.
4. Configure application parameters:
   - **Application name**: `Payana Staging Node`
   - **Application domain**: `staging.payana.in`
   - **Session Duration**: `12 Hours` (or 24 Hours)
5. Configure Access Policies:
   - **Policy name**: `Payana Core Team Access`
   - **Action**: `Allow`
   - **Rule**: Include -> Emails (`admin@payana.in`, `sanju87921@gmail.com`) OR Email Domain (`@payana.in`).
   - **Authentication Providers**: One-Time PIN (OTP) or Google Workspace SSO.
6. Click **Save application**.
*Result: Every HTTP request to `staging.payana.in` presents a branded Cloudflare Access login screen. Traffic never hits the Railway container unless authenticated.*

---

### Promotion & Release Workflow (`feature -> staging -> PR -> main`)

```
  [feature/branch] ──(PR & local tests)──> [staging branch]
                                                │
                                    (Auto-deploy to Staging)
                                    (Manual & End-to-End QA)
                                                │
                                  (Pull Request against main)
                                                ▼
                                         [main branch]
                                                │
                                  (Production Release Deploy)
```

1. **Feature Development**:
   Develop on an isolated branch (`feature/<name>`). Run `npm run lint`, `npx tsc --noEmit`, and `npm test` locally.
2. **Deploy to Staging**:
   Merge feature branch into `staging`. Railway Staging environment builds and deploys `staging`.
3. **Verification in Staging**:
   - Confirm `<StagingBanner />` is visible.
   - Confirm test Razorpay checkout modal opens with `rzp_test_*`.
   - Verify outgoing emails only dispatch to allowlisted addresses.
   - Run manual QA on new features with staging demo data.
4. **Production PR & Approval**:
   Open PR from `staging` (or feature branch) into `main`. Once all CI tests pass and review is approved, merge into `main`.

---

### When Exactly to Set `APP_ENV=production` in Railway

1. **Current Grace Period (This Release)**:
   When `APP_ENV` is unset in Railway, the application logs a loud deprecation warning at startup:
   `⚠️ [DEPRECATION / CONFIG WARNING] APP_ENV is unset! Falling back to NODE_ENV ('production') for ONE transition release.`
   The application continues operating smoothly without failing.
2. **Action to Perform in Railway Production**:
   - Open Railway Dashboard -> Project `payana` -> Environment `production`.
   - Click the web service (`payana`) -> **Variables** tab.
   - Click **New Variable**:
     - Key: `APP_ENV`
     - Value: `production`
   - Save the variable.
3. **Future Enforcement**:
   Once you have confirmed that `APP_ENV=production` is set in Railway, subsequent releases will strictly fail-closed if `APP_ENV` is missing.


## 9. Monitoring, Backups & Admin Protection (owner steps)

### 9.1 Error alerts (Sentry)
The app already reports server errors to Sentry when `SENTRY_DSN` is set: errors routes catch
(`createErrorResponse`, 5xx only) and errors nothing caught (`src/instrumentation.ts`). Emails, phone
numbers, PAN, Aadhaar-like numbers and sensitive keys are scrubbed first (`src/lib/sentry.ts`);
no headers, cookies, bodies or query strings are sent.
1. sentry.io → create a free account → **Create project** → platform **Node.js** → name `payana`.
2. Copy the **DSN** (Settings → Client Keys). It is not a password, but keep it out of chat.
3. Railway → production web service → **Variables** → add `SENTRY_DSN`. Redeploy.
4. Sentry → **Alerts** → keep the default "new issue" email alert to your address.
5. Staging gets its own Sentry project (or the same one; `environment` shows `staging`).

### 9.2 Uptime monitor
`GET https://payana.in/api/health` returns `200 {"status":"ok"}` only when the app can reach PostgreSQL,
otherwise `503 {"status":"down"}`. Status only, no details.
1. uptimerobot.com (free) or betterstack.com → **New monitor** → HTTP(s) → URL above → every 1–5 min.
2. Keyword monitor (optional): expect `"ok"`.
3. Alert contacts: your email + mobile app push. Add the cofounder too.
4. Also monitor `https://payana.in/` (home page).
5. Check `/admin/health` weekly: it flags crons that have not run (heartbeats in `cron_runs`).

### 9.3 Backups and the restore drill
Two layers:
1. **Railway backups**: Railway → Postgres service → **Backups** → turn on scheduled backups
   (daily, keep at least 7). Availability depends on the Railway plan.
2. **Own encrypted copy, weekly and before every migration** (owner machine, Docker Desktop running):
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1
   ```
   Prompts for the public database URL and a backup passphrase (both hidden, nothing saved).
   Writes `backups\payana-prod-<date>.dump.enc` (AES-256). Keep the passphrase in a password manager
   and copy the file off the laptop (Google Drive etc.). `backups/` and `*.dump*` are git-ignored.
3. **Restore drill, monthly and once before launch**:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\restore-drill.ps1 backups\payana-prod-<date>.dump.enc
   ```
   Restores into a throwaway local container, prints row counts and the latest migration, deletes
   everything. A backup that has never been restored does not count.

Restore drill log (date · backup file · result · minutes · who):
- _none yet_

### 9.4 Cloudflare Access in front of the admin
Adds a Cloudflare login (email one-time code) before anyone can even load the admin; the app's own
OTP + TOTP still applies after it.
1. Cloudflare dashboard → **Zero Trust** (free plan, up to 50 users) → pick a team name.
2. **Settings → Authentication**: keep "One-time PIN" login.
3. **Access → Applications → Add → Self-hosted**:
   - Name `Payana admin`; session duration 8 hours.
   - Application domains: `payana.in` path `admin` and `payana.in` path `api/admin`
     (add both; Cloudflare treats them as path prefixes).
4. **Policy**: Action **Allow**, Include → **Emails** → the admin team's emails only.
5. Do **not** cover `/api/payments/webhook` or `/api/cron/*` (they are outside `/admin` and
   `/api/admin`, so the paths above already leave them out).
6. Test in a private window: `/admin` must show the Cloudflare login first; `/stays` must not.
7. Repeat for `staging.payana.in` (whole host) with the same allow list.
