import { sql } from "@/lib/db";
import { resend, DEFAULT_FROM, SUPPORT_REPLY_TO, filterStagingEmailRecipient } from "@/lib/resend";

/**
 * Emails guests get around a stay, like on Airbnb/Booking.com:
 * - pre-arrival: 1-2 days before check-in (dates, check-in time, directions, message host);
 * - review request: 1-3 days after check-out, only if no review exists yet.
 *
 * Each booking gets each email at most once: the row is claimed (marker set) before sending,
 * and the claim is undone if sending fails so the next run retries. The host's phone number
 * is never included: guests contact hosts through Payana messages.
 */

const APP_URL = "https://payana.in";
const BATCH_LIMIT = 50;

export function escapeHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDay(d: unknown): string {
  const iso = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function formatTime(hhmm: unknown): string {
  const m = /^(\d{2}):(\d{2})/.exec(String(hhmm || "14:00"));
  if (!m) return "2:00 PM";
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

function shell(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#FCFBF7;font-family:Arial,Helvetica,sans-serif;color:#0C2B24;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#FCFBF7;padding:24px 12px;"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #E8E2D5;border-radius:16px;">
<tr><td style="background:#0C2B24;padding:18px 24px;border-radius:16px 16px 0 0;color:#FCFBF7;font-size:18px;font-weight:700;letter-spacing:2px;">PAYANA</td></tr>
<tr><td style="padding:24px;font-size:14px;line-height:22px;">${body}
<p style="margin-top:24px;font-size:12px;color:#5d6e68;">Questions? Reply to this email or write to support@payana.in.</p>
</td></tr></table></td></tr></table></body></html>`;
}

function button(href: string, label: string, bg = "#0C2B24"): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;background:${bg};color:#ffffff;font-weight:700;font-size:13px;text-decoration:none;padding:11px 18px;border-radius:10px;margin:4px 8px 4px 0;">${escapeHtml(label)}</a>`;
}

async function send(to: string, subject: string, html: string): Promise<boolean> {
  if (!resend) return true; // no email provider configured (local/test): count as handled
  const gate = filterStagingEmailRecipient(to);
  if (!gate.allowed) return true;
  try {
    const { error } = await resend.emails.send({ from: DEFAULT_FROM, to: gate.target, replyTo: SUPPORT_REPLY_TO, subject, html });
    return !error;
  } catch {
    return false;
  }
}

export function preArrivalEmail(b: any): { subject: string; html: string } {
  const ref = String(b.booking_ref);
  const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([b.title, b.street_address, b.city, b.state].filter(Boolean).join(", "))}`;
  const subject = `Your stay at ${b.title} is coming up (${ref})`;
  const html = shell(
    subject,
    `<p>Namaste ${escapeHtml(b.guest_name || "Traveller")},</p>
<p>Your stay at <strong>${escapeHtml(b.title)}</strong>${b.city ? `, ${escapeHtml(b.city)}` : ""} is almost here.</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#F6F1E8;border-radius:12px;margin:12px 0;">
<tr><td style="padding:12px 16px;font-size:13px;"><strong>Check-in:</strong> ${escapeHtml(formatDay(b.check_in))}, from ${escapeHtml(formatTime(b.check_in_time))}</td></tr>
<tr><td style="padding:0 16px 12px;font-size:13px;"><strong>Check-out:</strong> ${escapeHtml(formatDay(b.check_out))}</td></tr>
<tr><td style="padding:0 16px 12px;font-size:13px;"><strong>Booking:</strong> ${escapeHtml(ref)} &middot; ${escapeHtml(b.guests)} guest(s)</td></tr>
</table>
<p>Need directions or want to share your arrival time? Message your host on Payana.</p>
<p>${button(`${APP_URL}/messages/${encodeURIComponent(ref)}`, "Message your host", "#C5832B")}${button(maps, "Directions")}${button(`${APP_URL}/trips`, "View booking", "#405750")}</p>
<p style="font-size:12px;color:#5d6e68;">Please carry a government photo ID for check-in. Keep all payments on Payana.</p>`
  );
  return { subject, html };
}

export function reviewRequestEmail(b: any): { subject: string; html: string } {
  const subject = `How was your stay at ${b.title}?`;
  const html = shell(
    subject,
    `<p>Namaste ${escapeHtml(b.guest_name || "Traveller")},</p>
<p>Thank you for staying at <strong>${escapeHtml(b.title)}</strong>. A short review helps other travellers choose and helps your host improve.</p>
<p>${button(`${APP_URL}/trips?review=${encodeURIComponent(String(b.booking_ref))}`, "Write a review", "#C5832B")}</p>
<p style="font-size:12px;color:#5d6e68;">It takes about a minute. Only guests who stayed can review.</p>`
  );
  return { subject, html };
}

async function claimAndSend(
  rows: any[],
  column: "pre_arrival_email_at" | "review_request_email_at",
  build: (b: any) => { subject: string; html: string }
): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const b of rows) {
    if (!b.email) continue;
    // Claim first so two overlapping runs cannot both send.
    const claimed =
      column === "pre_arrival_email_at"
        ? await sql`UPDATE bookings SET pre_arrival_email_at = now() WHERE id = ${b.id} AND pre_arrival_email_at IS NULL RETURNING id`
        : await sql`UPDATE bookings SET review_request_email_at = now() WHERE id = ${b.id} AND review_request_email_at IS NULL RETURNING id`;
    if (claimed.length === 0) continue;
    const { subject, html } = build(b);
    if (await send(b.email, subject, html)) {
      sent++;
    } else {
      failed++;
      if (column === "pre_arrival_email_at") await sql`UPDATE bookings SET pre_arrival_email_at = NULL WHERE id = ${b.id}`;
      else await sql`UPDATE bookings SET review_request_email_at = NULL WHERE id = ${b.id}`;
    }
  }
  return { sent, failed };
}

/** Runs both emails. Dates are India dates (Asia/Kolkata). */
export async function sendGuestLifecycleEmails() {
  const due = await sql`
    SELECT b.id, b.booking_ref, b.guest_name, b.guests, b.check_in, b.check_out,
           COALESCE(u.email, b.guest_email) AS email,
           p.title, p.city, p.state, p.street_address, p.check_in_time
    FROM bookings b
    JOIN properties p ON p.id = b.property_id
    LEFT JOIN users u ON u.id = COALESCE(b.guest_id, b.user_id)
    WHERE b.status = 'Confirmed'
      AND b.pre_arrival_email_at IS NULL
      AND COALESCE(b.payment_review_required, false) = false
      AND b.check_in BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date + 1 AND (now() AT TIME ZONE 'Asia/Kolkata')::date + 2
    ORDER BY b.check_in
    LIMIT ${BATCH_LIMIT};
  `;
  const reviewDue = await sql`
    SELECT b.id, b.booking_ref, b.guest_name, COALESCE(u.email, b.guest_email) AS email, p.title
    FROM bookings b
    JOIN properties p ON p.id = b.property_id
    LEFT JOIN users u ON u.id = COALESCE(b.guest_id, b.user_id)
    WHERE b.status = 'Completed'
      AND b.review_request_email_at IS NULL
      AND b.check_out BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date - 3 AND (now() AT TIME ZONE 'Asia/Kolkata')::date - 1
      AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id)
    ORDER BY b.check_out
    LIMIT ${BATCH_LIMIT};
  `;
  const preArrival = await claimAndSend(due, "pre_arrival_email_at", preArrivalEmail);
  const reviewRequest = await claimAndSend(reviewDue, "review_request_email_at", reviewRequestEmail);
  return { preArrival, reviewRequest };
}
