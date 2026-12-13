import { isStaging } from "@/lib/config";

/**
 * SMS through Fast2SMS, DLT route only (TRAI rules: every SMS must use a DLT-approved sender ID
 * and an approved template). Nothing is sent until the env vars below are set, which happens
 * only after DLT approval.
 *
 * Env vars (set in Railway only after DLT approval; never in code):
 *   SMS_PROVIDER_API_KEY           Fast2SMS API key ("Dev API" page)
 *   SMS_SENDER_ID                  DLT-approved 6-letter sender ID (header)
 *   SMS_DLT_TEMPLATE_ID            Fast2SMS message ID of the approved OTP template
 *   SMS_DLT_TEMPLATE_BOOKING_GUEST Fast2SMS message ID of the guest booking-confirmed template (optional)
 *   SMS_DLT_TEMPLATE_BOOKING_HOST  Fast2SMS message ID of the host new-booking template (optional)
 *
 * Privacy: never log phone numbers, OTPs or message text. Logs carry only the template name and
 * the outcome.
 */

const FAST2SMS_URL = "https://www.fast2sms.com/dev/bulkV2";
const TIMEOUT_MS = 10_000;
/** DLT {#var#} placeholders allow at most 30 characters each. */
const MAX_VAR_LENGTH = 30;

export type SmsTemplate = "OTP" | "BOOKING_GUEST" | "BOOKING_HOST";

const TEMPLATE_ENV: Record<SmsTemplate, string> = {
  OTP: "SMS_DLT_TEMPLATE_ID",
  BOOKING_GUEST: "SMS_DLT_TEMPLATE_BOOKING_GUEST",
  BOOKING_HOST: "SMS_DLT_TEMPLATE_BOOKING_HOST",
};

export type SmsResult = { ok: true; requestId: string | null } | { ok: false; error: string };

/**
 * Returns the 10-digit Indian mobile number (6-9 first digit) or null.
 * Accepts spaces, dashes, brackets and a +91 / 91 / 0 prefix.
 */
export function normalizeIndianMobile(input: unknown): string | null {
  let digits = String(input ?? "").replace(/[\s\-()]/g, "");
  if (digits.startsWith("+91")) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** "+91 XXXXXX3210": safe to show back to the person who typed it. */
export function maskIndianMobile(mobile: string): string {
  return `+91 XXXXXX${mobile.slice(-4)}`;
}

/** Template values: no "|" (Fast2SMS separator), no line breaks, at most 30 characters. */
export function cleanSmsVariable(value: unknown): string {
  return String(value ?? "")
    .replace(/[|\r\n\t]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_VAR_LENGTH);
}

/** True when the API key, sender ID and this template's ID are all set. */
export function isSmsTemplateConfigured(template: SmsTemplate): boolean {
  return Boolean(
    process.env.SMS_PROVIDER_API_KEY && process.env.SMS_SENDER_ID && process.env[TEMPLATE_ENV[template]]
  );
}

/**
 * Sends one DLT template SMS. Never throws. `variables` fill the template's {#var#} slots in order.
 * In staging nothing is sent (no real phones get staging messages).
 */
export async function sendDltSms(params: {
  template: SmsTemplate;
  to: string;
  variables: unknown[];
}): Promise<SmsResult> {
  const { template } = params;
  if (isStaging()) return { ok: false, error: "SMS is disabled in staging." };
  if (!isSmsTemplateConfigured(template)) return { ok: false, error: "SMS is not configured." };

  const mobile = normalizeIndianMobile(params.to);
  if (!mobile) return { ok: false, error: "Invalid mobile number." };

  const body = new URLSearchParams({
    route: "dlt",
    sender_id: String(process.env.SMS_SENDER_ID),
    message: String(process.env[TEMPLATE_ENV[template]]),
    variables_values: params.variables.map(cleanSmsVariable).join("|"),
    numbers: mobile,
    flash: "0",
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(FAST2SMS_URL, {
      method: "POST",
      headers: {
        authorization: String(process.env.SMS_PROVIDER_API_KEY),
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: body.toString(),
      signal: controller.signal,
      cache: "no-store",
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data || data.return !== true) {
      console.error(`[SMS] ${template} send failed (HTTP ${res.status})`);
      return { ok: false, error: "SMS provider rejected the request." };
    }
    return { ok: true, requestId: data.request_id ? String(data.request_id) : null };
  } catch (err: any) {
    console.error(`[SMS] ${template} send error: ${err?.name === "AbortError" ? "timeout" : "network"}`);
    return { ok: false, error: "Could not reach the SMS provider." };
  } finally {
    clearTimeout(timer);
  }
}

/** First word of a name, for "Hi Ravi" style templates. */
function firstName(name: unknown, fallback: string): string {
  const first = String(name ?? "").trim().split(/\s+/)[0];
  return first || fallback;
}

/** Best-effort booking alerts after a confirmed payment. Never throws; skips missing templates/phones. */
export async function sendBookingSmsAlerts(booking: {
  bookingRef: string;
  propertyTitle: string;
  checkIn: string;
  nights: number;
  guestName?: string | null;
  guestPhone?: string | null;
  hostPhone?: string | null;
}): Promise<void> {
  const checkIn = String(booking.checkIn || "").slice(0, 10);
  const jobs: Promise<SmsResult>[] = [];
  if (booking.guestPhone && isSmsTemplateConfigured("BOOKING_GUEST")) {
    // Template: Hi {#var#}, your Payana booking {#var#} at {#var#} for {#var#} is confirmed. - ZORVAK
    jobs.push(
      sendDltSms({
        template: "BOOKING_GUEST",
        to: booking.guestPhone,
        variables: [firstName(booking.guestName, "Guest"), booking.bookingRef, booking.propertyTitle, checkIn],
      })
    );
  }
  if (booking.hostPhone && isSmsTemplateConfigured("BOOKING_HOST")) {
    // Template: New Payana booking {#var#} at {#var#}: check-in {#var#}, {#var#} night(s). Details in your host dashboard. - ZORVAK
    // No guest phone or name in the host SMS (host sees guest details in the dashboard).
    jobs.push(
      sendDltSms({
        template: "BOOKING_HOST",
        to: booking.hostPhone,
        variables: [booking.bookingRef, booking.propertyTitle, checkIn, String(booking.nights || 1)],
      })
    );
  }
  await Promise.allSettled(jobs);
}
