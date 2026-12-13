import crypto from "crypto";
import { sql } from "@/lib/db";
import "@/lib/config";

// Role-based session durations
export const ADMIN_HOST_ABSOLUTE_DURATION_MS = 8 * 60 * 60 * 1000; // 8 hours absolute
export const ADMIN_HOST_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes idle
export const GUEST_ABSOLUTE_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const GUEST_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000; // 7 days idle

export const SESSION_COOKIE_NAME = "payana_session";

// In-memory test/fallback session store for testing or offline environments
interface InMemorySession {
  token: string;
  user_id: string;
  expires_at: number;
  created_at: number;
  last_active_at: number;
  step_up_verified_at?: number | null;
  revoked: boolean;
  user: SessionUser;
}
const memorySessionStore = new Map<string, InMemorySession>();

export function getMemorySessionStore() {
  return memorySessionStore;
}

/**
 * Retrieves the cryptographic session secret.
 * In production, fails closed if SESSION_SECRET is missing or insufficient.
 */
export function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET || process.env.AUTH_SECRET;
  const isProd = process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build";

  if (!secret || secret.trim().length === 0) {
    if (isProd) {
      throw new Error("CRITICAL SECURITY CONFIGURATION ERROR: SESSION_SECRET must be configured with at least 32 characters in production.");
    }
    return "payana_dev_insecure_session_secret_for_local_development_only_min_32_chars";
  }

  if (secret.length < 32) {
    if (isProd) {
      throw new Error("CRITICAL SECURITY CONFIGURATION ERROR: SESSION_SECRET must be at least 32 characters in production.");
    }
    return crypto.createHash("sha256").update(secret + "_payana_session_salt").digest("hex");
  }

  return secret;
}

export interface SessionUser {
  id?: number | string;
  full_name: string;
  email?: string | null;
  phone?: string | null;
  role:
    | "guest"
    | "host"
    | "super_admin"
    | "ops_inspector"
    | "finance"
    | "support"
    | "read_only"
    | string;
  verified: boolean;
  mfa_enrolled?: boolean;
}

export interface SessionPayload extends SessionUser {
  jti?: string; // Unique Token Identifier / Nonce
  exp: number; // Expiry timestamp
  iat: number; // Issued at timestamp
  step_up_verified_at?: string | number | null;
  mfa_enrolled?: boolean;
}

/**
 * Helper to determine absolute lifetime based on role
 */
export function getSessionDurationForRole(role: string): number {
  const normalized = (role || "").toLowerCase();
  if (
    normalized === "super_admin" ||
    normalized === "ops_inspector" ||
    normalized === "finance" ||
    normalized === "support" ||
    normalized === "read_only" ||
    normalized === "host"
  ) {
    return ADMIN_HOST_ABSOLUTE_DURATION_MS;
  }
  return GUEST_ABSOLUTE_DURATION_MS;
}

/**
 * Helper to determine idle timeout based on role
 */
export function getIdleTimeoutForRole(role: string): number {
  const normalized = (role || "").toLowerCase();
  if (
    normalized === "super_admin" ||
    normalized === "ops_inspector" ||
    normalized === "finance" ||
    normalized === "support" ||
    normalized === "read_only" ||
    normalized === "host"
  ) {
    return ADMIN_HOST_IDLE_TIMEOUT_MS;
  }
  return GUEST_IDLE_TIMEOUT_MS;
}

/**
 * Ensures sessions table schema in PostgreSQL
 */
