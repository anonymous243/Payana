import { NextResponse } from "next/server";
import { getPlatformSettings } from "./store";

/**
 * Maintenance mode ("pause new bookings").
 *
 * When paused:
 *  - POST /api/payments/create-order and POST /api/bookings refuse with 503 BOOKINGS_PAUSED,
 *    before any Razorpay order or inventory hold is created.
 *  - createTransactionalBooking refuses too (defence in depth).
 *  - Payment verify + webhook are NOT blocked: money already taken must still confirm or be
 *    flagged for refund by the normal late-payment rules.
 *  - Browsing, login, cancellations, refunds, host and admin tools keep working.
 */

export const BOOKINGS_PAUSED_CODE = "BOOKINGS_PAUSED";
export const DEFAULT_PAUSED_MESSAGE =
  "New bookings are paused for a short while for maintenance. Please try again soon.";
export const MAX_PAUSED_MESSAGE_LENGTH = 280;

export interface BookingPauseState {
  paused: boolean;
  message: string | null;
  pausedAt: string | null;
}

export async function getBookingPauseState(): Promise<BookingPauseState> {
  const settings = await getPlatformSettings();
  const paused = settings.bookings_paused === true;
  return {
    paused,
    message: paused ? settings.bookings_paused_message || DEFAULT_PAUSED_MESSAGE : null,
    pausedAt: paused ? settings.bookings_paused_at || null : null,
  };
}

export class BookingsPausedError extends Error {
  constructor(message = DEFAULT_PAUSED_MESSAGE) {
    super(message);
    this.name = "BookingsPausedError";
  }
}

/** Returns a 503 response when bookings are paused, otherwise null. */
export async function bookingsPausedResponse(): Promise<NextResponse | null> {
  const state = await getBookingPauseState();
  if (!state.paused) return null;
  return NextResponse.json(
    { error: state.message, code: BOOKINGS_PAUSED_CODE },
    { status: 503, headers: { "Retry-After": "600", "Cache-Control": "no-store" } }
  );
}

/** Throws BookingsPausedError when bookings are paused. */
export async function assertBookingsOpen(): Promise<void> {
  const state = await getBookingPauseState();
  if (state.paused) throw new BookingsPausedError(state.message || DEFAULT_PAUSED_MESSAGE);
}

/** Cleans an admin-entered message: trims, strips control characters, caps length. */
export function sanitizePausedMessage(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.replace(/[\u0000-\u001F\u007F<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_PAUSED_MESSAGE_LENGTH);
}
