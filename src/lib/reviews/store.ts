import { sql } from "@/lib/db";

export interface AdminReview {
  id: string;
  bookingRef: string;
  stayId: string;
  propertyTitle: string;
  destination: string;
  guestName: string;
  guestAvatar?: string;
  guestPhone: string;
  rating: number;
  subRatings: {
    cleanliness: number;
    accuracy: number;
    location: number;
    value: number;
    hospitality?: number;
    foodKitchen?: number;
  };
  title?: string;
  comment: string;
  verifiedStay: boolean;
  status: "pending" | "published" | "flagged";
  submittedAt: string;
  moderatorNotes?: string;
  flagReason?: string;
  photos?: string[];
}

// Production safety: IN_MEMORY_REVIEWS is strictly disabled in production
export const IN_MEMORY_REVIEWS: AdminReview[] =
  process.env.NODE_ENV === "production"
    ? []
    : [
        {
          id: "00000000-0000-0000-0000-000000000081",
          bookingRef: "PAY-2026-9041",
          stayId: "stay-badami-1",
          propertyTitle: "Boulders & Bronze Heritage Haveli",
          destination: "Hampi, Karnataka",
          guestName: "Arjun Nambiar",
          guestAvatar: "/images/default-avatar.png",
          guestPhone: "+91 98451 22910",
          rating: 5,
          subRatings: { cleanliness: 5, accuracy: 5, location: 5, value: 5 },
          comment: "The stone courtyard and hand-cooked banana leaf dinner were the highlight of our trip. Quiet mornings with peacocks.",
          verifiedStay: true,
          status: "pending",
          submittedAt: "Nov 05, 2026",
        },
      ];

/**
 * Sanitizes review text to prevent XSS and strip HTML formatting
 */
export function sanitizeReviewText(input: string): string {
  if (!input) return "";
  return input
    .replace(/<[^>]*>/g, "") // Strip HTML tags
    .replace(/[&<>"']/g, (match) => {
      const entities: Record<string, string> = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#x27;",
      };
      return entities[match] || match;
    })
    .trim();
}

/**
 * Fetches reviews from PostgreSQL with counts
 */
export async function getReviewsFromDb(filterStatus?: string) {
  if (!sql) {
    // In production, never return mock data
    if (process.env.NODE_ENV === "production") {
      return { reviews: [], counts: { total: 0, pending: 0, published: 0, flagged: 0, avgRating: "0.0" } };
    }
    const mem = IN_MEMORY_REVIEWS.filter((r) => !filterStatus || filterStatus === "all" || r.status === filterStatus);
    return {
      reviews: mem,
      counts: {
        total: IN_MEMORY_REVIEWS.length,
        pending: IN_MEMORY_REVIEWS.filter((r) => r.status === "pending").length,
        published: IN_MEMORY_REVIEWS.filter((r) => r.status === "published").length,
        flagged: IN_MEMORY_REVIEWS.filter((r) => r.status === "flagged").length,
        avgRating: "5.0",
      },
    };
  }

  try {
    const query = sql`
      SELECT 
        r.id,
        r.rating,
        r.cleanliness,
        r.accuracy,
        r.location,
        r.value,
        r.comment,
        r.status,
        r.host_response,
        r.created_at,
        b.booking_ref,
        p.id as stay_id,
        p.title as property_title,
        p.city,
        p.state,
        u.full_name as guest_name,
        u.phone as guest_phone
      FROM reviews r
      JOIN bookings b ON r.booking_id = b.id
      JOIN properties p ON r.property_id = p.id
      JOIN users u ON r.user_id = u.id
      ORDER BY r.created_at DESC;
    `;

    const rows = await query;
    const mapped: AdminReview[] = rows.map((r: any) => {
      let uiStatus: "pending" | "published" | "flagged" = "pending";
      if (r.status === "APPROVED") uiStatus = "published";
      else if (r.status === "REJECTED") uiStatus = "flagged";

      return {
        id: String(r.id),
        bookingRef: r.booking_ref || "PAY-REF",
        stayId: String(r.stay_id),
        propertyTitle: r.property_title || "Karnataka Homestay",
        destination: `${r.city || "Karnataka"}, ${r.state || "India"}`,
        guestName: r.guest_name || "Verified Traveler",
        guestPhone: r.guest_phone || "Protected",
        rating: Number(r.rating) || 5,
        subRatings: {
          cleanliness: Number(r.cleanliness) || Number(r.rating) || 5,
          accuracy: Number(r.accuracy) || Number(r.rating) || 5,
          location: Number(r.location) || Number(r.rating) || 5,
          value: Number(r.value) || Number(r.rating) || 5,
        },
        comment: r.comment,
        verifiedStay: true,
        status: uiStatus,
        submittedAt: new Date(r.created_at).toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" }),
        moderatorNotes: r.host_response || undefined,
      };
    });

    const filtered = filterStatus && filterStatus !== "all"
      ? mapped.filter((r) => r.status === filterStatus)
      : mapped;

    const total = mapped.length;
    const pending = mapped.filter((r) => r.status === "pending").length;
    const published = mapped.filter((r) => r.status === "published").length;
    const flagged = mapped.filter((r) => r.status === "flagged").length;
    const avgScore = total > 0 ? (mapped.reduce((s, r) => s + r.rating, 0) / total).toFixed(1) : "0.0";

    return {
      reviews: filtered,
      counts: { total, pending, published, flagged, avgRating: avgScore },
    };
  } catch (err) {
    console.error("Error querying reviews from DB:", err);
    return { reviews: [], counts: { total: 0, pending: 0, published: 0, flagged: 0, avgRating: "0.0" } };
  }
}
