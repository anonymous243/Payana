/** Indian PIN code: 6 digits, first digit 1-9 (no PIN starts with 0). Spaces are ignored. */
export function isValidPincode(value: unknown): boolean {
  return /^[1-9][0-9]{5}$/.test(String(value ?? "").replace(/\s+/g, ""));
}
