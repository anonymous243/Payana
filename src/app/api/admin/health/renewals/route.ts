import { NextResponse } from "next/server";
import crypto from "crypto";
import { requirePermission } from "@/lib/apiAuth";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/settings/store";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { sanitizeRenewal, withStatus, ServiceRenewal, SUGGESTED_SERVICES } from "@/lib/settings/renewals";

export const dynamic = "force-dynamic";
const MAX_ENTRIES = 30;

/** GET /api/admin/health/renewals (health:read): tracked subscriptions with days left. */
export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "health:read");
    if (auth.errorResponse) return auth.errorResponse;
    const settings = await getPlatformSettings();
    const list = Array.isArray(settings.service_renewals) ? settings.service_renewals : [];
    return NextResponse.json(
      { renewals: withStatus(list), suggestions: SUGGESTED_SERVICES },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load renewals.", err);
  }
}

/**
 * POST /api/admin/health/renewals (settings:manage)
 * { action: "save", renewal } adds or updates (by id); { action: "delete", id } removes. Audited.
 */
export async function POST(req: Request) {
  try {
    const auth = await requirePermission(req, "settings:manage");
    if (auth.errorResponse) return auth.errorResponse;
    const actor = String(auth.user?.email || auth.user?.id || "unknown");

    const body = await req.json().catch(() => null);
    const settings = await getPlatformSettings();
    const list: ServiceRenewal[] = Array.isArray(settings.service_renewals) ? [...settings.service_renewals] : [];

    if (body?.action === "delete") {
      const id = String(body.id || "");
      const idx = list.findIndex((r) => r.id === id);
      if (idx < 0) return NextResponse.json({ error: "Not found." }, { status: 404 });
      const [removed] = list.splice(idx, 1);
      await updatePlatformSettings({ service_renewals: list }, actor);
      await logAuditEvent({
        category: "settings",
        eventType: "SERVICE_RENEWAL_DELETED",
        actor,
        referenceId: `service_renewals/${id}`,
        description: `Removed renewal tracker for ${removed.name}.`,
        req,
        metadata: { before: removed, after: null },
      });
      return NextResponse.json({ renewals: withStatus(list) });
    }

    if (body?.action !== "save") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    const checked = sanitizeRenewal(body.renewal);
    if ("error" in checked) return NextResponse.json({ error: checked.error }, { status: 400 });
    const entry = checked.value;

    const idx = entry.id ? list.findIndex((r) => r.id === entry.id) : -1;
    const before = idx >= 0 ? list[idx] : null;
    if (idx >= 0) {
      list[idx] = entry;
    } else {
      if (list.length >= MAX_ENTRIES) return NextResponse.json({ error: "Too many entries." }, { status: 400 });
      entry.id = crypto.randomUUID().slice(0, 18);
      list.push(entry);
    }
    await updatePlatformSettings({ service_renewals: list }, actor);
    await logAuditEvent({
      category: "settings",
      eventType: before ? "SERVICE_RENEWAL_UPDATED" : "SERVICE_RENEWAL_ADDED",
      actor,
      referenceId: `service_renewals/${entry.id}`,
      description: `${before ? "Updated" : "Added"} renewal for ${entry.name} (${entry.renewsOn}).`,
      req,
      metadata: { before, after: entry },
    });
    return NextResponse.json({ renewals: withStatus(list) });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to save renewal.", err);
  }
}
