export interface BookingRequest {
  id: string;
  guestName: string;
  guestAvatar: string;
  propertyTitle: string;
  stayId?: string | number;
  checkIn: string;
  checkOut: string;
  rawCheckIn?: string;
  rawCheckOut?: string;
  nights: number;
  guests: number;
  totalAmount: number; // what the guest paid
  hostFee: number; // Payana host fee (server)
  hostFeeGst: number; // GST on the host fee (server)
  hostNetPayout: number; // server net payout
  // Real booking statuses (bookings.status). "Pending Payment" bookings are not shown to hosts.
  status: "Confirmed" | "Checked-in" | "Completed" | "Cancelled" | "Refund Pending" | "Escrow Frozen / Dispute Raised" | string;
  disputeReason?: string;
  disputeOpenedAt?: string;
  disputeTicket?: string;
  disputeNotes?: string;
  specialRequests: string;
  guestPhone: string | null;
  guestEmail?: string | null;
  escrowSettlesAt?: string;
  noShowReportedAt?: string;
  bookedAt?: string;
}

export interface BlockedDateEntry {
  date: string; // YYYY-MM-DD
  reason: string;
  customRate?: number;
}

export interface CustomDateRate {
  price: number;
  note?: string;
  updatedAt?: string;
}


export type DateStatus =
  | { type: "booked"; booking: BookingRequest }
  | { type: "blocked"; entry: BlockedDateEntry }
  | { type: "available" };
