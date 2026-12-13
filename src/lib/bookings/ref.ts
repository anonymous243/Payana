import crypto from "crypto";

// No 0/O, 1/I/L: easy to read out over the phone and type from a printed voucher.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/**
 * New booking reference, e.g. "PYN-7K3QX9MD".
 *
 * Was `PYN-` + a random 5-digit number (90,000 values): booking_ref is UNIQUE, so once there were a
 * few thousand bookings, a noticeable share of new checkouts would hit a duplicate and fail.
 * 8 characters from 31 symbols is ~8.5e11 values. Uses crypto randomness (not Math.random).
 */
export function newBookingRef(): string {
  const bytes = crypto.randomBytes(8);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `PYN-${out}`;
}
