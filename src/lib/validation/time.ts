/**
 * Normalises a clock time to "HH:MM" (24h), the format the properties.check_in_time constraint
 * requires. Accepts "14:00", "2:00 PM", "02:00 pm", "11 AM". Returns the fallback when unreadable.
 */
export function toHHMM(value: unknown, fallback: string): string {
  const raw = String(value ?? "").trim().toUpperCase();
  const match = raw.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(AM|PM)?$/);
  if (!match) return fallback;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  const meridiem = match[3];
  if (minutes > 59) return fallback;
  if (meridiem) {
    if (hours < 1 || hours > 12) return fallback;
    if (meridiem === "AM" && hours === 12) hours = 0;
    if (meridiem === "PM" && hours !== 12) hours += 12;
  } else if (hours > 23) {
    return fallback;
  }
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}
