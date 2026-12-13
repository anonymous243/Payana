import { Stay } from "@/types";

/**
 * Pure client-safe mapping function:
 * Maps PostgreSQL properties row and approved reviews into the Stay frontend interface
 */
export function mapDbPropertyToStay(row: any, approvedReviews: any[] = []): Stay {
  let photos: string[] = [];
  if (Array.isArray(row.photos)) {
    photos = row.photos;
  } else if (typeof row.photos === "string") {
    try {
      photos = JSON.parse(row.photos);
    } catch {
      photos = [];
    }
  }

  const coverImage = row.cover_photo || (photos.length > 0 ? photos[0] : "/images/placeholder-stay.svg");
  const gallery = photos.length > 0 ? photos : [coverImage];

  let amenities: string[] = [];
  if (Array.isArray(row.amenities)) {
    amenities = row.amenities;
  } else if (typeof row.amenities === "string") {
    try {
      amenities = JSON.parse(row.amenities);
    } catch {
      amenities = [];
    }
  }

  // Rating comes only from approved reviews. No reviews = 0, shown to guests as "New".
  const reviewCount = approvedReviews.length;
  let rating = 0;
  if (reviewCount > 0) {
    const totalScore = approvedReviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0);
    rating = Number((totalScore / reviewCount).toFixed(1));
  }

  return {
    id: String(row.id),
    title: row.title || "",
    destination: row.city ? `${row.city}, ${row.state || "Karnataka"}` : (row.destination || "Karnataka"),
    state: row.state || "Karnataka",
    category: row.category || "Homestays",
    rating,
    reviewCount: reviewCount,
    pricePerNight: Number(row.nightly_price) || 0,
    originalPrice: row.original_price ? Number(row.original_price) : undefined,
    image: coverImage,
    gallery: gallery,
    badge: row.badge || (row.status === "Active" ? "Verified" : undefined),
    description: row.description || "",
    amenities: amenities,
    rentalType: row.inventory_model === "ROOM_BASED" ? "rooms" : "entire",
    rooms: Array.isArray(row.room_types)
      ? row.room_types.map((rt: any) => ({
          id: String(rt.id),
          name: rt.name || "Standard Room",
          bedType: Array.isArray(rt.amenities) && rt.amenities[0] ? String(rt.amenities[0]) : "Queen Bed",
          maxGuests: Number(rt.max_occupancy) || Number(row.max_guests) || 2,
          pricePerNight: Number(rt.base_price) || Number(row.nightly_price) || 0,
          ensuiteBath: Array.isArray(rt.amenities) ? rt.amenities.includes("Ensuite Bath") : true,
          description: rt.description || undefined,
        }))
      : undefined,
    bedrooms: Number(row.bedrooms) || 1,
    bathrooms: Number(row.bathrooms) || 1,
    maxGuests: Number(row.max_guests) || 2,
    host: {
      name: row.host_name || "Your host",
      avatar: row.host_avatar || undefined,
      isSuperhost: Boolean(row.is_superhost),
      joinedYear: row.host_joined_year ? Number(row.host_joined_year) : undefined,
      verified: row.status === "Active",
    },
    houseRules: {
      checkInTime: row.check_in_time || "2:00 PM",
      checkOutTime: row.check_out_time || "11:00 AM",
      quietHours: row.quiet_hours || "",
      petFriendly: Boolean(row.pet_friendly),
      smokingAllowed: false,
    },
    reviews: approvedReviews.map((r: any) => ({
      id: String(r.id),
      authorName: r.author_name || "Guest",
      authorLocation: r.author_location || "",
      authorAvatar: r.author_avatar || undefined,
      date: new Date(r.created_at).toLocaleDateString("en-IN", { month: "short", year: "numeric" }),
      rating: Number(r.rating),
      comment: r.comment,
      hostReply: r.host_response || undefined,
    })),
    zeroChoreGuarantee: Boolean(row.zero_chore_guarantee),
  };
}
