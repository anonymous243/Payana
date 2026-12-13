import { NextResponse } from "next/server";
import { sql, withTransaction } from "@/lib/db";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { getMemorySessionStore } from "@/lib/auth";
import { getMemoryAdminUserStore } from "@/app/api/admin/auth/login/route";
import { createErrorResponse } from "@/lib/errors";
import { checkTeamChange, mapTeamRoleToAdminRole, TEAM_STATUSES } from "@/lib/adminTeam";

export const dynamic = "force-dynamic";

// admin_team_members is created by migration 20261206_020. The app never creates it and never
// seeds accounts: the first super admin is added from a trusted machine (scripts/seed-super-admin.ts).

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "team:read");
    if (auth.errorResponse) return auth.errorResponse;
    if (!sql) {
      return NextResponse.json({
        members: [
          {
            id: "1",
            name: "Platform Super Admin",
            email: "admin@payana.in",
            phone: "+91 80 4123 4567",
            admin_role: "SUPER_ADMIN",
            status: "ACTIVE",
            department: "Executive Leadership",
            created_at: new Date().toISOString(),
          },
        ],
      });
    }

    const members = await sql`
      SELECT 
        id, name, email, phone, admin_role, status, department,
        created_at, last_active_at
      FROM admin_team_members
      ORDER BY 
        CASE 
          WHEN admin_role = 'SUPER_ADMIN' THEN 1
          WHEN admin_role = 'FINANCE_CONTROLLER' THEN 2
          WHEN admin_role = 'OPS_INSPECTOR' THEN 3
          WHEN admin_role = 'SUPPORT_AGENT' THEN 4
          ELSE 5
        END,
        created_at ASC;
    `;

    return NextResponse.json({ members });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to load admin team.", err);
  }
}

export async function POST(req: Request) {
  try {
    // Only SUPER_ADMIN may manage roles (roles:manage permission)
    const auth = await requirePermission(req, "roles:manage");
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();

    // Step-up re-authentication required for role modifications
    const stepUpError = await verifyStepUpAuth(req, auth.user);
    if (stepUpError) return stepUpError;

    const { name, email, phone, admin_role = "OPS_INSPECTOR", department = "Operations" } = body;

    if (!name || !email) {
      return NextResponse.json({ error: "Name and email are required." }, { status: 400 });
    }
    if (!mapTeamRoleToAdminRole(admin_role)) {
      return NextResponse.json(
        { error: "Unknown admin role. Use SUPER_ADMIN, FINANCE_CONTROLLER, OPS_INSPECTOR, SUPPORT_AGENT or READ_ONLY." },
        { status: 400 }
      );
    }

    const cleanEmail = email.trim().toLowerCase();

    if (!sql) {
      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_TEAM_MEMBER_INVITED",
        actor: auth.user.email || "admin@payana.in",
        referenceId: cleanEmail,
        description: `Admin team member ${cleanEmail} invited with role ${admin_role}`,
        req,
        metadata: { cleanEmail, admin_role, department },
      });
      return NextResponse.json({ success: true, message: "Member invited in mock mode." });
    }

    // Inviting an email that is already on the team changes that member's role, so the same
    // rules as PATCH apply (not yourself, never the last active super admin), checked under lock.
    const inviteRole = String(admin_role).trim().toUpperCase();
    const outcome = await withTransaction(async (client) => {
      const supers = await client.query(
        `SELECT id::text AS id FROM admin_team_members
         WHERE upper(admin_role) = 'SUPER_ADMIN' AND upper(status) = 'ACTIVE'
         ORDER BY id FOR UPDATE`
      );
      const existing = await client.query(
        `SELECT id::text AS id, email, admin_role, status FROM admin_team_members WHERE lower(email) = $1 FOR UPDATE`,
        [cleanEmail]
      );
      if (existing.rows.length > 0) {
        const target = existing.rows[0];
        const denied = checkTeamChange({
          actorEmail: String(auth.user.email || ""),
          target,
          newRole: inviteRole,
          newStatus: "ACTIVE",
          otherActiveSuperAdmins: supers.rows.filter((r: any) => r.id !== target.id).length,
        });
        if (denied) return { denied };
      }
      const ins = await client.query(
        `INSERT INTO admin_team_members (name, email, phone, admin_role, status, department)
         VALUES ($1, $2, $3, $4, 'ACTIVE', $5)
         ON CONFLICT (email) DO UPDATE
           SET admin_role = EXCLUDED.admin_role, status = 'ACTIVE', department = EXCLUDED.department
         RETURNING *`,
        [name.trim(), cleanEmail, phone || null, inviteRole, department]
      );
      return { member: ins.rows[0] };
    });
    if ("denied" in outcome && outcome.denied) {
      return NextResponse.json({ error: outcome.denied.error }, { status: outcome.denied.status });
    }
    const newMember = (outcome as any).member;

    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_TEAM_MEMBER_INVITED",
      actor: auth.user.email || "admin@payana.in",
      referenceId: cleanEmail,
      description: `Admin team member ${cleanEmail} invited with role ${admin_role}`,
      req,
      metadata: { cleanEmail, admin_role, department },
    });

    return NextResponse.json({
      success: true,
      member: newMember,
      message: `Invited ${cleanEmail} with role ${admin_role}.`,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to invite member.", err);
  }
}

