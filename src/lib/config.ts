/**
 * Environment & Security Configuration Validator
 * Handles APP_ENV (development | staging | production) and validates
 * zero dev fallbacks in production.
 */

export type AppEnv = "development" | "staging" | "production";

let appEnvWarningLogged = false;

/**
 * Resolves current application environment.
 * If APP_ENV is unset, logs a loud warning for ONE release and falls back to NODE_ENV.
 */
export function getAppEnv(): AppEnv {
  const rawEnv = process.env.APP_ENV?.trim().toLowerCase();
  if (rawEnv === "production" || rawEnv === "staging" || rawEnv === "development") {
    return rawEnv;
  }

  // Graceful transition for ONE release when APP_ENV is unset:
  if (
    !appEnvWarningLogged &&
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    console.warn(
      "\n====================================================================================\n" +
      "⚠️  [DEPRECATION / CONFIG WARNING] APP_ENV is unset!\n" +
      "   Falling back to NODE_ENV ('production') for ONE transition release.\n" +
      "   Action required: Add APP_ENV=production to Railway environment variables.\n" +
      "   In future releases, production startup will fail-closed if APP_ENV is missing.\n" +
      "====================================================================================\n"
    );
    appEnvWarningLogged = true;
  }

  return process.env.NODE_ENV === "production" ? "production" : "development";
}

export function isProduction(): boolean {
  return getAppEnv() === "production";
}

export function isStaging(): boolean {
  return getAppEnv() === "staging";
}

export function isDevelopment(): boolean {
  return getAppEnv() === "development";
}

/**
 * Positive staging verification helper.
 * STAGING_DB_HOST (host, port, database name) must match DATABASE_URL exactly for staging runs and for seed-staging.
 * Format examples:
 *   STAGING_DB_HOST="staging-db.internal:5432/railway"
 *   STAGING_DB_HOST="staging-proxy.example.com:12345/railway"
 */
