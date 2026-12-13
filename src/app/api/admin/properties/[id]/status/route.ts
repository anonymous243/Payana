import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { sql } from "@/lib/db";
import { requirePermission } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";
import { sendListingApprovedEmail } from "@/lib/resend";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission(req, "stays:moderate");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await context.params;

    const body = await req.json().catch(() => ({}));
    const { status, adminNotes, badges, otherListingsChecked } = body || {};

    if (!status || typeof status !== "string") {
      return NextResponse.json(
        { error: "Target property status is required ('Active', 'Under Review', 'Snoozed', 'Rejected')." },
        { status: 400 }
      );
    }

    // Map status into standard DB enum. Anything unrecognised is refused (it used to publish the listing).
    let normalizedStatus = "";
    if (status.toLowerCase().includes("active") || status.toLowerCase().includes("publish") || status.toLowerCase().includes("approve")) {
      normalizedStatus = "Active";
    } else if (status.toLowerCase().includes("review") || status.toLowerCase().includes("pending")) {
      normalizedStatus = "Under Review";
    } else if (status.toLowerCase().includes("reject") || status.toLowerCase().includes("decline")) {
      normalizedStatus = "Rejected";
    } else if (status.toLowerCase().includes("snooze") || status.toLowerCase().includes("pause")) {
      normalizedStatus = "Snoozed";
    }
    if (!normalizedStatus) {
      return NextResponse.json({ error: "Unknown status. Use Active, Under Review, Snoozed or Rejected." }, { status: 400 });
    }
    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    let dbUpdated = false;
    let previousStatus: string | null = null;

    {
      {
        const [existing] = await sql`
          SELECT status, other_listings_checked_at FROM properties WHERE id::text = ${id} LIMIT 1;
        `;
        if (existing) {
          previousStatus = existing.status;
        }

        // A suspended host's listings come back only when the host is reinstated (Users page).
        if (String(previousStatus || "").toLowerCase() === "suspended") {
          return NextResponse.json(
            { error: "This listing is suspended with its host. Reinstate the host from the Users page first." },
            { status: 409 }
          );
        }

        // No channel manager yet: before publishing, an admin must confirm they searched the big
        // booking sites for this property (recorded once, with who and when).
        if (normalizedStatus === "Active" && existing && !existing.other_listings_checked_at) {
          if (otherListingsChecked !== true) {
            return NextResponse.json(
              { error: "Confirm you checked Airbnb, Booking.com and MakeMyTrip for this property before publishing." },
              { status: 400 }
            );
          }
          await sql`
            UPDATE properties
            SET other_listings_checked_at = NOW(), other_listings_checked_by = ${String(user.email || user.id || "admin")}
            WHERE id::text = ${id};
          `;
        }

        const updateResult = await sql`
          UPDATE properties
          SET 
            status = ${normalizedStatus},
            updated_at = CURRENT_TIMESTAMP
          WHERE id::text = ${id}
          RETURNING id, title, status, city, state;
        `;

        if (updateResult.length > 0) {
          dbUpdated = true;

          // Item 7: On approval (Active), initialize inventory for the property and room types
          if (normalizedStatus === "Active") {
            const prop = updateResult[0];
            const propDetails = await sql`
              SELECT id, inventory_model FROM properties WHERE id = ${prop.id} OR id::text = ${String(prop.id)};
            `;
            if (propDetails.length > 0) {
              const p = propDetails[0];
              if (p.inventory_model === "ROOM_BASED") {
                await sql`
                  UPDATE room_types 
                  SET active = true, updated_at = CURRENT_TIMESTAMP 
                  WHERE property_id = ${p.id};
                `;
              }
            }

            // Dispatch automated congratulatory email to host partner
            try {
              const hostInfo = await sql`
                SELECT p.title, p.city, p.nightly_price, u.email as host_email, u.full_name as host_name
                FROM properties p
                LEFT JOIN users u ON p.host_id = u.id OR p.owner_id = u.id
                WHERE p.id = ${prop.id} OR p.id::text = ${String(prop.id)}
                LIMIT 1;
              `;
              if (hostInfo.length > 0 && hostInfo[0].host_email) {
                const h = hostInfo[0];
                sendListingApprovedEmail({
                  to: h.host_email,
                  hostName: h.host_name || "Host Partner",
                  propertyTitle: h.title || prop.title,
                  propertyId: String(prop.id),
                  city: h.city || prop.city,
                  nightlyPrice: Number(h.nightly_price || 0),
                }).catch((e) => console.warn("Notice: Failed to dispatch listing approved email:", e));
              }
            } catch (emailErr) {
              console.warn("Notice: Listing approval email check:", emailErr);
            }
          }
        }
      }
    }

    if (!dbUpdated) {
      return NextResponse.json({ error: "Listing not found." }, { status: 404 });
    }

    // Purge cached static/dynamic property routes and tag on status mutation
    try {
      revalidatePath("/stays");
      revalidatePath(`/stays/${id}`);
      revalidatePath("/admin/stays");
      (revalidateTag as any)("properties");
    } catch (cacheErr) {
      console.warn("Notice: Cache revalidation notice:", cacheErr);
    }

    await logAuditEvent({
      category: "property",
      eventType: "PROPERTY_STATUS_UPDATED",
      actor: user.email || "admin@payana.in",
      referenceId: id,
      description: `Property ${id} status updated from '${previousStatus || "Unknown"}' to '${normalizedStatus}'.`,
      req,
      metadata: {
        propertyId: id,
        before: { status: previousStatus },
        after: { status: normalizedStatus },
        adminNotes,
        otherListingsChecked: otherListingsChecked === true,
      },
    });

    return NextResponse.json({
      success: true,
      message: `Property ${id} status successfully transitioned to '${normalizedStatus}'.`,
      propertyId: id,
      status: normalizedStatus,
      adminNotes: adminNotes || null,
      badges: badges || [],
      dbPersisted: dbUpdated,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update property status.", err);
  }
}

