import { NextResponse } from "next/server";
import { requirePermission, verifyCsrfOrigin } from "@/lib/apiAuth";
import { sql } from "@/lib/db";
import { logAuditEvent } from "@/lib/auditLog";
import { sanitizeReviewText } from "@/lib/reviews/store";
import { createErrorResponse } from "@/lib/errors";

export async function POST(req: Request) {
  try {
    const csrfErr = verifyCsrfOrigin(req);
    if (csrfErr) return csrfErr;

    const auth = await requirePermission(req, "reviews:create_own");
    if (auth.errorResponse) return auth.errorResponse;
    const user = auth.user;

    const body = await req.json().catch(() => ({}));
    const { bookingId, rating, cleanliness, accuracy, location, value, comment } = body;

    if (!bookingId) {
      return NextResponse.json({ error: "Booking ID is required." }, { status: 400 });
    }

    const numRating = parseInt(rating, 10);
    if (isNaN(numRating) || numRating < 1 || numRating > 5) {
      return NextResponse.json({ error: "Rating must be an integer between 1 and 5." }, { status: 400 });
    }

    const cleanComment = sanitizeReviewText(comment || "");
    if (!cleanComment || cleanComment.length < 10) {
      return NextResponse.json(
        { error: "Review comment must be at least 10 characters long." },
        { status: 400 }
      );
    }
    if (cleanComment.length > 2000) {
      return NextResponse.json(
        { error: "Review comment cannot exceed 2000 characters." },
        { status: 400 }
      );
    }

    if (!sql) {
      return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    }

    // 1. Fetch booking and verify ownership
    const bookingRows = await sql`
      SELECT id, user_id, guest_id, property_id, status, check_out 
      FROM bookings 
      WHERE id::text = ${String(bookingId)} OR booking_ref = ${String(bookingId)}
      LIMIT 1;
    `;

    if (!bookingRows || bookingRows.length === 0) {
      return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    }

    const booking = bookingRows[0];
    const bookingOwnerId = String(booking.user_id || booking.guest_id);
    if (bookingOwnerId !== String(user.id)) {
      return NextResponse.json(
        { error: "You can only review bookings made from your own account." },
        { status: 403 }
      );
    }

    // 2. Enforce: submission ONLY for Completed bookings where checkout has passed
    if (booking.status !== "COMPLETED" && booking.status !== "Completed") {
      return NextResponse.json(
        { error: "Reviews can only be submitted for completed stays." },
        { status: 400 }
      );
    }

    const checkoutDate = new Date(booking.check_out).getTime();
    if (Date.now() < checkoutDate) {
      return NextResponse.json(
        { error: "Reviews can only be submitted after check-out has completed." },
        { status: 400 }
      );
    }

    // 3. Enforce exactly one review per booking
    const existingReview = await sql`
      SELECT id FROM reviews WHERE booking_id = ${booking.id} LIMIT 1;
    `;

    if (existingReview && existingReview.length > 0) {
      return NextResponse.json(
        { error: "A review has already been submitted for this booking (one review allowed per stay)." },
        { status: 400 }
      );
    }

    // 4. Insert Review into PostgreSQL
    const cleanCleanliness = Math.min(5, Math.max(1, parseInt(cleanliness, 10) || numRating));
    const cleanAccuracy = Math.min(5, Math.max(1, parseInt(accuracy, 10) || numRating));
    const cleanLocation = Math.min(5, Math.max(1, parseInt(location, 10) || numRating));
    const cleanValue = Math.min(5, Math.max(1, parseInt(value, 10) || numRating));

    const insertedRows = await sql`
      INSERT INTO reviews (
        booking_id,
        property_id,
        user_id,
        rating,
        cleanliness,
        accuracy,
        location,
        value,
        comment,
        status
      ) VALUES (
        ${booking.id},
        ${booking.property_id},
        ${user.id},
        ${numRating},
        ${cleanCleanliness},
        ${cleanAccuracy},
        ${cleanLocation},
        ${cleanValue},
        ${cleanComment},
        'PENDING'
      ) RETURNING id, status, created_at;
    `;

    const newReview = insertedRows[0];

    await logAuditEvent({
      category: "property",
      eventType: "REVIEW_SUBMITTED",
      actor: user.email || String(user.id),
      referenceId: String(newReview.id),
      description: `Review submitted for booking ${bookingId} (Rating: ${numRating}/5). Awaiting moderation.`,
      req,
      metadata: { reviewId: newReview.id, bookingId, propertyId: booking.property_id, rating: numRating },
    }).catch(() => {});

    return NextResponse.json(
      {
        success: true,
        message: "Thank you! Your verified review has been submitted and is pending moderation.",
        reviewId: newReview.id,
        status: "PENDING",
      },
      { status: 201 }
    );
  } catch (err: any) {
    return createErrorResponse(500, "Failed to submit review.", err);
  }
}
