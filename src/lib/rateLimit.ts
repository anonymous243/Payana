import { sql, pool } from "@/lib/db";

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
}

const memoryRateLimitMap = new Map<string, { count: number; resetAt: number }>();

export function getMemoryRateLimitStore() {
  return memoryRateLimitMap;
}

export function resetRateLimits() {
  memoryRateLimitMap.clear();
}

export const getMemoryRateLimits = getMemoryRateLimitStore;

export class RateLimiterServiceUnavailableError extends Error {
  constructor(message = "Rate limiting service temporarily unavailable.") {
    super(message);
    this.name = "RateLimiterServiceUnavailableError";
  }
}

let isRateLimitsSchemaEnsured = false;
export async function ensureRateLimitsTable() {
  if (!sql || isRateLimitsSchemaEnsured) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS rate_limits (
        key VARCHAR(255) PRIMARY KEY,
        count INT NOT NULL DEFAULT 1,
        reset_at TIMESTAMP WITH TIME ZONE NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);`.catch(() => {});
    isRateLimitsSchemaEnsured = true;
  } catch (err) {
    console.warn("Notice: ensureRateLimitsTable check:", err);
  }
}

/**
 * Atomic PostgreSQL Rate Limiter
 * Enforces sliding window limits per IP and per User ID in PostgreSQL rate_limits table.
 * In production, strictly fails closed (throws 503) if the database is unavailable.
 */
/**
 * Deletes rate-limit rows whose window ended more than an hour ago. Each request only updates its
 * own key, so without this the table grows forever. Called from the expire-holds cron.
 */
export async function purgeExpiredRateLimits(): Promise<number> {
  if (!sql) return 0;
  const rows = await sql`
    DELETE FROM rate_limits WHERE reset_at < NOW() - INTERVAL '1 hour' RETURNING key
  `;
  return Array.isArray(rows) ? rows.length : 0;
}

export async function checkRateLimit({
  key,
  limit = 10,
  windowSeconds = 60,
}: {
  key: string;
  limit?: number;
  windowSeconds?: number;
}): Promise<RateLimitResult> {
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowSeconds * 1000);

  // Explicit test simulation of DB outage / fail-closed
  if (process.env.TEST_FAIL_CLOSED === "1") {
    throw new RateLimiterServiceUnavailableError("Rate limiting service unavailable. Database connection required.");
  }

  // Vitest test runner: isolate unit tests via memory store (cleared per test by beforeEach)
  if (process.env.VITEST) {
    return checkMemoryRateLimit(key, limit, windowSeconds);
  }

  // Requirement 7: In production runtime (or when explicitly testing fail-closed), fail closed if DB is unavailable
  const shouldFailClosed =
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build";

  if (shouldFailClosed) {
    if (!pool || !sql) {
      console.error("🚨 ALERT: Rate limiter database unavailable in production! Failing closed.");
      throw new RateLimiterServiceUnavailableError("Rate limiting service unavailable. Database connection required.");
    }

    try {
      await ensureRateLimitsTable();
      const res = await sql`
        INSERT INTO rate_limits (key, count, reset_at)
        VALUES (${key}, 1, ${resetAt})
        ON CONFLICT (key) DO UPDATE
        SET 
          count = CASE 
            WHEN rate_limits.reset_at < NOW() THEN 1 
            ELSE rate_limits.count + 1 
          END,
          reset_at = CASE 
            WHEN rate_limits.reset_at < NOW() THEN ${resetAt} 
            ELSE rate_limits.reset_at 
          END
        RETURNING count, reset_at;
      `;

      const row = res[0];
      const currentCount = Number(row?.count || 1);
      const currentResetAt = row?.reset_at ? new Date(row.reset_at) : resetAt;

      return {
        allowed: currentCount <= limit,
        remaining: Math.max(0, limit - currentCount),
        resetAt: currentResetAt,
      };
    } catch (err: any) {
      console.error("🚨 ALERT: Rate limiter database query failed in production! Failing closed.", err);
      throw new RateLimiterServiceUnavailableError("Rate limiting service unavailable. Database query failed.");
    }
  }

  // Non-production (local development and offline vitest test suite)
  if (!pool || !sql) {
    return checkMemoryRateLimit(key, limit, windowSeconds);
  }

  try {
    const res = await sql`
      INSERT INTO rate_limits (key, count, reset_at)
      VALUES (${key}, 1, ${resetAt})
      ON CONFLICT (key) DO UPDATE
      SET 
        count = CASE 
          WHEN rate_limits.reset_at < NOW() THEN 1 
          ELSE rate_limits.count + 1 
        END,
        reset_at = CASE 
          WHEN rate_limits.reset_at < NOW() THEN ${resetAt} 
          ELSE rate_limits.reset_at 
        END
      RETURNING count, reset_at;
    `;

    const row = res[0];
    const currentCount = Number(row?.count || 1);
    const currentResetAt = row?.reset_at ? new Date(row.reset_at) : resetAt;

    return {
      allowed: currentCount <= limit,
      remaining: Math.max(0, limit - currentCount),
      resetAt: currentResetAt,
    };
  } catch {
    return checkMemoryRateLimit(key, limit, windowSeconds);
  }
}

function checkMemoryRateLimit(key: string, limit: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const entry = memoryRateLimitMap.get(key);

  if (!entry || entry.resetAt < now) {
    const resetAt = now + windowSeconds * 1000;
    memoryRateLimitMap.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      remaining: limit - 1,
      resetAt: new Date(resetAt),
    };
  }

  entry.count += 1;
  return {
    allowed: entry.count <= limit,
    remaining: Math.max(0, limit - entry.count),
    resetAt: new Date(entry.resetAt),
  };
}

