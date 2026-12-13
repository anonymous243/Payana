import { sql } from "@/lib/db";

export interface AuditLogParams {
  category: "financial" | "property" | "security" | "dispute" | "settings" | "support";
  eventType: string;
  actor: string;
  referenceId?: string;
  description: string;
  ipAddress?: string;
  metadata?: Record<string, any>;
  req?: Request;
}

const memoryAuditLogs: AuditLogParams[] = [];

export function getMemoryAuditLogs() {
  return memoryAuditLogs;
}

export function clearMemoryAuditLogs() {
  memoryAuditLogs.length = 0;
}

let isAuditTableEnsured = false;

export async function ensureAuditLogsTable() {
  if (!sql || isAuditTableEnsured) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        category VARCHAR(50) NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        actor VARCHAR(255) NOT NULL,
        reference_id VARCHAR(255),
        description TEXT NOT NULL,
        ip_address VARCHAR(100),
        user_agent TEXT,
        metadata JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);`;
    await sql`CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs(category);`;
    await sql`CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor);`;
    isAuditTableEnsured = true;
  } catch (err) {
    console.warn("Audit logs table schema ensure notice:", err);
  }
}

export function extractClientIp(req?: Request): string {
  if (!req) return "127.0.0.1";

  // Requirement 7: In production, rely exclusively on authoritative CF-Connecting-IP
  const cfConnectingIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfConnectingIp) {
    return cfConnectingIp;
  }

  // In production, reject spoofable x-forwarded-for or x-real-ip
  if (process.env.NODE_ENV === "production") {
    return "unknown";
  }

  // Non-production (dev / test) local fallback
  const xForwarded = req.headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (xForwarded) return xForwarded;

  const xRealIp = req.headers.get("x-real-ip")?.trim();
  if (xRealIp) return xRealIp;

  return "127.0.0.1";
}

export function extractUserAgent(req?: Request): string {
  if (!req) return "Internal / System";
  return req.headers.get("user-agent") || "Unknown Client";
}

/**
 * Writes an immutable security audit entry to the audit_logs table
 */
export async function logAuditEvent(params: AuditLogParams): Promise<void> {
  if (process.env.NODE_ENV !== "production" || process.env.VITEST) {
    memoryAuditLogs.push(params);
  }
  const ip = params.ipAddress || extractClientIp(params.req);
  const ua = extractUserAgent(params.req);
  const metadata = params.metadata || {};

  if (sql) {
    try {
      await ensureAuditLogsTable();
      await sql`
        INSERT INTO audit_logs (
          category,
          event_type,
          actor,
          reference_id,
          description,
          ip_address,
          user_agent,
          metadata,
          created_at
        ) VALUES (
          ${params.category},
          ${params.eventType},
          ${params.actor},
          ${params.referenceId || "N/A"},
          ${params.description},
          ${ip},
          ${ua},
          ${JSON.stringify(metadata)}::jsonb,
          CURRENT_TIMESTAMP
        );
      `;
    } catch (dbErr) {
      console.warn("Failed to write to audit_logs:", dbErr);
    }
  }

  // Also record in booking_events if reference is a booking or reservation
  if (sql && params.referenceId && (params.category === "financial" || params.category === "dispute")) {
    try {
      await sql`
        INSERT INTO booking_events (
          booking_id,
          event_type,
          reason,
          metadata,
          created_at
        ) VALUES (
          ${params.referenceId},
          ${params.eventType},
          ${params.description},
          ${JSON.stringify({ ...metadata, ip, actor: params.actor })}::jsonb,
          CURRENT_TIMESTAMP
        );
      `;
    } catch {}
  }
}

export const writeAuditLog = logAuditEvent;