export async function PATCH(req: Request) {
  try {
    // Only SUPER_ADMIN may manage roles (roles:manage permission)
    const auth = await requirePermission(req, "roles:manage");
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();

    // Step-up re-authentication required for role modifications
    const stepUpError = await verifyStepUpAuth(req, auth.user);
    if (stepUpError) return stepUpError;

    const { id, admin_role, status, email: providedEmail, action } = body;
    if (admin_role !== undefined && admin_role !== null && !mapTeamRoleToAdminRole(admin_role)) {
      return NextResponse.json({ error: "Unknown admin role." }, { status: 400 });
    }
    if (!id && !providedEmail) {
      return NextResponse.json({ error: "Member ID or email required." }, { status: 400 });
    }

    if (action === "RESET_MFA") {
      const targetIdentifier = providedEmail || id;
      let resolvedEmail = providedEmail || "";
      if (sql) {
        // Only members of the admin team can be reset here, never yourself, and a failure
        // is reported as a failure (it used to be swallowed and reported as success).
        const memberRows = await sql`
          SELECT email FROM admin_team_members
          WHERE id::text = ${String(targetIdentifier)} OR LOWER(email) = LOWER(${String(targetIdentifier)})
          LIMIT 1;
        `;
        if (!memberRows.length || !memberRows[0].email) {
          return NextResponse.json({ error: "Admin team member not found." }, { status: 404 });
        }
        resolvedEmail = memberRows[0].email;
        if (String(auth.user.email || "").toLowerCase() === resolvedEmail.toLowerCase()) {
          return NextResponse.json(
            { error: "You cannot reset your own 2FA. Ask another super admin, or use a recovery code." },
            { status: 400 }
          );
        }

        await withTransaction(async (client) => {
          await client.query(
            `DELETE FROM user_mfa WHERE user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($1))`,
            [resolvedEmail]
          );
          await client.query(
            `DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($1))`,
            [resolvedEmail]
          );
        });
      }

      const emailKey = resolvedEmail || String(targetIdentifier);
      for (const [token, sess] of getMemorySessionStore().entries()) {
        if (sess.user?.email === emailKey || sess.user_id === id) {
          sess.revoked = true;
          getMemorySessionStore().delete(token);
        }
      }

      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_MFA_RESET",
        actor: auth.user.email || "admin@payana.in",
        referenceId: emailKey,
        description: `Super admin reset MFA and revoked sessions for ${emailKey}`,
        req,
        metadata: { id, email: emailKey, action: "RESET_MFA" },
      });

      return NextResponse.json({
        success: true,
        message: `MFA reset and active sessions revoked for ${emailKey}.`,
      });
    }

    const newStatus = status === undefined || status === null ? null : String(status).trim().toUpperCase();
    if (newStatus !== null && !(TEAM_STATUSES as readonly string[]).includes(newStatus)) {
      return NextResponse.json({ error: "Unknown status. Use ACTIVE or DEACTIVATED." }, { status: 400 });
    }
    const newRole = admin_role === undefined || admin_role === null ? null : String(admin_role).trim().toUpperCase();
    const isDeactivating = newStatus === "DEACTIVATED" || newStatus === "INACTIVE";
    const actorEmail = String(auth.user.email || "");

    // Exactly one target: by id when it is a real member id (UUID), otherwise by email. (The old
    // "id OR email" match could hit two different rows in one UPDATE.)
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const byId = UUID_RE.test(String(id ?? ""));
    const targetKey = byId
      ? String(id).toLowerCase()
      : String(providedEmail || (String(id ?? "").includes("@") ? id : "") || "").trim().toLowerCase();
    if (!targetKey) {
      return NextResponse.json({ error: "Team member not found." }, { status: 404 });
    }

    let beforeState = { role: "UNKNOWN", status: "UNKNOWN" };
    let updatedRow: any = null;

    if (sql) {
      type Outcome =
        | { kind: "not_found" }
        | { kind: "denied"; status: number; error: string; target: any }
        | { kind: "updated"; before: any; updated: any };
      let outcome: Outcome;
      try {
        outcome = await withTransaction(async (client): Promise<Outcome> => {
          // Lock every active super admin first (fixed order), so two concurrent demotions cannot
          // both pass the "at least one super admin" check.
          const supers = await client.query(
            `SELECT id::text AS id FROM admin_team_members
             WHERE upper(admin_role) = 'SUPER_ADMIN' AND upper(status) = 'ACTIVE'
             ORDER BY id FOR UPDATE`
          );
          const found = await client.query(
            `SELECT id::text AS id, email, admin_role, status FROM admin_team_members
             WHERE ${byId ? "id::text = $1" : "lower(email) = $1"}
             FOR UPDATE`,
            [targetKey]
          );
          if (found.rows.length !== 1) return { kind: "not_found" };
          const target = found.rows[0];
          const denied = checkTeamChange({
            actorEmail,
            target,
            newRole,
            newStatus,
            otherActiveSuperAdmins: supers.rows.filter((r: any) => r.id !== target.id).length,
          });
          if (denied) return { kind: "denied", ...denied, target };
          const upd = await client.query(
            `UPDATE admin_team_members
             SET admin_role = COALESCE($2, admin_role), status = COALESCE($3, status), last_active_at = CURRENT_TIMESTAMP
             WHERE id::text = $1
             RETURNING id::text AS id, email, admin_role, status`,
            [target.id, newRole, newStatus]
          );
          return { kind: "updated", before: target, updated: upd.rows[0] };
        });
      } catch (dbErr) {
        // Do not report success (or audit "deactivated") when the change was not saved.
        return createErrorResponse(500, "Could not update the team member. Nothing was changed.", dbErr);
      }

      if (outcome.kind === "not_found") {
        return NextResponse.json({ error: "Team member not found." }, { status: 404 });
      }
      if (outcome.kind === "denied") {
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_ROLE_CHANGE_REFUSED",
          actor: actorEmail || "unknown",
          referenceId: String(outcome.target.id),
          description: `Refused team change for ${outcome.target.email}: ${outcome.error}`,
          req,
          metadata: {
            before: { role: outcome.target.admin_role, status: outcome.target.status },
            requested: { role: newRole, status: newStatus },
          },
        });
        return NextResponse.json({ error: outcome.error }, { status: outcome.status });
      }
      beforeState = { role: outcome.before.admin_role, status: outcome.before.status };
      updatedRow = outcome.updated;
    } else {
      const denied = checkTeamChange({
        actorEmail,
        target: { email: targetKey, admin_role: "", status: "" },
        newRole,
        newStatus,
        otherActiveSuperAdmins: 1,
      });
      if (denied) return NextResponse.json({ error: denied.error }, { status: denied.status });
    }

    const afterState = {
      role: newRole || beforeState.role,
      status: newStatus || beforeState.status,
    };

    if (!sql) {
      const eventType = isDeactivating ? "ADMIN_ROLE_DEACTIVATED" : "ADMIN_ROLE_UPDATED";
      await logAuditEvent({
        category: "security",
        eventType,
        actor: auth.user.email || "admin@payana.in",
        referenceId: String(id),
        description: `Admin member ${id} role/status updated: role=${admin_role || beforeState.role}, status=${status || beforeState.status}`,
        req,
        metadata: {
          id,
          admin_role,
          status,
          before: beforeState,
          after: afterState,
        },
      });

      if (isDeactivating) {
        // Also revoke in-memory sessions if email or user is known
        const targetEmail = providedEmail || id;
        const adminStore = getMemoryAdminUserStore();
        if (adminStore.has(targetEmail)) {
          (adminStore.get(targetEmail) as any).status = "DEACTIVATED";
        }
        for (const [token, sess] of getMemorySessionStore().entries()) {
          if (sess.user.email === targetEmail || sess.user_id === id) {
            sess.revoked = true;
            getMemorySessionStore().delete(token);
          }
        }
        await logAuditEvent({
          category: "security",
          eventType: "ADMIN_SESSIONS_REVOKED",
          actor: auth.user.email || "admin@payana.in",
          referenceId: String(id),
          description: `All active sessions revoked for deactivated admin member ${id}`,
          req,
          metadata: { id, status },
        });
      }

      return NextResponse.json({ success: true, message: "Updated in mock mode." });
    }

    const targetEmail = updatedRow?.email || providedEmail || id;

    if (isDeactivating) {
      if (process.env.NODE_ENV !== "production" || process.env.VITEST) {
        const adminStore = getMemoryAdminUserStore();
        if (adminStore.has(targetEmail)) {
          (adminStore.get(targetEmail) as any).status = "DEACTIVATED";
        }
        for (const [token, sess] of getMemorySessionStore().entries()) {
          if (sess.user.email === targetEmail || sess.user_id === id) {
            sess.revoked = true;
            getMemorySessionStore().delete(token);
          }
        }
      }

      if (targetEmail) {
        // 1. Demote in users table so no implicit admin role remains
        // (Admin roles come from admin_team_members, already deactivated above; this is cleanup.)
        await sql`UPDATE users SET role = 'guest' WHERE email = ${targetEmail};`.catch((e: any) =>
          console.warn("Admin deactivation: users.role cleanup failed:", e?.code || "unknown")
        );

        // 2. Revoke all active sessions. Must not fail silently: a removed admin would stay signed in.
        await sql`
          DELETE FROM sessions
          WHERE user_id IN (SELECT id FROM users WHERE email = ${targetEmail});
        `;
      }

      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_ROLE_DEACTIVATED",
        actor: auth.user.email || "admin@payana.in",
        referenceId: String(id),
        description: `Admin member ${targetEmail} deactivated (status=${status})`,
        req,
        metadata: {
          id,
          targetEmail,
          status,
          before: beforeState,
          after: afterState,
        },
      });

      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_SESSIONS_REVOKED",
        actor: auth.user.email || "admin@payana.in",
        referenceId: String(id),
        description: `All active sessions revoked for deactivated admin member ${targetEmail}`,
        req,
        metadata: {
          id,
          targetEmail,
          status,
          before: beforeState,
          after: afterState,
        },
      });
    } else {
      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_ROLE_UPDATED",
        actor: auth.user.email || "admin@payana.in",
        referenceId: String(id),
        description: `Admin member ${id} role/status updated: role=${admin_role || beforeState.role}, status=${status || beforeState.status}`,
        req,
        metadata: {
          id,
          admin_role,
          status,
          before: beforeState,
          after: afterState,
        },
      });
    }

    return NextResponse.json({ success: true, message: "Role / status updated." });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update member role.", err);
  }
}
