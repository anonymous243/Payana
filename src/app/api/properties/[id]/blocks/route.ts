import { NextResponse } from "next/server";
import { sql, withTransaction } from "@/lib/db";
import { requireAuth, hasPermission, verifyAdminMfaEnrolled, verifyCsrfOrigin } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { isListingOwner } from "@/lib/properties/publicView";

const MIN_OVERRIDE_PRICE_INR = 500;
const MAX_OVERRIDE_PRICE_INR = 100000;
const MAX_DATES_PER_REQUEST = 366;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Who may use a property's calendar: the owning host (stays:own), or staff — viewing needs
 * stays:read, changing needs calendar:write (ops inspector, super admin). Admins must have MFA.
 */
async function authorizeCalendar(
  req: Request,
  propertyId: string,
  mode: "read" | "write"
): Promise<{ user: any; errorResponse?: undefined } | { errorResponse: NextResponse; user?: undefined }> {
  const auth = await requireAuth(req);
  if (auth.errorResponse) return { errorResponse: auth.errorResponse };
  const user = auth.user;
  const mfaError = verifyAdminMfaEnrolled(req, user);
  if (mfaError) return { errorResponse: mfaError };

  const role = String(user.role || "").toLowerCase();
  const staffAllowed =
    mode === "read" ? hasPermission(role, "stays:read") : hasPermission(role, "calendar:write");
  if (!staffAllowed && !hasPermission(role, "stays:own")) {
    return { errorResponse: NextResponse.json({ error: "Forbidden: insufficient permissions." }, { status: 403 }) };
  }
  if (sql) {
    const propRows = await sql`
      SELECT id, owner_id, host_id FROM properties WHERE id::text = ${propertyId} LIMIT 1;
    `;
    if (propRows.length === 0) {
      return { errorResponse: NextResponse.json({ error: "Property not found." }, { status: 404 }) };
    }
    if (!staffAllowed && !isListingOwner(user, propRows[0])) {
      return {
        errorResponse: NextResponse.json(
          { error: "Forbidden: You do not own this property." },
          { status: 403 }
        ),
      };
    }
  }
  return { user };
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await authorizeCalendar(req, id, "read");
    if (auth.errorResponse) return auth.errorResponse;

    if (!sql) {
      return NextResponse.json({ blocks: [], overrides: [] });
    }

    const blocks = await sql`
      SELECT id, property_id, room_type_id, allocation_date, notes, created_at
      FROM inventory_allocations
      WHERE property_id = ${id} AND status = 'MAINTENANCE_BLOCKED'
      ORDER BY allocation_date ASC;
    `;

    let overrides: any[] = [];
    try {
      overrides = await sql`
        SELECT id, property_id, room_type_id, TO_CHAR(date, 'YYYY-MM-DD') as date, is_blocked, price_override_paise, created_at
        FROM property_calendar_overrides
        WHERE property_id = ${id} OR property_id::text = ${id}
        ORDER BY date ASC;
      `;
    } catch {}

    return NextResponse.json({ blocks, overrides });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch blocked dates.", err);
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const { id } = await params;
    const auth = await authorizeCalendar(req, id, "write");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json().catch(() => ({}));
    const {
      dates,
      reason = "Host maintenance block",
      roomTypeId = null,
      isBlocked = true,
      priceOverride,
    } = body;

    if (!Array.isArray(dates) || dates.length === 0) {
      return NextResponse.json({ error: "Array of 'dates' (YYYY-MM-DD) is required." }, { status: 400 });
    }
    if (dates.length > MAX_DATES_PER_REQUEST) {
      return NextResponse.json({ error: `At most ${MAX_DATES_PER_REQUEST} dates per change.` }, { status: 400 });
    }
    const safeReason = String(reason || "Host maintenance block").slice(0, 200);

    // Bounds Validation: Past dates cannot be modified
    const today = new Date().toISOString().split("T")[0];
    for (const d of dates) {
      if (!DATE_REGEX.test(d)) {
        return NextResponse.json(
          { error: `Invalid date format '${d}'. Expected YYYY-MM-DD.` },
          { status: 400 }
        );
      }
      if (d < today) {
        return NextResponse.json(
          { error: `Cannot modify calendar for past date: '${d}'.` },
          { status: 400 }
        );
      }
    }

    // Bounds Validation: Rate override (min ₹500, max ₹100,000)
    let pricePaise: number | null = null;
    if (priceOverride !== undefined && priceOverride !== null && priceOverride !== "") {
      const numPrice = Number(priceOverride);
      if (isNaN(numPrice) || numPrice < MIN_OVERRIDE_PRICE_INR || numPrice > MAX_OVERRIDE_PRICE_INR) {
        return NextResponse.json(
          {
            error: `Rate override must be between ₹${MIN_OVERRIDE_PRICE_INR} and ₹${MAX_OVERRIDE_PRICE_INR} per night.`,
          },
          { status: 400 }
        );
      }
      pricePaise = Math.round(numPrice * 100);
    }

    if (sql) {
      // One transaction: either every date is saved or none is (the host is told it failed).
      // Delete-then-insert instead of ON CONFLICT: for whole-property listings room_type_id is NULL,
      // and NULLs never conflict, so the old upsert added a duplicate row on every change.
      await withTransaction(async (client) => {
        for (const d of [...new Set(dates as string[])]) {
          await client.query(
            `DELETE FROM property_calendar_overrides
             WHERE property_id = $1 AND date = $2::date AND room_type_id IS NOT DISTINCT FROM $3`,
            [id, d, roomTypeId]
          );
          await client.query(
            `INSERT INTO property_calendar_overrides
               (property_id, room_type_id, date, is_blocked, price_override_paise, created_by, updated_at)
             VALUES ($1, $2, $3::date, $4, $5, $6, CURRENT_TIMESTAMP)`,
            [id, roomTypeId, d, Boolean(isBlocked), pricePaise, user.id]
          );

          // Host blocks also hold inventory, so availability checks see them.
          await client.query(
            `DELETE FROM inventory_allocations
             WHERE property_id = $1 AND allocation_date = $2::date AND status = 'MAINTENANCE_BLOCKED'
               AND room_type_id IS NOT DISTINCT FROM $3`,
            [id, d, roomTypeId]
          );
          if (isBlocked) {
            await client.query(
              `INSERT INTO inventory_allocations
                 (property_id, room_type_id, allocation_date, allocated_count, status, notes)
               VALUES ($1, $2, $3::date, 1, 'MAINTENANCE_BLOCKED', $4)`,
              [id, roomTypeId, d, safeReason]
            );
          }
        }
      });
    }

    // 3. Audit Logging
    await logAuditEvent({
      category: "property",
      eventType: "CALENDAR_OVERRIDE_SAVED",
      actor: user.email || String(user.id),
      referenceId: String(id),
      description: `Host calendar updated for property ${id} (${dates.length} dates). Blocked: ${Boolean(isBlocked)}${
        pricePaise ? `, Rate Override: ₹${pricePaise / 100}` : ""
      }.`,
      req,
      metadata: {
        propertyId: id,
        datesCount: dates.length,
        isBlocked: Boolean(isBlocked),
        pricePaise,
        roomTypeId,
      },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      datesUpdatedCount: dates.length,
      isBlocked: Boolean(isBlocked),
      priceOverride: pricePaise ? pricePaise / 100 : null,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update calendar overrides.", err);
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const { id } = await params;
    // Same rule as POST: the owning host or staff with calendar:write (was: any host).
    const auth = await authorizeCalendar(req, id, "write");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;
    const body = await req.json().catch(() => ({}));
    const { allocationId, date } = body;

    if (!allocationId && !date) {
      return NextResponse.json({ error: "allocationId or date is required to remove block." }, { status: 400 });
    }

    if (sql) {
      if (allocationId) {
        await sql`
          DELETE FROM inventory_allocations 
          WHERE id = ${allocationId} AND property_id = ${id} AND status = 'MAINTENANCE_BLOCKED';
        `;
      } else if (date) {
        await sql`
          DELETE FROM inventory_allocations 
          WHERE property_id = ${id} AND allocation_date = ${date}::date AND status = 'MAINTENANCE_BLOCKED';
        `;
        try {
          await sql`
            DELETE FROM property_calendar_overrides
            WHERE property_id = ${id} AND date = ${date}::date;
          `;
        } catch {}
      }
    }

    await logAuditEvent({
      category: "property",
      eventType: "CALENDAR_OVERRIDE_DELETED",
      actor: user.email || String(user.id),
      referenceId: String(id),
      description: `Calendar block removed for property ${id} (Date/Allocation: ${date || allocationId}).`,
      req,
      metadata: { propertyId: id, date, allocationId },
    }).catch(() => {});

    return NextResponse.json({ success: true, message: "Blocked dates removed." });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to delete blocked dates.", err);
  }
}
