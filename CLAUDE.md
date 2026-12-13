# CLAUDE.md — Payana (payana.in): complete project memory

Read this first in every session. It is the project's long-term memory. If it conflicts with a chat message from the owner, the owner wins, then update this file. Verify "status" claims against the repo before relying on them.

---

## 1. Identity
- **Product:** Payana — India-focused stay-booking marketplace (homestays, heritage havelis, plantations, boutique lodges; Karnataka, Kerala, Himachal, Rajasthan first). Airbnb/Booking.com style.
- **Company:** ZORVAK Studios LLP. **Owner:** Sanjay (hands-on founder). **Cofounder:** Amar (handles CA/legal, Razorpay KYC follow-up, SMS DLT registration).
- **State:** live site with real users; Razorpay on **test keys**; no real money moves yet. Launch is gated (section 14).
- **Owner preferences:** short answers; focus on launch-critical work; no endless review loops; Windows machine (PowerShell commands, no bash-isms).

## 2. Stack
- Next.js 16 (App Router), React 19, TypeScript strict, Tailwind v4, Turbopack
- PostgreSQL on Railway (Node 20 container); Cloudflare for DNS/CDN/SSL; Cloudflare R2 for media (`media.payana.in`)
- Razorpay (payments), Resend (email, `support@payana.in`), Vitest
- Brand: Emerald `#0C2B24`, Warm Sand `#FCFBF7`, Terracotta Gold `#C5832B`, border `#E8E2D5`. Radii: drawer/modal 24px, card 16px, control 12px.
- Planned: Expo/React Native guest app; partner/developer API (Phase 1 = public docs + applications only).

## 3. Commands
- `npm run lint` · `npx tsc --noEmit` · `npm test` · `npm run build`
- `npm run migrate` → `scripts/migrate.ts` (owner connection only)
- Scripts: `setup-db-roles.sql` (idempotent), `grant-new-tables.sql`, `verify-db-roles.ts`, `review-properties.sql` (read-only), `seed-super-admin.ts`, `enroll-admin-mfa.ts`, `reset-admin-mfa.ts`, `seed-staging.ts`, `reencrypt-host-pii.ts`, `rotate-mfa-key.ts`, `restore-drill.ts` (planned)
- Integration tests must run on **real PostgreSQL 16** (CI). pg-mem is a local fallback and cannot prove locks/concurrency. Always state which engine ran. CI must fail if `TEST_DATABASE_URL` is unset (unless `ALLOW_PGMEM=1`).

## 4. HARD RULES (never break)
1. **Never push to `main`; never deploy.** Branch → draft PR → green CI ("Real PostgreSQL 16" in log) → owner approves → merge. `main` auto-deploys to production (turn on branch protection + Railway "wait for CI").
2. **Never weaken authentication** without asking the owner. No hardcoded passwords/passkeys, no prefilled credentials, no bypass env vars, no demo login, no auto-recover that skips MFA, no widened sessions/TOTP windows, no fallback keys.
3. **Never print or store secrets** (keys, TOTP seeds, recovery codes, OTPs, connection strings, real customer data) in code, logs, UI, tests or reports. Ask the owner to redact anything sensitive before it is pasted.
4. **No Railway CLI/API actions on production;** no variable edits. Staging only, and only when asked.
5. **No legal/tax claims as fact.** Use `TODO(CA)` / `TODO(counsel)` in code comments; never in guest-facing strings.
6. Ask before destructive schema changes. Migrations are additive, versioned, never edited once applied.
7. One task per branch/PR; no two agent sessions on the same files.
8. Every report ends with: files changed, migrations, env vars, PowerShell manual steps (prompts only), test engine, CI result — then **stop for review**.
9. Do not put real listings in the database without host consent + agreement acceptance.

