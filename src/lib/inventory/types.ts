/**
 * Payana Inventory & Booking Domain Types
 * Supporting BOTH Entire-Property (Villas, Haveli, Homestay) and Room-Based (Hotels, Resorts, Lodges)
 */

export type InventoryModel = "ENTIRE_PROPERTY" | "ROOM_BASED";

export type AllocationStatus = "CONFIRMED" | "HELD" | "MAINTENANCE_BLOCKED" | "RELEASED";

export type BookingStatus =
  | "Pending Payment"
  | "Confirmed"
  | "Awaiting Check-in"
  | "Completed"
  | "Cancelled"
  | "Declined"
  | "Escrow Frozen / Dispute Raised"
  | "Action Required";

export type BookingEventType =
  | "BOOKING_CREATED"
  | "INVENTORY_HELD"
  | "INVENTORY_ALLOCATED"
  | "BOOKING_CONFIRMED"
  | "BOOKING_CANCELLED"
  | "INVENTORY_RELEASED"
  | "DISPUTE_RAISED"
  | "DISPUTE_RESOLVED"
  | "ESCROW_SETTLED";

export interface PropertyRecord {
  id: string;
  host_id?: string | null;
  title: string;
  category: string;
  space_type?: string;
  inventory_model: InventoryModel;
  nightly_price: number;
  cleaning_fee: number;
  max_guests: number;
  bedrooms: number;
  beds: number;
  bathrooms: number;
  city: string;
  state: string;
  street_address: string;
  status: string;
  check_in_time?: string;
  check_out_time?: string;
  cancellation_policy?: string;
  host_name?: string | null;
  host_phone?: string | null;
}

export interface RoomTypeRecord {
  id: string;
  property_id: string;
  name: string;
  description?: string | null;
  max_occupancy: number;
  adult_capacity: number;
  child_capacity: number;
  total_inventory: number;
  base_price: number;
  cleaning_fee: number;
  amenities: string[];
  photos: string[];
  active: boolean;
  created_at?: string;
}

export interface InventoryAllocationRecord {
  id: string;
  property_id: string;
  room_type_id?: string | null;
  booking_id?: string | null;
  allocation_date: string; // YYYY-MM-DD
  allocated_count: number;
  status: AllocationStatus;
  hold_expires_at?: string | null;
  notes?: string | null;
}

export interface PriceSnapshot {
  pricing_version: string;
  calculated_at: string;
  currency: string;
  nights: number;
  units_booked: number;
  nightly_rates: number[];
  base_price: number;
  cleaning_fee: number;
  discount: number;
  guest_fee_rate: number;
  guest_fee: number;
  guest_fee_gst_rate: number;
  guest_fee_gst: number;
  total_paid: number;
  host_fee_rate: number;
  host_fee: number;
  host_fee_gst_rate: number;
  host_fee_gst: number;
  net_host_payout: number;
  room_gst?: number;
  price_breakdown?: any;
  prices_include_gst?: boolean;
  competitor_comparison: {
    airbnb_guest_fee: number;
    guest_savings: number;
  };
}

export interface AvailabilityNight {
  date: string; // YYYY-MM-DD
  available: boolean;
  total_inventory: number;
  allocated_count: number;
  remaining_inventory: number;
  price: number;
}

export interface AvailabilityResult {
  available: boolean;
  property_id: string;
  inventory_model: InventoryModel;
  room_type_id?: string;
  check_in: string;
  check_out: string;
  nights: number;
  total_inventory: number;
  nights_breakdown: AvailabilityNight[];
  reason?: string;
}

export interface CreateBookingParams {
  /** Reference to use (e.g. the one already sent to Razorpay as the order receipt). Generated if omitted. */
  booking_ref?: string;
  property_id: string;
  room_type_id?: string | null;
  units_booked?: number;
  guest_id?: string | null;
  guest_name: string;
  guest_email?: string | null;
  guest_phone?: string | null;
  guest_avatar?: string | null;
  check_in: string; // YYYY-MM-DD
  check_out: string; // YYYY-MM-DD
  guests: number;
  special_requests?: string | null;
  meal_plan?: string | null;
  id_type?: string | null;
  id_number?: string | null;
  payment_method?: string;
  idempotency_key?: string | null;
  price_breakdown?: any;
  cancellation_policy_id?: string | null;
  cancellation_policy_snapshot?: any;
  // If instant confirmation is requested (e.g. simulated payment in Phase 2)
  instant_confirm?: boolean;
}

