import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";
import { IN_MEMORY_REVIEWS } from "@/lib/reviews/store";
import { sql } from "@/lib/db";
import { logAuditEvent } from "@/lib/auditLog";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission(req, "reviews:moderate");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const { id } = await context.params;
    const body = await req.json();
    const { status, moderatorNotes } = body;

    if (!status || !["published", "flagged", "pending"].includes(status)) {
      return NextResponse.json(
        { error: "Invalid review status. Must be 'published', 'flagged', or 'pending'." },
        { status: 400 }
      );
    }

    const dbStatus = status === "published" ? "APPROVED" : status === "flagged" ? "REJECTED" : "PENDING";

    if (sql) {
      try {
        await sql`
          UPDATE reviews 
          SET 
            status = ${dbStatus},
            host_response = COALESCE(${moderatorNotes || null}, host_response),
            updated_at = CURRENT_TIMESTAMP
          WHERE id::text = ${id} OR id = ${id};
        `;
      } catch (err) {
        console.warn("DB update error during review moderation:", err);
      }
    } else {
      const reviewIndex = IN_MEMORY_REVIEWS.findIndex((r) => r.id === id);
      if (reviewIndex !== -1) {
        IN_MEMORY_REVIEWS[reviewIndex].status = status;
        if (moderatorNotes) {
          IN_MEMORY_REVIEWS[reviewIndex].moderatorNotes = moderatorNotes;
        }
      }
    }

    await logAuditEvent({
      category: "security",
      eventType: "REVIEW_MODERATED",
      actor: user?.email || "admin@payana.in",
      referenceId: id,
      description: `Review ${id} status updated to '${status}' (DB: ${dbStatus}).`,
      req,
      metadata: { reviewId: id, status, dbStatus, moderatorNotes },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({
      success: true,
      message: `Review ${id} status updated to '${status}'.`,
      reviewId: id,
      status,
      moderatorNotes: moderatorNotes || null,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to update review status.", err);
  }
}
