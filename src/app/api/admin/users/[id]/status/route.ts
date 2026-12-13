import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { sql, withTransaction } from "@/lib/db";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { isAdminRole } from "@/lib/permissions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_REASON = 5;
const MAX_REASON = 500;

/**
 * POST /api/admin/users/[id]/status — suspend or reinstate a host or guest.
 * Body: { action: "suspend" | "reinstate", reason: string }
 *
 * Suspend: blocks login, signs the user out everywhere, and (for a host) takes every
 * listing off the site, remembering each listing's previous status. Existing bookings
 * are NOT cancelled automatically: the response lists how many need an admin decision.
 * Reinstate: lets the user log in again and restores the listings' previous status.
 *
 * users:suspend (super admin) + fresh step-up. Admin accounts are managed on the Team page.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission(req, "users:suspend");
    if (auth.errorResponse) return auth.errorResponse;
    const admin = auth.user;

    const stepUpError = await verifyStepUpAuth(req, admin);
    if (stepUpError) return stepUpError;

    if (!sql) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });

    const { id: rawId } = await context.params;
    const id = String(rawId || "").replace(/^USR-DB-/, "");
    if (!UUID.test(id)) return NextResponse.json({ error: "Unknown user." }, { status: 404 });

    const body = await req.json().catch(() => null);
    const action = body?.action;
    if (action !== "suspend" && action !== "reinstate") {
      return NextResponse.json({ error: "Field 'action' must be 'suspend' or 'reinstate'." }, { status: 400 });
    }
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (reason.length < MIN_REASON || reason.length > MAX_REASON) {
      return NextResponse.json({ error: `Give a reason (${MIN_REASON}–${MAX_REASON} characters).` }, { status: 400 });
    }

    if (String(admin.id) === id) {
      return NextResponse.json({ error: "You cannot suspend your own account." }, { status: 400 });
    }

    const actor = String(admin.email || admin.id || "unknown");

    const result = await withTransaction(async (client) => {
      const found = await client.query(
        `SELECT id, role, email, account_status, suspended_at, suspension_reason FROM users WHERE id = $1 FOR UPDATE`,
        [id]
      );
      if (found.rows.length === 0) return { status: 404 as const };
      const target = found.rows[0];

      const role = String(target.role || "guest").toLowerCase();
      if (isAdminRole(role)) return { status: 409 as const, error: "Admin accounts are managed on the Team page." };
      if (target.email) {
        const team = await client.query(`SELECT 1 FROM admin_team_members WHERE LOWER(email) = LOWER($1) LIMIT 1`, [
          target.email,
        ]);
        if (team.rows.length > 0) return { status: 409 as const, error: "Admin accounts are managed on the Team page." };
      }

      const before = {
        account_status: target.account_status || "ACTIVE",
        suspension_reason: target.suspension_reason || null,
      };

      if (action === "suspend" && before.account_status === "SUSPENDED") {
        return { status: 409 as const, error: "This account is already suspended." };
      }
      if (action === "reinstate" && before.account_status !== "SUSPENDED") {
        return { status: 409 as const, error: "This account is not suspended." };
      }

      let listingsChanged = 0;
      let sessionsRevoked = 0;

      if (action === "suspend") {
        await client.query(
          `UPDATE users SET account_status = 'SUSPENDED', suspended_at = CURRENT_TIMESTAMP,
             suspended_by = $2, suspension_reason = $3 WHERE id = $1`,
          [id, actor, reason]
        );
        const revoked = await client.query(
          `UPDATE sessions SET revoked = true WHERE user_id = $1 AND (revoked IS NULL OR revoked = false)`,
          [id]
        );
        sessionsRevoked = revoked.rowCount || 0;
        const listings = await client.query(
          `UPDATE properties SET status_before_suspension = status, status = 'Suspended', updated_at = CURRENT_TIMESTAMP
           WHERE (host_id = $1 OR owner_id = $1) AND status <> 'Suspended'`,
          [id]
        );
        listingsChanged = listings.rowCount || 0;
      } else {
        await client.query(
          `UPDATE users SET account_status = 'ACTIVE', suspended_at = NULL, suspended_by = NULL,
             suspension_reason = NULL WHERE id = $1`,
          [id]
        );
        const listings = await client.query(
          `UPDATE properties SET status = COALESCE(status_before_suspension, 'Under Review'),
             status_before_suspension = NULL, updated_at = CURRENT_TIMESTAMP
           WHERE (host_id = $1 OR owner_id = $1) AND status = 'Suspended'`,
          [id]
        );
        listingsChanged = listings.rowCount || 0;
      }

      // Bookings that still need a decision (not changed automatically).
      const open = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE b.guest_id = $1)::int AS as_guest,
           COUNT(*) FILTER (WHERE p.host_id = $1 OR p.owner_id = $1)::int AS as_host
         FROM bookings b
         LEFT JOIN properties p ON p.id = b.property_id
         WHERE b.status IN ('Pending Payment', 'Confirmed', 'Checked-in')
           AND (b.guest_id = $1 OR p.host_id = $1 OR p.owner_id = $1)`,
        [id]
      );

      return {
        status: 200 as const,
        role,
        before,
        after: {
          account_status: action === "suspend" ? "SUSPENDED" : "ACTIVE",
          suspension_reason: action === "suspend" ? reason : null,
        },
        listingsChanged,
        sessionsRevoked,
        openBookings: { asGuest: open.rows[0]?.as_guest || 0, asHost: open.rows[0]?.as_host || 0 },
      };
    });

    if (result.status === 404) return NextResponse.json({ error: "Unknown user." }, { status: 404 });
    if (result.status === 409) return NextResponse.json({ error: result.error }, { status: 409 });

    if (result.listingsChanged > 0) {
      try {
        (revalidateTag as any)("properties");
      } catch {
        // Cache purge is best-effort; listings also expire within 60s.
      }
    }

    await logAuditEvent({
      category: "security",
      eventType: action === "suspend" ? "USER_SUSPENDED" : "USER_REINSTATED",
      actor,
      referenceId: id,
      description:
        action === "suspend"
          ? `Admin suspended ${result.role} account ${id}; ${result.listingsChanged} listing(s) taken off the site.`
          : `Admin reinstated ${result.role} account ${id}; ${result.listingsChanged} listing(s) restored.`,
      req,
      metadata: {
        userId: id,
        role: result.role,
        reason,
        before: result.before,
        after: result.after,
        listingsChanged: result.listingsChanged,
        sessionsRevoked: result.sessionsRevoked,
        openBookings: result.openBookings,
      },
    });

    return NextResponse.json({
      success: true,
      accountStatus: result.after.account_status,
      listingsChanged: result.listingsChanged,
      sessionsRevoked: result.sessionsRevoked,
      openBookings: result.openBookings,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update account status.", err);
  }
}