export function verifyStagingDatabaseTarget(
  dbUrl: string,
  expectedTarget?: string
): { valid: boolean; error?: string } {
  const target = (expectedTarget || process.env.STAGING_DB_HOST || "").trim();

  if (!target) {
    return {
      valid: false,
      error:
        "CRITICAL: STAGING_DB_HOST must be configured in staging environment (e.g. host:port/database) to prevent running against the wrong database.",
    };
  }

  if (!dbUrl || !dbUrl.trim()) {
    return {
      valid: false,
      error: "CRITICAL: DATABASE_URL is not set.",
    };
  }

  try {
    const parsed = new URL(dbUrl);
    const hostPort = parsed.host;
    const dbName = parsed.pathname.replace(/^\//, "");
    const actualTarget = `${hostPort}/${dbName}`.toLowerCase();
    const actualTargetWithoutPort = `${parsed.hostname}/${dbName}`.toLowerCase();

    // Clean expectedTarget: strip protocol or credentials if accidentally provided
    const cleanTarget = target
      .toLowerCase()
      .replace(/^postgres(ql)?:\/\//, "")
      .replace(/^.*@/, "")
      .replace(/^\//, "")
      .replace(/\/$/, "");

    const matches =
      actualTarget === cleanTarget ||
      actualTargetWithoutPort === cleanTarget ||
      (parsed.hostname.toLowerCase() === cleanTarget.split("/")[0].split(":")[0] &&
        dbName.toLowerCase() === cleanTarget.split("/")[1]);

    if (!matches) {
      return {
        valid: false,
        error: `CRITICAL SAFETY REFUSAL: DATABASE_URL target does not match STAGING_DB_HOST. Expected target: '${cleanTarget}', but DATABASE_URL points to '${actualTarget}'.`,
      };
    }

    return { valid: true };
  } catch (err: any) {
    return {
      valid: false,
      error: `CRITICAL: Failed to parse DATABASE_URL for staging verification: ${err.message}`,
    };
  }
}

/**
 * Validates staging environment invariants:
 * - Positive check: STAGING_DB_HOST must match DATABASE_URL exactly
 * - Refuses live Razorpay credentials (must use rzp_test_*)
 */
export function validateStagingConfig() {
  if (getAppEnv() !== "staging") return;

  const errors: string[] = [];

  // 1. Positive check: STAGING_DB_HOST must match DATABASE_URL exactly
  const dbUrl = process.env.DATABASE_URL || "";
  const dbCheck = verifyStagingDatabaseTarget(dbUrl);
  if (!dbCheck.valid && dbCheck.error) {
    errors.push(dbCheck.error);
  }

  // 2. Prohibit live Razorpay credentials in staging
  const rzpKey = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "";
  if (rzpKey.startsWith("rzp_live_")) {
    errors.push(
      "CRITICAL: Live Razorpay credentials (rzp_live_*) detected in staging! Staging must strictly use test credentials (rzp_test_*)."
    );
  }

  if (errors.length > 0) {
    const errorMsg =
      `\n=======================================================\n` +
      `FATAL STAGING CONFIGURATION ERROR (FAIL-CLOSED):\n` +
      errors.map((e) => `  ✗ ${e}`).join("\n") +
      `\n=======================================================\n`;
    console.error(errorMsg);
    throw new Error(errorMsg);
  }
}

/**
 * Production Configuration Validator
 * Requirement 6: The application must refuse to start in production if
 * SESSION_SECRET, MFA_ENCRYPTION_KEY, CRON_SECRET or RAZORPAY_* are missing
 * (zero dev fallbacks allowed in production).
 */
export function validateProductionConfig() {
  const currentEnv = getAppEnv();

  // If running in staging, run staging validation instead
  if (currentEnv === "staging") {
    validateStagingConfig();
    return;
  }

  // Only validate production when environment resolves to production
  if (currentEnv !== "production") return;
  // Skip during build phase so static generation can complete without runtime secrets
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const errors: string[] = [];

  // 1. SESSION_SECRET
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 32) {
    errors.push("SESSION_SECRET must be configured with at least 32 characters.");
  }

  // 2. MFA_ENCRYPTION_KEY
  const mfaKey = process.env.MFA_ENCRYPTION_KEY;
  if (!mfaKey || !mfaKey.trim()) {
    errors.push("MFA_ENCRYPTION_KEY must be configured (32 bytes base64).");
  } else {
    const rawBuffer = Buffer.from(mfaKey, "base64");
    const utf8Buffer = Buffer.from(mfaKey, "utf8");
    if (rawBuffer.length !== 32 && utf8Buffer.length !== 32) {
      errors.push("MFA_ENCRYPTION_KEY must decode to exactly 32 bytes.");
    }
  }

  // 3. PII_ENCRYPTION_KEY (Requirement 4: Isolated 32-byte key for host PAN and bank account data)
  const piiKey = process.env.PII_ENCRYPTION_KEY;
  if (!piiKey || !piiKey.trim()) {
    errors.push("PII_ENCRYPTION_KEY must be configured in production (32 bytes base64).");
  } else {
    const rawBuffer = Buffer.from(piiKey, "base64");
    const utf8Buffer = Buffer.from(piiKey, "utf8");
    if (rawBuffer.length !== 32 && utf8Buffer.length !== 32) {
      errors.push("PII_ENCRYPTION_KEY must decode to exactly 32 bytes.");
    }
    if (mfaKey && piiKey === mfaKey) {
      errors.push("PII_ENCRYPTION_KEY must NOT reuse MFA_ENCRYPTION_KEY (key separation required).");
    }
    if (process.env.SESSION_SECRET && piiKey === process.env.SESSION_SECRET) {
      errors.push("PII_ENCRYPTION_KEY must NOT reuse SESSION_SECRET (key separation required).");
    }
  }

  // 4. HASH_SALT (Requirement 4: Dedicated salt for IP and audit hashes)
  const hashSalt = process.env.HASH_SALT;
  if (!hashSalt || hashSalt.trim().length < 16) {
    errors.push("HASH_SALT must be configured with at least 16 characters in production.");
  } else {
    if (process.env.SESSION_SECRET && hashSalt === process.env.SESSION_SECRET) {
      errors.push("HASH_SALT must NOT reuse SESSION_SECRET.");
    }
    if (mfaKey && hashSalt === mfaKey) {
      errors.push("HASH_SALT must NOT reuse MFA_ENCRYPTION_KEY.");
    }
  }

  // 5. CRON_SECRET
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.trim().length < 16) {
    errors.push("CRON_SECRET must be configured with at least 16 characters.");
  }

  // 6. RAZORPAY Credentials
  const rzpKey = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  if (!rzpKey || rzpKey.includes("Demo") || rzpKey.includes("payanaDemoKey")) {
    errors.push("RAZORPAY_KEY_ID must be configured with valid production credentials.");
  } else if (rzpKey.startsWith("rzp_test_")) {
    // We are still in test mode: allow production to boot with a loud warning
    console.warn(
      "\n====================================================================================\n" +
      "⚠️  [CONFIG WARNING] RAZORPAY_KEY_ID is in TEST MODE (rzp_test_*).\n" +
      "   Production is operating with sandbox payment credentials. Real payments are not being captured.\n" +
      "   Live payments require LIVE_PAYMENTS_ENABLED=1 and rzp_live_* credentials.\n" +
      "====================================================================================\n"
    );
  } else if (rzpKey.startsWith("rzp_live_")) {
    // Live credentials require explicit LIVE_PAYMENTS_ENABLED setting/flag
    const livePaymentsEnabled =
      process.env.LIVE_PAYMENTS_ENABLED === "1" ||
      process.env.LIVE_PAYMENTS_ENABLED === "true";
    if (!livePaymentsEnabled) {
      errors.push(
        "LIVE_PAYMENTS_ENABLED must be set to '1' or 'true' before live Razorpay credentials (rzp_live_*) can be activated in production."
      );
    }
  }

  const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
  if (!rzpSecret || rzpSecret.includes("Demo") || rzpSecret.includes("payanaDemoSecret")) {
    errors.push("RAZORPAY_KEY_SECRET must be configured with valid credentials.");
  }

  const rzpWebhook = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!rzpWebhook || rzpWebhook.includes("Demo") || rzpWebhook.includes("payanaWebhookSecret")) {
    errors.push("RAZORPAY_WEBHOOK_SECRET must be configured with valid credentials.");
  }

  // 7. Forbidden security bypass and unauthorized payout variables in production
  const FORBIDDEN_PROD_VARS = [
    "ALLOW_DEV_LOGIN",
    "ADMIN_PASSKEY",
    "ADMIN_PASSWORD",
    "BYPASS_ADMIN_AUTH",
    "DEV_ADMIN_LOGIN",
    "ALLOW_ADMIN_BYPASS",
    "ADMIN_EMAILS",
    "ADMIN_BYPASS",
    "RAZORPAYX_KEY_ID",
    "RAZORPAYX_KEY_SECRET",
  ];

  for (const varName of FORBIDDEN_PROD_VARS) {
    if (process.env[varName]) {
      const reason = varName.startsWith("RAZORPAYX")
        ? "Host payouts are strictly executed via corporate Net Banking batch CSV. RazorpayX payouts are prohibited."
        : "Security bypasses are prohibited in production.";
      errors.push(
        `Forbidden environment variable detected in production: ${varName}. ${reason}`
      );
    }
  }

  if (errors.length > 0) {
    const errorMsg = `\n=======================================================\n` +
      `FATAL PRODUCTION CONFIGURATION ERROR (FAIL-CLOSED):\n` +
      errors.map((e) => `  ✗ ${e}`).join("\n") +
      `\n=======================================================\n`;
    console.error(errorMsg);
    throw new Error(errorMsg);
  }
}

// Automatically validate on server import if in production runtime
if (
  (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production" || process.env.APP_ENV === "staging") &&
  process.env.NEXT_PHASE !== "phase-production-build" &&
  !process.env.VITEST
) {
  validateProductionConfig();
}
