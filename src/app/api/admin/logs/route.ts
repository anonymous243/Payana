import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { sql } from "@/lib/db";

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  category: "financial" | "property" | "security" | "dispute" | "settings";
  eventType: string;
  actor: string;
  referenceId: string;
  description: string;
  ipAddress: string;
  metadata: Record<string, any>;
}

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "audit:read");
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = new URL(req.url);
    const category = searchParams.get("category");

    let logs: AuditLogEntry[] = [];

    // If DB is connected, fetch real audit logs and booking_events
    if (sql) {
      try {
        // Query audit_logs table if exists
        try {
          const directAuditLogs = await sql`
            SELECT id, category, event_type, actor, reference_id, description, ip_address, metadata, created_at
            FROM audit_logs
            ORDER BY created_at DESC
            LIMIT 100;
          `;
          if (directAuditLogs && directAuditLogs.length > 0) {
            logs = directAuditLogs.map((row: any) => ({
              id: row.id,
              timestamp: new Date(row.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST",
              category: row.category,
              eventType: row.event_type,
              actor: row.actor,
              referenceId: row.reference_id || "N/A",
              description: row.description,
              ipAddress: row.ip_address || "Internal",
              metadata: row.metadata || {},
            }));
          }
        } catch {
          // audit_logs table may not exist yet, fallback to booking_events
        }

        const events = await sql`
          SELECT 
            id,
            booking_id,
            event_type,
            old_status,
            new_status,
            reason,
            metadata,
            created_at
          FROM booking_events
          ORDER BY created_at DESC
          LIMIT 50;
        `;

        if (events.length > 0) {
          const dbLogs: AuditLogEntry[] = events.map((ev: any) => {
            const isFin = ev.event_type.includes("ESCROW") || ev.event_type.includes("PAYMENT") || ev.event_type.includes("DISBURSED");
            const isDisp = ev.event_type.includes("DISPUTE") || ev.event_type.includes("REFUND");
            const isProp = ev.event_type.includes("PROPERTY");
            const isSett = ev.event_type.includes("SETTINGS");

            return {
              id: `EVT-${ev.id.slice(0, 8)}`,
              timestamp: new Date(ev.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST",
              category: isFin ? "financial" : isDisp ? "dispute" : isProp ? "property" : isSett ? "settings" : "security",
              eventType: ev.event_type,
              actor: ev.metadata?.admin || "admin@payana.in",
              referenceId: String(ev.booking_id || "N/A").slice(0, 18),
              description: ev.reason || `Status changed from ${ev.old_status} to ${ev.new_status}`,
              ipAddress: ev.metadata?.ip || "127.0.0.1",
              metadata: ev.metadata || {},
            };
          });

          // Merge without duplicate IDs
          const existingIds = new Set(logs.map((l) => l.id));
          for (const dbl of dbLogs) {
            if (!existingIds.has(dbl.id)) {
              logs.push(dbl);
            }
          }
        }
      } catch (dbErr) {
        console.warn("DB audit logs lookup fallback:", dbErr);
      }
    }

    if (category && category !== "all") {
      logs = logs.filter((l) => l.category === category);
    }

    const counts = {
      total: logs.length,
      financial: logs.filter((l) => l.category === "financial").length,
      property: logs.filter((l) => l.category === "property").length,
      security: logs.filter((l) => l.category === "security").length,
      dispute: logs.filter((l) => l.category === "dispute").length,
      settings: logs.filter((l) => l.category === "settings").length,
    };

    return NextResponse.json({
      success: true,
      logs,
      counts,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch audit logs.", err);
  }
}

