# Payana Agent Security & Engineering Rules

## 1. Immutable Security Mandate
- **NEVER WEAKEN AUTHENTICATION**: Under no circumstances may any agent weaken, bypass, or mock authentication mechanisms, route guards, session verifications, or CSRF protections.
- **NO CREDENTIALS IN CODE OR UI**: Passwords, passkeys, OTP codes, TOTP secrets, API keys, and test bypasses must NEVER appear in tracked source code, form default values, UI labels, helper pills, console logs, or agent reports.
- **NO UNAUTHORIZED DOWNGRADES**: Never introduce "quick logins", temporary backdoors, or default passwords without explicit written permission from the platform owner.
- **FAIL CLOSED**: In production, if security parameters, session secrets, or encryption keys are missing or invalid, the application must immediately refuse to start.

## 2. Admin Authentication Standards
- **Authority**: The single source of truth for administrative identity and permissions is the `admin_team_members` and `users` PostgreSQL tables. No hardcoded emails, domains, or role overrides are permitted.
- **Login Flow**:
  1. Admin provides verified email.
  2. One-time password (OTP) sent to verified email, with max 5 attempts before invalidation.
  3. Time-based One-Time Password (TOTP) strictly verified for all enrolled administrators.
  4. If unenrolled, initial session is created with `mfa_enrolled: false`, which restricts access exclusively to `/admin/auth/mfa/setup` and blocks all privileged operations until TOTP setup is completed.
- **Session Lifetimes**:
  - Absolute duration: 8 hours maximum.
  - Idle timeout: 30 minutes of inactivity.
- **Audit Logging**: Every admin authentication attempt (success, failure, rate limit breach, MFA challenge) must be written to the immutable `audit_logs` table.

## 3. Staging and Development Safeguards
- Fast testing logins (`ALLOW_DEV_LOGIN=1`) are permissible **ONLY** when:
  1. `NODE_ENV !== "production"` AND
  2. `APP_ENV === "staging"`
- The staging dev login:
  - Never uses hardcoded credentials or passkeys.
  - Accepts only the email of an existing, active admin record in the database.
  - Logs an `ADMIN_STAGING_DEV_LOGIN` audit event on every invocation.
  - Is actively blocked and causes a fatal startup crash if configured in a production environment.

## 4. Secret & Environment Variable Discipline
- `.env*` files containing live secrets must never be tracked by Git.
- All configuration keys must be declared in `docs/ops.md`.
- No sensitive operational data, personal identifiable information (PII), or decrypted tokens may be logged in error outputs or responses returned to the client.

## 5. Host Payout Policy (Net Banking Only)
- **STRICTLY NET BANKING BATCH CSV**: Host payouts must strictly and exclusively be executed via the bank batch CSV export workflow generated from the Admin Command Center (`/api/admin/finance/batch-payout`) and uploaded to corporate net banking.
- **NEVER ADD RAZORPAYX**: Under no circumstances should RazorpayX API payouts, automated API disbursement integrations, or third-party payout SDKs be implemented or added to the codebase. All payout disbursements remain governed by manual admin review and corporate net banking execution.

## 6. Secret Redaction, Log Hygiene & Communication Protocol
- **NEVER LEAK SECRETS**: Reports, logs, command output, and test output must **NEVER** contain secrets, TOTP seeds, manual secret keys, emergency recovery codes, OTPs, API keys, private keys, database passwords, or connection strings (`DATABASE_URL`, `TEST_DATABASE_URL`, `MIGRATION_DATABASE_URL`).
- **MANDATORY PRE-PASTE REDACTION REQUEST**: If an operational task, debugging session, or error trace involves sensitive environment details, credentials, or production logs from the user, the agent must explicitly ask the user to redact any sensitive credentials (tokens, passwords, TOTP seeds, recovery codes, connection strings) before pasting them into chat or prompt contexts.
- **ZERO RE-DISPLAY OF CREDENTIALS**: Even if a secret, TOTP key, or recovery code was uploaded or presented in an image, screenshot, or previous message, the agent must never echo, log, or paste back the raw plaintext secret into responses, artifacts, or code comments. Always mask or summarize abstractly (e.g. `[REDACTED_TOTP_KEY]`).



