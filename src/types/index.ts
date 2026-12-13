export interface Destination {
  id: string;
  name: string;
  tagline: string;
  state: string;
  image: string;
  description: string;
  propertiesCount: number;
  tags: string[];
}

export interface Category {
  id: string;
  name: string;
  icon: string;
  description: string;
}

export interface HostDetails {
  name: string;
  isSuperhost: boolean;
  avatar?: string;
  joinedYear?: number;
  responseRate?: number;
  responseTime?: string;
  languages?: string[];
  bio?: string;
  verified?: boolean;
}

export interface RoomBreakdown {
  id: string;
  name: string;
  bedType: string;
  maxGuests?: number;
  pricePerNight?: number;
  ensuiteBath: boolean;
  view?: string;
  description?: string;
  photos?: string[];
}

export interface Review {
  id: string;
  authorName: string;
  authorLocation: string;
  authorAvatar: string;
  rating: number;
  date: string;
  stayDuration?: string;
  comment: string;
  hostReply?: string;
}

export interface RatingBreakdown {
  cleanliness: number;
  accuracy: number;
  checkIn: number;
  communication: number;
  location: number;
  value: number;
}

export interface MealPolicy {
  available: boolean; // Home-cooked meals available or not
  breakfastIncluded: boolean;
  vegThaliAvailable: boolean;
  vegThaliPrice?: number;
  nonVegThaliAvailable: boolean;
  nonVegThaliPrice?: number;
  satvikAvailable: boolean; // Pure Jain / Satvik preparation (separate cookware)
  selfCookingKitchen: boolean; // Access to kitchen for guests
  specialties?: string[]; // e.g. ["Traditional Kodava Akki Roti", "Pandi Curry", "Filter Coffee"]
}

export interface DirectionsGuide {
  ghatPassAdvice: string;
  landmarkRoute: string[];
  emergencyPhone: string;
  alternateRoute?: string;
  nearestRailwayStation?: string;
}

export interface WifiSpeedVerification {
  isVerified: boolean;
  downloadMbps: number;
  pingMs?: number;
  verifiedAt?: string;
}

export interface Stay {
  id: string;
  title: string;
  destination: string;
  state?: string;
  category: string;
  rating: number;
  reviewCount: number;
  pricePerNight: number;
  originalPrice?: number;
  image: string;
  gallery?: string[];
  badge?: string;
  description?: string;
  summaryHighlights?: { icon: string; title: string; description: string }[];
  host: HostDetails;
  amenities: string[];
  rentalType?: "entire" | "rooms";
  bedrooms?: number;
  bathrooms?: number;
  maxGuests?: number;
  rooms?: RoomBreakdown[];
  mealPolicy?: MealPolicy;
  directionsGuide?: DirectionsGuide;
  houseRules?: {
    checkInTime: string;
    checkOutTime: string;
    quietHours: string;
    petFriendly: boolean;
    smokingAllowed: boolean;
    additionalRules?: string[];
  };
  reviewBreakdown?: RatingBreakdown;
  reviews?: Review[];
  coordinates?: {
    lat: number;
    lng: number;
  };
  wifiSpeed?: WifiSpeedVerification;
  zeroChoreGuarantee?: boolean;
  /** The property's real cancellation policy (null = host has not chosen one yet). */
  cancellationPolicy?: { name: string; description: string; rules: string[] } | null;
}

export interface SearchState {
  destination: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  category: string;
}

export interface BookingPricingBreakdown {
  pricePerNight: number;
  nights: number;
  stayBasePrice: number;
  discount: number;
  cleaningFee: number;
  // Guest side
  guestFeePercent: number; // 0.05 (5%)
  guestFee: number;
  guestFeeGstPercent: number; // 0.18 (18%)
  guestFeeGst: number;
  totalGuestAmount: number;
  // Host side
  hostFeePercent: number; // 0.04 (4%)
  hostFee: number;
  hostFeeGstPercent: number; // 0.18 (18%)
  hostFeeGst: number;
  netHostPayout: number;
  // Platform Ledger
  platformGrossRevenue: number; // guestFee + hostFee (9%)
  totalGstRemitted: number; // guestFeeGst + hostFeeGst
  estimatedGatewayFee: number; // ~1.5% on total transaction
  platformNetProfit: number; // platformGrossRevenue - estimatedGatewayFee
  // Competitive intelligence
  competitorComparison: {
    airbnbGuestFee: number; // ~15%
    guestSavings: number;
  };
}