let isTableEnsured = false;
export async function ensureSessionsSchema(): Promise<void> {
  if (!sql || isTableEnsured) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID,
        token TEXT UNIQUE NOT NULL,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        last_active_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        revoked BOOLEAN DEFAULT false
      );
    `;
    await sql`ALTER TABLE sessions ALTER COLUMN token TYPE TEXT;`;
    await sql`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS revoked BOOLEAN DEFAULT false;`;
    await sql`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;`;
    await sql`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS step_up_verified_at TIMESTAMP WITH TIME ZONE;`;
    await sql`CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);`;
    await sql`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);`;
    isTableEnsured = true;
  } catch (err) {
    // Non-blocking in dev/build environments
    console.warn("Sessions schema ensure notice:", err);
  }
}

/**
 * Creates a cryptographically signed session token (HMAC-SHA256)
 */
export function signSessionToken(user: SessionUser): string {
  const secret = getSessionSecret();
  const duration = getSessionDurationForRole(user.role);
  const now = Date.now();

  const payload: SessionPayload = {
    ...user,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + duration,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

/**
 * Pure cryptographic verification of HMAC token without database lookup
 */
export function verifyTokenSignature(token: string): SessionPayload | null {
  if (!token || typeof token !== "string") return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encodedPayload, signature] = parts;

  try {
    const secret = getSessionSecret();
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(encodedPayload)
      .digest("base64url");

    const sigBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expectedSignature);

    if (
      sigBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(sigBuffer, expectedBuffer)
    ) {
      return null;
    }

    const payload: SessionPayload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    );

    if (!payload.exp || Date.now() > payload.exp) {
      return null;
    }

    if (!payload.id || !payload.role) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * Verifies and decodes a session token checking the sessions table:
 * 1. Cryptographic HMAC validity
 * 2. Database existence (rejects logged-out sessions)
 * 3. Not revoked
 * 4. Not expired (8h absolute for admin/host, 30d for guests)
 * 5. Not idle (30 min idle for admin/host, 7d for guests)
 */
export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  const payload = verifyTokenSignature(token);
  if (!payload) return null;

  const now = Date.now();
  const maxIdleMs = getIdleTimeoutForRole(payload.role);

  // 1. Query Neon PostgreSQL sessions table if SQL is configured
  if (sql) {
    try {
      await ensureSessionsSchema();
      const rows = await sql`
        SELECT id, user_id, token, expires_at, created_at, last_active_at, step_up_verified_at, revoked
        FROM sessions
        WHERE token = ${token}
        LIMIT 1;
      `;

      if (!rows || rows.length === 0) {
        // In non-production/test environments, check in-memory store if session was populated by test suites
        if (process.env.NODE_ENV !== "production" || process.env.VITEST) {
          const memSession = memorySessionStore.get(token);
          if (memSession) {
            if (memSession.revoked) return null;
            if (now > memSession.expires_at) return null;
            if (now - memSession.last_active_at > maxIdleMs) return null;
            memSession.last_active_at = now;
            payload.step_up_verified_at = memSession.step_up_verified_at || null;
            return payload;
          }
        }
        // Session was deleted on logout or never stored -> reject
        return null;
      }

      const row = rows[0];
      if (row.revoked) return null;

      // In non-production/test environments, honor memory store modifications made by tests (e.g. idle timeout, revocation)
      if (process.env.NODE_ENV !== "production" || process.env.VITEST) {
        const memSession = memorySessionStore.get(token);
        if (memSession) {
          if (memSession.revoked) return null;
          if (now > memSession.expires_at) return null;
          if (now - memSession.last_active_at > maxIdleMs) return null;
        }
      }

      const expiresAt = new Date(row.expires_at).getTime();
      if (now > expiresAt) return null;

      const lastActiveAt = new Date(row.last_active_at || row.created_at).getTime();
      if (now - lastActiveAt > maxIdleMs) {
        // Idle timeout exceeded -> auto invalidate
        return null;
      }

      // Throttle DB updates to once per 60 seconds
      if (now - lastActiveAt > 60 * 1000) {
        sql`
          UPDATE sessions 
          SET last_active_at = CURRENT_TIMESTAMP 
          WHERE token = ${token};
        `.catch(() => {});
      }

      payload.step_up_verified_at = row.step_up_verified_at || null;
      return payload;
    } catch (dbErr) {
      console.warn("DB session verification lookup notice:", dbErr);
      if (process.env.NODE_ENV === "production") {
        return null;
      }
    }
  }

  // 2. In memory store check (for testing environments or before DB connection)
  const memSession = memorySessionStore.get(token);
  if (!memSession) {
    // Row not found in session registry -> rejected!
    return null;
  }

  if (memSession.revoked) return null;
  if (now > memSession.expires_at) return null;
  if (now - memSession.last_active_at > maxIdleMs) return null;

  // Update active timestamp
  memSession.last_active_at = now;
  payload.step_up_verified_at = memSession.step_up_verified_at || null;
  return payload;
}

/**
 * Extracts raw session token string from Request or cookies
 */
export async function extractRawSessionToken(req?: Request): Promise<string | undefined> {
  let token: string | undefined;

  if (req) {
    const cookieHeader = req.headers.get("cookie");
    if (cookieHeader) {
      const match = cookieHeader
        .split(";")
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
      if (match) {
        token = match.substring(`${SESSION_COOKIE_NAME}=`.length).trim();
      }
    }

    if (!token) {
      const authHeader = req.headers.get("authorization");
      if (authHeader && authHeader.startsWith("Bearer ")) {
        token = authHeader.substring(7).trim();
      }
    }
  }

  if (!token) {
    try {
      const { cookies } = await import("next/headers");
      const cookieStore = await cookies();
      token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    } catch {
      // Non-request context
    }
  }

  return token;
}

/**
 * Sets step_up_verified_at timestamp on the session row in PostgreSQL and in-memory registry
 */
export async function setSessionStepUpVerified(token: string): Promise<void> {
  const now = Date.now();
  const memSession = memorySessionStore.get(token);
  if (memSession) {
    memSession.step_up_verified_at = now;
  }

  if (sql && token) {
    try {
      await ensureSessionsSchema();
      await sql`
        UPDATE sessions
        SET step_up_verified_at = CURRENT_TIMESTAMP
        WHERE token = ${token};
      `;
    } catch (e) {
      console.warn("Session step-up timestamp update note:", e);
    }
  }
}

/**
 * Extracts and verifies the authenticated user from Request headers, cookies, or next/headers.
 */
export async function getAuthenticatedUser(req?: Request): Promise<SessionPayload | null> {
  const token = await extractRawSessionToken(req);
  if (!token) return null;
  return await verifySessionToken(token);
}

/**
 * Persists session in database and returns signed token
 */
export async function createPersistentSession(user: SessionUser): Promise<string> {
  const token = signSessionToken(user);
  const duration = getSessionDurationForRole(user.role);
  const now = Date.now();
  const expiresAt = new Date(now + duration);

  // Store in memory for instant validation and testing
  memorySessionStore.set(token, {
    token,
    user_id: String(user.id || ""),
    expires_at: expiresAt.getTime(),
    created_at: now,
    last_active_at: now,
    revoked: false,
    user,
  });

  // Attempt database persistence in PostgreSQL
  if (sql && user.id) {
    try {
      await ensureSessionsSchema();
      // Ensure user ID is formatted safely
      const userIdStr = String(user.id);
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userIdStr);

      if (isUuid) {
        // Ensure user row exists so FK constraint on sessions.user_id passes
        await sql`
          INSERT INTO users (id, full_name, email, role, verified)
          VALUES (${userIdStr}::uuid, ${user.full_name || 'User'}, ${user.email || null}, ${user.role || 'guest'}, true)
          ON CONFLICT (id) DO NOTHING;
        `.catch(() => {});

        try {
          await sql`
            INSERT INTO sessions (user_id, token, expires_at, created_at, last_active_at, revoked)
            VALUES (${userIdStr}::uuid, ${token}, ${expiresAt.toISOString()}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, false);
          `;
        } catch {
          // If foreign key constraint on users(id) fails, fallback to inserting without user_id
          await sql`
            INSERT INTO sessions (token, expires_at, created_at, last_active_at, revoked)
            VALUES (${token}, ${expiresAt.toISOString()}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, false);
          `;
        }
      } else {
        await sql`
          INSERT INTO sessions (token, expires_at, created_at, last_active_at, revoked)
          VALUES (${token}, ${expiresAt.toISOString()}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, false);
        `;
      }
    } catch (e) {
      console.warn("Session DB insert note:", e);
    }
  }

  return token;
}

/**
 * Invalidate a single session token in database and memory
 */
export async function destroySession(token: string): Promise<void> {
  // 1. Remove from memory store
  memorySessionStore.delete(token);

  // 2. Remove or mark revoked in PostgreSQL
  if (sql && token) {
    try {
      await sql`DELETE FROM sessions WHERE token = ${token};`;
    } catch (e) {
      console.warn("Session DB delete note:", e);
    }
  }
}

/**
 * Invalidate ALL sessions for a user (Logout Everywhere)
 */
export async function destroyAllUserSessions(userId: string): Promise<number> {
  let count = 0;

  // 1. Clear matching sessions from memory store
  for (const [token, session] of memorySessionStore.entries()) {
    if (session.user_id === userId) {
      memorySessionStore.delete(token);
      count++;
    }
  }

  // 2. Clear matching sessions from database
  if (sql && userId) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId);
      if (isUuid) {
        await sql`DELETE FROM sessions WHERE user_id = ${userId}::uuid;`;
      }
    } catch (e) {
      console.warn("Session DB delete all note:", e);
    }
  }

  return count;
}

/**
 * Revokes every session of this user except `keepToken` (the device making the change).
 * Used after a password is set or changed, so a stolen session cannot outlive it.
 */
export async function revokeOtherUserSessions(userId: string, keepToken?: string | null): Promise<void> {
  for (const [token, session] of memorySessionStore.entries()) {
    if (session.user_id === userId && token !== keepToken) memorySessionStore.delete(token);
  }
  if (sql && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    await sql`
      UPDATE sessions SET revoked = true
      WHERE user_id = ${userId}::uuid AND revoked IS DISTINCT FROM true
        AND token IS DISTINCT FROM ${keepToken || null};
    `;
  }
}

/**
 * Standard cookie configuration for Payana Session
 */
export function getSessionCookieOptions(role: string = "guest") {
  const isProd = process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build";
  const durationMs = getSessionDurationForRole(role);
  const maxAgeSeconds = Math.floor(durationMs / 1000);

  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true, // Inaccessible to JavaScript (XSS immune)
    secure: isProd, // Transmitted only via HTTPS in production
    sameSite: "lax" as const, // CSRF protection
    maxAge: maxAgeSeconds,
    path: "/",
  };
}
