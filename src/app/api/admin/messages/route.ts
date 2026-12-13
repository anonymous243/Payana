import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission, verifyCsrfOrigin } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

async function ensureDispatchLogsTable() {
  if (!sql) return;
  await sql`
    CREATE TABLE IF NOT EXISTS admin_dispatch_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_ref VARCHAR(64),
      recipient_name VARCHAR(255) NOT NULL,
      recipient_role VARCHAR(32) NOT NULL DEFAULT 'Guest',
      recipient_contact VARCHAR(255) NOT NULL,
      channel VARCHAR(32) NOT NULL DEFAULT 'Email',
      template_name VARCHAR(255) NOT NULL DEFAULT 'Direct Support Communication',
      stay_title VARCHAR(255),
      destination VARCHAR(255),
      status VARCHAR(32) NOT NULL DEFAULT 'Sent',
      payload_summary TEXT,
      full_body TEXT NOT NULL,
      dispatched_by VARCHAR(255),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `;
}

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "messages:read");
    if (auth.errorResponse) return auth.errorResponse;

    if (!sql) {
      return NextResponse.json({ logs: [] });
    }

    await ensureDispatchLogsTable();

    const rows = await sql`
      SELECT
        id,
        booking_ref,
        recipient_name,
        recipient_role,
        recipient_contact,
        channel,
        template_name,
        stay_title,
        destination,
        status,
        payload_summary,
        full_body,
        dispatched_by,
        created_at
      FROM admin_dispatch_logs
      ORDER BY created_at DESC
      LIMIT 100;
    `;

    return NextResponse.json({ logs: rows });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load communication dispatch logs.", err);
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const auth = await requirePermission(req, "messages:write");
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const {
      bookingRef = "",
      recipientName = "",
      recipientRole = "Guest",
      recipientContact = "",
      channel = "Email",
      templateName = "Direct Support Communication",
      stayTitle = "Payana Support Desk",
      destination = "India",
      fullBody = "",
    } = body;

    if (!String(recipientContact).trim() || !String(fullBody).trim()) {
      return NextResponse.json(
        { error: "recipientContact and fullBody are required." },
        { status: 400 }
      );
    }

    // Only email is connected (Resend). WhatsApp / SMS are refused instead of being logged as "sent".
    if (String(channel) !== "Email") {
      return NextResponse.json({ error: "Only email is connected. WhatsApp and SMS are not set up yet." }, { status: 400 });
    }
    const safeChannel = "Email";
    const safeRole = recipientRole === "Host" ? "Host" : "Guest";
    const cleanContact = String(recipientContact).trim();
    const cleanName = String(recipientName || cleanContact).trim();
    const cleanBody = String(fullBody).trim();
    const summary = cleanBody.length > 110 ? `${cleanBody.slice(0, 107)}...` : cleanBody;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanContact)) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }

    // "Sent" means the email provider accepted it; without a provider key nothing is sent.
    let deliveryStatus: "Sent" | "Failed" = "Failed";

    if (process.env.RESEND_API_KEY) {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          },
          body: JSON.stringify({
            from: process.env.RESEND_FROM_EMAIL || "Payana <support@payana.in>",
            reply_to: "support@payana.in",
            to: [cleanContact],
            subject: `${templateName}${bookingRef ? ` · ${bookingRef}` : ""}`,
            text: cleanBody,
          }),
          signal: AbortSignal.timeout(5000),
        });
        deliveryStatus = res.ok ? "Sent" : "Failed";
      } catch {
        deliveryStatus = "Failed";
      }
    }

    let inserted: any = null;
    if (sql) {
      await ensureDispatchLogsTable();
      const rows = await sql`
        INSERT INTO admin_dispatch_logs (
          booking_ref, recipient_name, recipient_role, recipient_contact,
          channel, template_name, stay_title, destination,
          status, payload_summary, full_body, dispatched_by
        )
        VALUES (
          ${bookingRef || null},
          ${cleanName},
          ${safeRole},
          ${cleanContact},
          ${safeChannel},
          ${String(templateName).trim()},
          ${String(stayTitle).trim()},
          ${String(destination).trim()},
          ${deliveryStatus},
          ${summary},
          ${cleanBody},
          ${auth.user.email || "admin@payana.in"}
        )
        RETURNING *;
      `;
      inserted = rows[0] || null;
    }

    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_MESSAGE_DISPATCHED",
      actor: auth.user.email || "admin@payana.in",
      referenceId: String(bookingRef || inserted?.id || "manual"),
      description: `Dispatched ${safeChannel} message (${templateName}) to ${safeRole} ${cleanName}`,
      req,
      metadata: {
        channel: safeChannel,
        templateName,
        status: deliveryStatus,
      },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({
      success: true,
      status: deliveryStatus,
      log: inserted,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to dispatch communication.", err);
  }
}