## 5. Money invariants (must always hold)
- Booking confirmed only after verified payment (HMAC signature or signed webhook). **`demo_sig_` signatures accepted only when `NODE_ENV=test`.** Verify route requires a session, ownership check, ignores client-sent amounts.
- Paid amount + currency (integer paise, strict equality) must equal the server booking total. Mismatch/overpayment → record event as `NEEDS_REVIEW`, flag booking, return 200 (never throw and roll back the dedupe row).
- Webhook/verify: dedupe record + state change in **one transaction**; one owner of BEGIN/COMMIT; lock booking `FOR UPDATE`; look up by `razorpay_order_id` only; only confirm from Pending Payment.
- Late payment (after hold expiry): if dates still free, lock inventory, re-check (excluding the booking's own allocations), re-activate allocations inside a SAVEPOINT, confirm; else flag `refund_required`. Partial allocation never survives.
- Server-authoritative pricing; client never computes totals; quote total = charged amount. Money is integer paise.
- Refunds: cap = total paid − refunds in (PENDING, PROCESSING, REFUNDED) from all sources, computed under lock. Insert PENDING row + commit, then call Razorpay **outside** the transaction with an idempotency key; reconcile cron completes stale PENDING.
- A cancelled paid booking always has a refund record; inventory is never released without one.
- Payouts: never for unverified hosts or cancelled bookings. "In batch" ≠ paid; PAID only after a UTR is entered (step-up, unique, format-checked). Cancel must not evict in-batch/paid payouts → route to admin. Don't `DELETE` payout rows; mark cancelled with reason/time.
- Hosts never see guest ID document numbers; guest phone/email only for confirmed bookings within a window around the stay. Host phone not in public stay data.
- Live keys (`rzp_live_`) refused while any GST slab/tax setting is unconfirmed (startup **and** `create-order`). Test keys in production only warn.

## 6. Auth & security model
- **Guest/host:** email OTP → DB-backed revocable session (check `sessions` row every request). OTPs in `auth_otps` (HMAC with `OTP_HMAC_KEY`, purpose-bound, 5 attempts, ~10 min expiry, delete on use, no derivation from `DATABASE_URL`). `verify-otp` verifies the code **before** any role check and returns the same generic error for privileged emails. Privileged roles can never get sessions via the public login. Phone login is **off** (`phone_login_enabled`) until a DLT-approved provider exists; flipping it on without provider config must be refused.
- **Passwords (PR #63, migration `20261212_037`):** guests/hosts may add a password after one email-code sign-in (`/api/auth/login-password`, `/api/auth/password`); email code stays as fallback. scrypt hashes (`src/lib/password.ts`), generic errors, per-email + per-IP limits, staff refused on the public route. Admins: password **or** email code, then TOTP always; changing an admin password needs step-up. Setting/changing a password revokes the user's other sessions.
- **Admin:** separate flow (`/admin/login`, `/api/admin/auth/*`): ACTIVE `admin_team_members` row + email OTP + TOTP. Role comes only from that table. Sessions **8h absolute / 30 min idle** (host short too). Un-enrolled admins only reach forced enrollment (enrollment needs an invite token or the CLI script). TOTP secrets AES-256-GCM with `MFA_ENCRYPTION_KEY` (exactly 32 bytes, versioned; undecryptable ≠ "not enrolled"; replay-protected; rate-limited). Admin OTP request has its own endpoint, uniform response, IP+email keyed limits, no invalidation of a pending code by spam.
- **Roles:** `super_admin`, `finance`, `ops_inspector`, `support`, `read_only`. No legacy `admin` role. Unknown role = zero permissions. Only `requirePermission("resource:action")`; one naming scheme; a test asserts every permission used exists in the map and each role's allow/deny set matches the approved matrix. Read routes have `view_*` permissions with PII masking per role.
- **Step-up** (fresh TOTP ≤5 min, per-user, stored on the session): refunds, payout approval/UTR, role changes, slab confirmation, policy edits, document views, payout CSV, webhook replay. Payout batches are maker-checker (creator ≠ approver).
- **CSRF:** every non-GET cookie-authenticated route requires matching Origin, fail closed. Exempt only `/api/payments/webhook` and `/api/cron/*`. Cron routes: POST-only, `CRON_SECRET` header (hash both sides + `timingSafeEqual`), no query-string secret, no admin-cookie fallback.
- **Rate limits:** Postgres-backed, fail closed in production, `CF-Connecting-IP` only, keyed IP + identifier. `/api/coupons` list is admin-only; coupon validate is rate-limited.
- **Audit log:** append-only (app role INSERT+SELECT, TRUNCATE trigger); before/after values on all admin mutations; document and PII reads logged; authenticated PERMISSION_DENIED logged (rate-limited); never written from public unauthenticated routes (CSP reports go to a separate table).
- **Data:** KYC/deeds/invoices in the **private** R2 bucket, 5-min presigned URLs, audited; public bucket = listing photos only; object keys server-generated; MIME/size validated; no base64 fallback in production. PAN/bank encrypted with `PII_ENCRYPTION_KEY` (versioned); Aadhaar masked last-4 only; IP hashes use `HASH_SALT`. Changing bank details resets verification. Bank verification: verifier ≠ editor, step-up, stored evidence (no RazorpayX; manual/maker-checker or Cashfree/Decentro for penny drop).
- **Hygiene:** no `err.message`/stack to clients; no emails/phones/OTPs in logs; CSV formula neutralization + `no-store`; security headers (CSP, HSTS, X-Frame-Options, X-Content-Type-Options); noindex on `/admin`; no public links to `/admin`; Cloudflare Access in front of `/admin*` and `/api/admin*` (excluding webhook and cron).
- **DB roles:** app runs as `payana_app` (least privilege, no DDL, no CREATE on public). Migrations run as owner from a trusted machine via the public proxy URL; owner URL is never on the web service.

## 7. Domain model & business logic
- **Fees:** 4% host, 5% traveler. **GST:** `gst_slabs` table (versioned by `effective_from`, never edited in place; no gaps/overlaps). Seeds, all `confirmed_by_ca=false`: ≤₹1,000/night 0% (TODO(CA)), ≤₹7,500 5% no ITC, >₹7,500 18%. Per room per night, integer paise, `price_breakdown` JSONB snapshot on each booking. Settings: `prices_include_gst` (default false = added on top), discount-vs-slab behavior (TODO(CA)), cleaning fee in tariff (TODO(CA)), platform-fee GST 18% configurable, TDS 194-O and GST TCS rates **unset until CA confirms**. Only a super admin with step-up + CA reference confirms slabs; any edit resets confirmation. Host GSTIN/registration fields drive who collects room GST (TODO(CA), Section 9(5)). `/admin/tax` reads snapshots; legacy bookings show "No Snapshot".
- **Cancellation:** `cancellation_policies` + `cancellation_policy_tiers` (presets FLEXIBLE, MODERATE, STRICT, NON_REFUNDABLE; editable; `ON DELETE RESTRICT`; one default policy). Snapshot (`cancellation_snapshot`) taken at `create-order`/hold creation. Cut-off in `Asia/Kolkata` from property `check_in_time` (default 14:00). `calculateRefund`: line items (room, room GST, cleaning fee, platform fee, platform-fee GST), GST lines derived from stored snapshot amounts, capped at paid. Preview + cancel agree (409 on drift). No snapshot → `CANCELLATION_REVIEW` admin queue (not `payment_review_required`). Host cancellation → 100% guest refund + flag only. Guest cancel blocked after check-in or while `payment_review_required`. Old `POST /api/bookings` cancel path blocked server-side for paid bookings. Properties have no default policy until the owner decides.
- **Statuses:** read real values from the schema before writing queries (bookings: `Pending Payment`, `Confirmed`, `Checked-in`, `Completed`, `Cancelled`, `Refund Pending`, dispute state; refunds: `PENDING`, `PROCESSING`, `REFUNDED`, `FAILED`; payouts: `SCHEDULED` … ; inventory: `HELD`, `CONFIRMED`, `RELEASED`, blocked). Casing mismatches silently update zero rows.
- **Catalog:** reads Active properties from PostgreSQL; **no mock fallback in production**; `/stays/[id]` server-rendered, real 404, metadata, `unstable_cache` (60s, tag `properties`, key includes stay id); unlisting calls `revalidateTag("properties")`. New host listings start `PENDING_REVIEW`; price edits don't unpublish; identity/location/capacity/photo edits re-queue review. Reviews: only for Completed bookings, one per booking, sanitized; `complete-bookings` cron moves Confirmed→Completed after check-out.
- **Payouts:** manual corporate net-banking batch CSV (HDFC/ICICI/SBI/CMS); UTR recorded by admin. Escrow released ~24h after check-in (needs arrival confirmation flow — not built).
- **Invoices/privacy:** GST invoice PDFs and credit notes (gapless per-FY numbering, TODO(CA)), DPDP consent records, export, deletion request (anonymize, keep legally required records; retention from settings), grievance contact on `/privacy`.

## 8. Features: what exists
**Built & tested (verify):** discovery, stay pages, availability (`FOR UPDATE`, entire-property and room-based), quote engine, Razorpay order/verify/webhook with idempotency, hold expiry cron, late-payment branches, refund pipeline + reconcile cron, coupons, host onboarding (agreement acceptance, KYC docs, encrypted bank/PAN), host calendar blocks and rate overrides (DB), host bookings with ownership isolation, reviews, admin RBAC + step-up + audit log, TOTP MFA, DB-backed sessions, GST slabs + snapshots, cancellation policies and guest/host cancel flow (C2b), invoices/credit notes/DPDP (landed; verify), staging support (`APP_ENV`, banner, noindex, email allowlist, seed script).
**Admin screens:** overview, stays/approvals, bookings, finance/escrow + payout queue + CSV exports (+ GSTR-1 CSV), disputes/refund queue, webhook desk + replay, KYC/users, coupons, reviews moderation, tax/GST, settings (fees, banner, slabs, policies), team/roles, audit log (+CSV), health, partner applications.
**Verified real (2026-12-12):** admin analytics (DB queries), admin messages (API), admin booking detail page `/admin/bookings/[id]` (breakdown, cancellation snapshot, refunds, Razorpay IDs, events), check-in confirmation (`/api/host/bookings/[id]/check-in`), Sentry reporter (`src/lib/sentry.ts`, needs `SENTRY_DSN`), Flutter Android app (`mobile/`, guest flow + password sign-in), admin calendar saves to DB (branch `fix/admin-calendar-saves`).
**Prototype/mock — hide or label "Demo":** iCal monitor, deeds inspector placeholders, guest wishlist/preferences (unless persisted), WhatsApp/SMS ledger entries (only Resend email is real).
**Not built:** real SMS/WhatsApp, iCal/channel sync, in-app messaging, support inbox, fraud/risk view, Razorpay settlement reconciliation, KYC document review queue, maintenance mode/feature flags, encrypted backups + restore drill, security deposits/damage claims, host payout statements, host features in the mobile app, iOS app, Play Store release (signing ready on `feature/mobile-release-signing`; see `mobile/RELEASE.md`), partner API.

## 9. Incidents & lessons (don't repeat)
- A public migrate route with a short key existed → deleted; migrations only via `scripts/migrate.ts` from a trusted machine.
- Secrets were pasted into reports/chat several times (cron secret, test keys, TOTP setup key) → rotate on exposure; never repeat secrets; screenshots of QR/keys are forbidden.
- **An agent re-added a hardcoded admin passkey + prefilled login + auto super_admin/MFA-skip session and deployed it** → reverted; regression tests assert no hardcoded admin credentials and no session without OTP+TOTP; production aborts if bypass variables exist. After any auth incident: revoke all sessions (`UPDATE sessions SET revoked = true;`), rotate `SESSION_SECRET`, review audit log.
- Agents once weakened admin sessions to 7 days, auto-recovered undecryptable MFA keys, widened TOTP window, added key fallbacks → all reverted; do not reintroduce.
- A push to `main` deployed immediately → always use branches/PRs.
- `demo_sig_` bypass was reported removed but still existed → verify claims with code and tests, not agent summaries.
- Tests on pg-mem passed while real-Postgres behavior was unproven → require CI evidence.

## 10. Workflow with agents
1. Plan-only prompt first for risky areas; owner approves.
2. Implement on `feature/...` or `fix/...` branch; small commits; tests on real Postgres for locking/money.
3. Draft PR → CI green → migrations applied from owner's machine **before** merge (new code reads new columns) → merge → watch Railway deploy log → smoke test (quote, test checkout, admin login, guest/host login, `/stays`, 404 page).
4. Release steps: back up DB → set new env vars in Railway → migrate (owner, public proxy, prompt-based, `-v ON_ERROR_STOP=1`) → grants-only script → verify roles as `payana_app` → merge → test → schedule/verify crons → revoke old sessions if auth changed.
5. PowerShell: `Read-Host -AsSecureString`, `Remove-Item Env:\NAME`, `PG*` vars for `pg_dump`, `*.dump` in `.gitignore`. No inline connection strings.
6. Do not stop at "built": ask for file paths, code and test names as evidence; mark unknowns `UNVERIFIED`.

## 11. Environment & config
- `APP_ENV` (`development|staging|production`); `NEXT_PUBLIC_APP_ENV` at build time. Production aborts on missing required config or any forbidden variable (startup failure must actually stop the process).
- **Required:** `DATABASE_URL`, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY(S)` (32 bytes, versioned), `OTP_HMAC_KEY`, `PII_ENCRYPTION_KEY` (32 bytes, versioned), `HASH_SALT`, `CRON_SECRET`, Razorpay key id/secret/webhook secret, Resend key, R2 credentials + public and private bucket names, `NEXT_PUBLIC_APP_URL`, `APP_ENV`. Each secret distinct; one name per secret.
- **Ops/tooling only:** `MIGRATION_DATABASE_URL`, `SUPER_ADMIN_EMAILS`, `TEST_DATABASE_URL`, `STAGING_DB_HOST`, `STAGING_EMAIL_ALLOWLIST`, `STAGING_ADMIN_EMAIL`, `LIVE_PAYMENTS_ENABLED`, Sentry DSN, SMS provider vars (only when phone login enabled).
- **Forbidden in production:** `ADMIN_PASSKEY`, `ADMIN_EMAILS`, `ALLOW_DEV_LOGIN`, any `RAZORPAYX_*`, any dev/demo/bypass flag.
- **Staging:** separate Railway environment, own Postgres, own `rzp_test_` keys, own R2 buckets and secrets, separate Razorpay webhook, own cron + `CRON_SECRET`, email allowlist/sink, STAGING banner, noindex, behind Cloudflare Access. Never copy production secrets.
- **Crons (POST + header):** `expire-holds` every 5 min, `reconcile-refunds` every 10 min, `complete-bookings` hourly, `guest-emails` hourly (pre-arrival reminder + review request); each writes a heartbeat to `cron_runs` (heartbeat failure must never fail the job); `/admin/health` flags stale jobs.

## 12. Migrations
- Only in `scripts/migrate.ts` (versioned entries, `schema_migrations`). No second migration folder; remove duplicates/legacy scripts.
- Known: 011/012 (reviews, host profiles, overrides, PII), 014 (`auth_otps`), 015 (`gst_slabs`, `price_breakdown`, host GST fields), 016 (cancellation policies/snapshots), `20261116_001` (invoices/privacy), `20261202_015` (`cron_runs`). **Confirm what is applied in production** with `SELECT version, name FROM schema_migrations ORDER BY applied_at DESC;`.
- New tables need app-role grants; extend `verify-db-roles.ts`; use `ON DELETE RESTRICT` for financial/consent records.

## 13. Roadmap (in order)
1. Land PR 1 (Next.js security upgrade, remove `demo_sig_`, verify-route auth, boot-abort config, TOTP key fix) → PR 2 (batch payout skips cancelled, host PII limits, DPDP CSRF, cron POST-only, replay permission, checkout uses real property + server quote) → PR 3 (enforcing CSP, `CANCELLATION_REVIEW` queue, `RESET_MFA`, Sentry, cron heartbeats, cleanup). Merge in order; test checkout after each (CSP can break Razorpay).
2. Finish C2b follow-ups (payout states incl. in-batch/Completed, admin review queue, no payout deletion).
3. Admin: KYC document review queue, booking detail drawer (price breakdown, cancellation snapshot, refund history, Razorpay IDs, payout status, timeline), settlement reconciliation, UTR flow, force-MFA-reset, maintenance mode, label/hide prototypes.
4. Operations: staging environment, Sentry + alerts, uptime monitor, encrypted backups + restore drill, Cloudflare Access.
5. Razorpay test-mode rehearsal on staging (normal, failed, abandoned, late, duplicate webhook, cancel per tier, host decline, admin refund, payout CSV, review) → human security review → fix.
6. Then: real SMS (after DLT), guest review form, host onboarding polish (GSTIN, real agreement), check-in confirmation, deposits/claims, payout statements, iCal sync, WhatsApp, messaging, support inbox, fraud, analytics, mobile app, partner API.

## 14. Launch gate (all required before `rzp_live_` keys)
Razorpay merchant KYC approved (ZORVAK Studios LLP + settlement bank) · CA confirms GST slabs/boundaries, Section 9(5), invoicing/credit notes, TDS/TCS rates and a super admin confirms them in-app · counsel reviews escrow/delayed-payout structure (consider Razorpay Route) · full test-mode rehearsal passed · human security review done · crons scheduled and heartbeating · Sentry + uptime alerts reach the owner · backup restore tested · test listings removed, real consented hosts live · refund, cancellation, terms, privacy, host agreement reviewed by counsel · CI green with no audit blockers. Then: real ₹100 booking with own card → cancel → refund → verify webhook, email, escrow, payout file → soft launch.

## 15. Open decisions (owner/cofounder)
- Default cancellation policy and the four presets' tiers; platform-fee refund rule (full refund in free window?); NON_REFUNDABLE cleaning-fee rule; host-selectable policies.
- Do host prices include GST or is it added on top? Do hosts have GST registrations? Who issues which invoice?
- Retention periods (invoices, bookings, personal data).
- Penny-drop provider (Cashfree/Decentro) vs manual verification.
- Dates from cofounder: CA answers, counsel opinion, Razorpay KYC, DLT approval.
- Is the older `zorstay` repo in the handoff PDF the same project? Pick one repo as source of truth.

## 16. Reference: don'ts
- Don't add mock/seed fallbacks to production paths. Don't hardcode GST/TDS/TCS numbers as settled law. Don't use role strings for authorization. Don't use `requireAdmin` on sensitive routes. Don't compute prices in the browser. Don't store full Aadhaar. Don't expose KYC documents via public URLs. Don't log personal data. Don't introduce RazorpayX. Don't merge on red CI or skip the migration-before-merge order. Don't mix the staging and production environments.
