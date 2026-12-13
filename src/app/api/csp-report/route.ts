import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/auditLog";

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    let report: any = null;
    try {
      report = JSON.parse(rawBody);
    } catch {
      report = { raw: rawBody };
    }

    const cspData = report["csp-report"] || report;
    const documentUri = cspData["document-uri"] || "unknown";
    const blockedUri = cspData["blocked-uri"] || "unknown";
    const violatedDirective = cspData["violated-directive"] || cspData["effective-directive"] || "unknown";

    console.warn(
      `[CSP REPORT-ONLY VIOLATION] Directive: ${violatedDirective} | Blocked: ${blockedUri} | Page: ${documentUri}`
    );

    await logAuditEvent({
      category: "security",
      eventType: "CSP_REPORT_VIOLATION",
      actor: "BROWSER_CSP_AGENT",
      referenceId: documentUri,
      description: `Content-Security-Policy report violation: ${violatedDirective} blocked ${blockedUri}`,
      req,
      metadata: {
        documentUri,
        blockedUri,
        violatedDirective,
        disposition: cspData.disposition || "report",
        originalPolicy: cspData["original-policy"] ? "present" : "none",
      },
    }).catch(() => {});

    return NextResponse.json({ success: true, logged: true }, { status: 200 });
  } catch (err) {
    console.error("Error processing CSP report:", err);
    return NextResponse.json({ success: false }, { status: 400 });
  }
}

