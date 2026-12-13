import { Resend } from "resend";
import { isProduction, isStaging } from "@/lib/config";
import { maskEmail } from "@/lib/masking";

const resendApiKey = process.env.RESEND_API_KEY;

export const resend = resendApiKey ? new Resend(resendApiKey) : null;

interface SendOtpEmailParams {
  to: string;
  code: string;
  name?: string;
  /** Email template to use (not an authorization role). */
  role?: "guest" | "host" | "admin_console";
}

export interface BookingConfirmationParams {
  to: string;
  guestName: string;
  bookingId: string;
  propertyTitle: string;
  propertyAddress: string;
  propertyCity: string;
  propertyCoverPhoto?: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  spaceType?: string;
  hostName: string;
  /** Not shown in the email: guests contact the host through Payana messages. */
  hostPhone?: string;
  totalPaid: number;
  basePrice?: number;
  roomRate?: number;
  roomGst?: number;
  cleaningFee?: number;
  guestFee?: number;
  guestFeeGst?: number;
  gst?: number;
  paymentMethod?: string;
}

export interface HostBookingAlertParams {
  to: string;
  hostName: string;
  propertyTitle: string;
  bookingId: string;
  guestName: string;
  guestPhone: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  hostPayout: number;
}

export const DEFAULT_FROM = process.env.RESEND_FROM_EMAIL || (isStaging() ? "Payana Staging <staging@payana.in>" : "Payana <support@payana.in>");
export const SUPPORT_REPLY_TO = "support@payana.in";

/**
 * Staging outgoing email gatekeeper.
 * Outgoing emails in staging are strictly restricted to STAGING_EMAIL_ALLOWLIST
 * or rerouted to STAGING_EMAIL_SINK. Arbitrary recipient dispatches are blocked.
 */
export function filterStagingEmailRecipient(to: string): {
  allowed: boolean;
  target: string;
  redirected: boolean;
  reason?: string;
} {
  if (!isStaging()) {
    return { allowed: true, target: to, redirected: false };
  }

  const allowlistRaw = process.env.STAGING_EMAIL_ALLOWLIST || "";
  const allowlist = allowlistRaw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const normalizedTo = to.trim().toLowerCase();
  const isExplicitlyAllowed = allowlist.some((entry) => {
    if (entry.startsWith("*@")) {
      const domain = entry.slice(2);
      return normalizedTo.endsWith(`@${domain}`);
    }
    return entry === normalizedTo;
  });

  if (isExplicitlyAllowed) {
    return { allowed: true, target: to, redirected: false };
  }

  // If STAGING_EMAIL_SINK is configured, safely redirect
  const sink = process.env.STAGING_EMAIL_SINK?.trim();
  if (sink) {
    return {
      allowed: true,
      target: sink,
      redirected: true,
      reason: `Redirected to staging sink ${maskEmail(sink)}`,
    };
  }

  // Otherwise, safely sink/suppress without failure
  return {
    allowed: false,
    target: to,
    redirected: false,
    reason: `Suppressed in staging: recipient is not in STAGING_EMAIL_ALLOWLIST`,
  };
}

/**
 * 1. Passwordless Verification OTP Email
 */
export async function sendOtpEmail({ to, code, name = "Traveler", role = "guest" }: SendOtpEmailParams) {
  if (!resend) {
    // Never print the code: anyone who can read logs could sign in as the user.
    // Outside development a missing key is an outage, so report failure instead of pretending.
    if (isProduction() || isStaging()) {
      console.error("RESEND_API_KEY is not configured: sign-in code email NOT sent.");
      return { success: false, error: "Email service is not configured." };
    }
    console.warn("RESEND_API_KEY is not configured (development): sign-in code email not sent.");
    return { success: true, simulated: true };
  }

  const isAdmin = role === "admin_console";
  const isHost = role === "host";

  // Dedicated Executive Template for Platform Administrators
  const digits = code.toString().trim().split("");
  const digitCells = digits
    .map(
      (d) => `
        <td align="center" valign="middle" style="padding: 0 4px;">
          <div style="width: 44px; height: 54px; line-height: 54px; background-color: #12382e; border: 1px solid #245749; border-radius: 10px; font-size: 26px; font-weight: 700; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; text-align: center; box-shadow: 0 2px 6px rgba(0,0,0,0.2);">
            ${d}
          </div>
        </td>`
    )
    .join("");

  const adminHtml = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Payana Admin Verification Code</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #071914; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #ecfdf5;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #071914; padding: 48px 16px;">
          <tr>
            <td align="center">
              <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 500px; background-color: #0a211b; border-radius: 18px; border: 1px solid #1a4d40; overflow: hidden; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);">
                
                <!-- Gold Accent Top Border -->
                <tr>
                  <td style="height: 3px; background: linear-gradient(90deg, #d4a359 0%, #10b981 100%);"></td>
                </tr>

                <!-- Clean Brand Header -->
                <tr>
                  <td style="padding: 32px 32px 24px; text-align: center; border-bottom: 1px solid #143d33;">
                    <div style="font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: 3px; text-transform: uppercase;">
                      PAYANA
                    </div>
                    <div style="font-size: 10px; text-transform: uppercase; letter-spacing: 2px; color: #d4a359; margin-top: 6px; font-weight: 700;">
                      Operations Console
                    </div>
                  </td>
                </tr>

                <!-- Content Body -->
                <tr>
                  <td style="padding: 32px 32px 28px; text-align: left;">
                    <h2 style="font-size: 20px; font-weight: 700; color: #ffffff; margin: 0 0 10px 0;">
                      Sign in to Payana Admin
                    </h2>
                    <p style="font-size: 13px; line-height: 22px; color: #a7bdb6; margin: 0 0 24px 0;">
                      Enter the one-time verification code below to authenticate your administrative session for <strong style="color: #ffffff;">${to}</strong>.
                    </p>

                    <!-- 6-Digit Pill Container -->
                    <div style="background-color: #061814; border: 1px solid #143d33; border-radius: 14px; padding: 22px 16px; margin: 24px 0; text-align: center;">
                      <table align="center" cellpadding="0" cellspacing="0" style="margin: 0 auto;">
                        <tr>
                          ${digitCells}
                        </tr>
                      </table>
                      <div style="font-size: 11px; color: #7e9a92; margin-top: 14px; font-weight: 500;">
                        ⏱ Valid for 10 minutes • Step-Up TOTP code required next
                      </div>
                    </div>

                    <!-- Context Box -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #061814; border: 1px solid #143d33; border-radius: 10px; margin: 20px 0; font-size: 12px;">
                      <tr>
                        <td style="padding: 10px 14px; border-bottom: 1px solid #0f2e26; color: #7e9a92; width: 36%;">Target Portal</td>
                        <td style="padding: 10px 14px; border-bottom: 1px solid #0f2e26; color: #ffffff; font-weight: 600;">payana.in/admin</td>
                      </tr>
                      <tr>
                        <td style="padding: 10px 14px; border-bottom: 1px solid #0f2e26; color: #7e9a92;">Authorized User</td>
                        <td style="padding: 10px 14px; border-bottom: 1px solid #0f2e26; color: #ffffff; font-weight: 600;">${to}</td>
                      </tr>
                      <tr>
                        <td style="padding: 10px 14px; color: #7e9a92;">Verification Mode</td>
                        <td style="padding: 10px 14px; color: #d4a359; font-weight: 600;">Email OTP + Authenticator MFA</td>
                      </tr>
                    </table>

                    <!-- Security Assurance Note -->
                    <p style="font-size: 12px; line-height: 19px; color: #7e9a92; margin: 20px 0 0 0;">
                      🔒 If you did not initiate this sign-in attempt, no action is needed. Your account remains protected by multi-factor authentication. For security inquiries, contact <a href="mailto:support@payana.in" style="color: #d4a359; text-decoration: none; font-weight: 600;">support@payana.in</a>.
                    </p>
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="padding: 20px 32px; background-color: #061814; border-top: 1px solid #143d33; text-align: center;">
                    <p style="font-size: 11px; color: #5a746d; margin: 0; line-height: 18px;">
                      Payana Travel Technologies &amp; ZORVAK Studios LLP<br>
                      2-7-169/19, Prashanthi Nagar, Gangawati, Koppal, Karnataka – 583227, India
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  // Dedicated Host Partner Verification Template
  const hostDigitCells = digits
    .map(
      (d) => `
        <td align="center" valign="middle" style="padding: 0 4px;">
          <div style="width: 44px; height: 54px; line-height: 54px; background-color: #0c2b24; border: 1.5px solid #c59b4e; border-radius: 10px; font-size: 26px; font-weight: 700; color: #ffffff; font-family: 'Courier New', Courier, monospace; text-align: center; box-shadow: 0 3px 8px rgba(12, 43, 36, 0.15);">
            ${d}
          </div>
        </td>`
    )
    .join("");

  const hostDisplayName = name && name !== "Traveler" ? name : "Host Partner";

  const hostHtml = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Payana Host Verification Code</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f4efe6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1f3b34;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f4efe6; padding: 40px 16px;">
          <tr>
            <td align="center">
              <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 540px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e0d7c7; overflow: hidden; box-shadow: 0 12px 40px rgba(12, 43, 36, 0.08);">
                
                <!-- Gold Accent Top Border -->
                <tr>
                  <td style="height: 4px; background: linear-gradient(90deg, #d4a359 0%, #15473c 100%);"></td>
                </tr>

                <!-- Host Partner Brand Header -->
                <tr>
                  <td style="padding: 34px 32px 28px; background: linear-gradient(135deg, #09261f 0%, #123e33 100%); text-align: center;">
                    <div style="font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: 3px; text-transform: uppercase;">
                      PAYANA
                    </div>
                    <div style="display: inline-block; background-color: rgba(212, 163, 89, 0.15); border: 1px solid #d4a359; border-radius: 100px; padding: 4px 14px; margin-top: 10px; font-size: 11px; font-weight: 700; color: #e6be7e; letter-spacing: 1.5px; text-transform: uppercase;">
                      Host Partner Portal • Direct Payouts
                    </div>
                  </td>
                </tr>

                <!-- Content Body -->
                <tr>
                  <td style="padding: 36px 36px 28px; text-align: left;">
                    <h2 style="font-size: 21px; font-weight: 700; color: #0c2b24; margin: 0 0 10px 0;">
                      Namaste ${hostDisplayName},
                    </h2>
                    <p style="font-size: 14px; line-height: 23px; color: #4a5e59; margin: 0 0 24px 0;">
                      Use the confidential one-time password below to authenticate your session and access your <strong>Payana Host Dashboard</strong> and reservation management.
                    </p>

                    <!-- Host OTP Card -->
                    <div style="background-color: #f7f4ec; border: 1.5px solid #dcd3c1; border-radius: 16px; padding: 26px 16px; margin: 24px 0; text-align: center;">
                      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 2px; color: #8a571c; margin-bottom: 14px;">
                        Your Host Verification Code
                      </div>
                      <table align="center" cellpadding="0" cellspacing="0" style="margin: 0 auto;">
                        <tr>
                          ${hostDigitCells}
                        </tr>
                      </table>
                      <div style="font-size: 11px; color: #71827d; margin-top: 14px; font-weight: 500;">
                        ⏱ Valid for 10 minutes • Single-use only
                      </div>
                    </div>

                    <!-- Partner Session & Benefits Box -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #faf8f3; border: 1px solid #e7ded0; border-radius: 12px; margin: 24px 0 20px; font-size: 12px;">
                      <tr>
                        <td style="padding: 11px 16px; border-bottom: 1px solid #ebe4d8; color: #6b807a; width: 40%;">Target Portal</td>
                        <td style="padding: 11px 16px; border-bottom: 1px solid #ebe4d8; color: #0c2b24; font-weight: 600;">payana.in/host</td>
                      </tr>
                      <tr>
                        <td style="padding: 11px 16px; border-bottom: 1px solid #ebe4d8; color: #6b807a;">Host Commission</td>
                        <td style="padding: 11px 16px; border-bottom: 1px solid #ebe4d8; color: #0c2b24; font-weight: 600;">Flat 4% (You keep 96% in your bank)</td>
                      </tr>
                      <tr>
                        <td style="padding: 11px 16px; border-bottom: 1px solid #ebe4d8; color: #6b807a;">Direct Settlements</td>
                        <td style="padding: 11px 16px; border-bottom: 1px solid #ebe4d8; color: #0c2b24; font-weight: 600;">Via UPI / NEFT within 24h of check-in</td>
                      </tr>
                      <tr>
                        <td style="padding: 11px 16px; color: #6b807a;">Guest Identity</td>
                        <td style="padding: 11px 16px; color: #0c2b24; font-weight: 600;">100% Aadhaar / Passport verified travelers</td>
                      </tr>
                    </table>

                    <!-- Dedicated Host Concierge -->
                    <div style="background-color: #f1f8f5; border: 1px solid #c2e2d5; border-radius: 12px; padding: 14px 16px; margin: 20px 0;">
                      <table width="100%" cellpadding="0" cellspacing="0">
                        <tr>
                          <td valign="middle" style="font-size: 12px; line-height: 19px; color: #164e3f;">
                            <strong style="color: #0c2b24;">Host Partner Concierge &amp; Onboarding:</strong><br>
                            Need assistance with your property listing or calendar? Email <a href="mailto:support@payana.in" style="color: #0c2b24; font-weight: 700; text-decoration: underline;">support@payana.in</a>.
                          </td>
                        </tr>
                      </table>
                    </div>

                    <!-- Security Assurance Note -->
                    <p style="font-size: 11px; line-height: 18px; color: #879994; margin: 20px 0 0 0;">
                      🔒 Payana staff will <strong>never</strong> ask for your login code, bank OTP, or account password. If you did not initiate this request, write to <a href="mailto:support@payana.in" style="color: #0c2b24; font-weight: 600; text-decoration: none;">support@payana.in</a>.
                    </p>
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="padding: 22px 36px; background-color: #faf8f5; border-top: 1px solid #eee8dc; text-align: center;">
                    <p style="font-size: 11px; color: #8c9b97; margin: 0; line-height: 18px;">
                      Payana Hospitality • Host Partner Operations<br>
                      Operated by ZORVAK Studios LLP • 2-7-169/19, Prashanthi Nagar, Gangawati, Koppal, Karnataka – 583227, India
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  // Standard Guest Traveler Verification Template
  const standardHtml = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Payana Verification Code</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f7f4ee; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1f3b34;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f7f4ee; padding: 40px 16px;">
          <tr>
            <td align="center">
              <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 520px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e5dfd3; overflow: hidden; box-shadow: 0 10px 35px rgba(12, 43, 36, 0.08);">
                
                <!-- Brand Header -->
                <tr>
                  <td style="padding: 36px 32px 28px; background: linear-gradient(135deg, #0c2b24 0%, #15473c 100%); text-align: center;">
                    <div style="font-size: 28px; font-weight: 800; color: #ffffff; letter-spacing: 2px; text-transform: uppercase;">
                      PAYANA
                    </div>
                    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: #d4a359; margin-top: 6px; font-weight: 600;">
                      Meaningful Stays Across India • Guest Account
                    </div>
                  </td>
                </tr>

                <!-- Content Body -->
                <tr>
                  <td style="padding: 36px 36px 28px; text-align: left;">
                    <h2 style="font-size: 20px; font-weight: 700; color: #0c2b24; margin: 0 0 12px 0;">
                      Namaste ${name},
                    </h2>
                    <p style="font-size: 14px; line-height: 22px; color: #526762; margin: 0 0 24px 0;">
                      Use the confidential one-time password below to authenticate your session. Never share this code with anyone.
                    </p>

                    <!-- OTP Code Card -->
                    <div style="background-color: #f6f3ea; border: 2px dashed #b87326; border-radius: 16px; padding: 24px 16px; text-align: center; margin: 24px 0;">
                      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 2px; color: #8a571c; margin-bottom: 8px;">
                        Your Verification Code
                      </div>
                      <div style="font-size: 38px; font-weight: 800; letter-spacing: 12px; color: #0c2b24; font-family: 'Courier New', monospace; padding-left: 12px;">
                        ${code}
                      </div>
                      <div style="font-size: 12px; color: #71827d; margin-top: 8px;">
                        ⏳ Valid for 10 minutes • Single-use only
                      </div>
                    </div>

                    <div style="background-color: #fbfbf9; border-left: 3px solid #0c2b24; padding: 12px 14px; margin-top: 24px; border-radius: 0 8px 8px 0;">
                      <p style="font-size: 12px; line-height: 18px; color: #71827d; margin: 0;">
                        🔒 If you did not request this login code, you can safely ignore this email or write to <a href="mailto:support@payana.in" style="color: #b87326; text-decoration: none; font-weight: 600;">support@payana.in</a>.
                      </p>
                    </div>
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="padding: 22px 36px; background-color: #faf8f5; border-top: 1px solid #eee8dc; text-align: center;">
                    <p style="font-size: 11px; color: #8c9b97; margin: 0; line-height: 18px;">
                      Payana Hospitality • Operated by ZORVAK Studios LLP<br>
                      2-7-169/19, Prashanthi Nagar, Gangawati, Koppal, Karnataka – 583227, India
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  const subject = isAdmin
    ? `Payana Admin sign-in code: ${code}`
    : isHost
    ? `${code} is your Payana Host verification code`
    : `${code} is your Payana verification code`;

  let html = standardHtml;
  if (isAdmin) {
    html = adminHtml;
  } else if (isHost) {
    html = hostHtml;
  }

  const recipientGate = filterStagingEmailRecipient(to);
  if (!recipientGate.allowed) {
    console.warn(`[STAGING EMAIL SINK] OTP email suppressed for ${maskEmail(to)}: ${recipientGate.reason}`);
    return { success: true, simulated: true, sink: true, message: recipientGate.reason };
  }

  const effectiveTo = recipientGate.target;
  const effectiveSubject = recipientGate.redirected
    ? `[STAGING -> ${maskEmail(to)}] ${subject}`
    : subject;

  try {
    const { data, error } = await resend.emails.send({
      from: DEFAULT_FROM,
      to: effectiveTo,
      replyTo: SUPPORT_REPLY_TO,
      subject: effectiveSubject,
      html,
    });

    if (error) {
      console.error("Resend OTP send error:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (err: any) {
    console.error("Failed to send OTP email via Resend:", err);
    return { success: false, error: err?.message || "Failed to send email" };
  }
}

/**
 * 2. Traveler Booking Confirmation Voucher (Stay Pass)
 */
export async function sendBookingConfirmationEmail(params: BookingConfirmationParams) {
  if (!resend) {
    console.warn("⚠️ RESEND_API_KEY is not configured. Simulating booking confirmation for:", params.bookingId);
    return { success: true, simulated: true };
  }

  const {
    to,
    guestName: _guestName,
    bookingId,
    propertyTitle,
    propertyAddress,
    propertyCity,
    propertyCoverPhoto = "",
    checkIn,
    checkOut,
    nights,
    guests,
    spaceType = "Entire Private Property",
    hostName,
    totalPaid,
    basePrice = totalPaid * 0.85,
    roomRate,
    roomGst,
    cleaningFee = 0,
    guestFee,
    guestFeeGst,
    gst = totalPaid * 0.15,
    paymentMethod = "Razorpay Instant UPI",
  } = params;

  // Guests reach the host through Payana messages; the host's phone number is not put in the email.
  const messagesUrl = `https://payana.in/messages/${encodeURIComponent(bookingId)}`;
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${propertyTitle}, ${propertyAddress}`)}`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Payana Booking Voucher • ${bookingId}</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f7f4ee; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1f3b34;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f7f4ee; padding: 40px 16px;">
          <tr>
            <td align="center">
              <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e5dfd3; overflow: hidden; box-shadow: 0 10px 40px rgba(12, 43, 36, 0.09);">
                
                <!-- Hero Header -->
                <tr>
                  <td style="padding: 32px 32px 24px; background: linear-gradient(135deg, #0c2b24 0%, #15473c 100%); text-align: center;">
                    <div style="font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: 2px;">
                      PAYANA
                    </div>
                    <div style="display: inline-block; background-color: rgba(212, 163, 89, 0.2); border: 1px solid #d4a359; border-radius: 30px; padding: 6px 16px; margin-top: 12px;">
                      <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #ffd58a; font-weight: 700;">
                        ✓ RESERVATION CONFIRMED • PASS #${bookingId}
                      </span>
                    </div>
                  </td>
                </tr>

                <!-- Property Cover Image -->
                ${propertyCoverPhoto ? `<tr>
                  <td>
                    <img src="${propertyCoverPhoto}" alt="${propertyTitle}" width="600" style="width: 100%; max-height: 240px; object-fit: cover; display: block;" />
                  </td>
                </tr>` : ""}

                <!-- Stay Summary Card -->
                <tr>
                  <td style="padding: 28px 32px 20px;">
                    <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; color: #b87326; margin-bottom: 4px;">
                      ${propertyCity} • ${spaceType}
                    </div>
                    <h1 style="font-size: 22px; font-weight: 800; color: #0c2b24; margin: 0 0 6px 0;">
                      ${propertyTitle}
                    </h1>
                    <p style="font-size: 13px; color: #627571; margin: 0 0 24px 0; line-height: 18px;">
                      📍 ${propertyAddress}
                    </p>

                    <!-- Date Schedule Box -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #fbf9f4; border: 1px solid #e8e2d4; border-radius: 14px; margin-bottom: 24px;">
                      <tr>
                        <td width="50%" style="padding: 18px 20px; border-right: 1px solid #e8e2d4;">
                          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #71827d;">
                            CHECK-IN
                          </div>
                          <div style="font-size: 16px; font-weight: 800; color: #0c2b24; margin-top: 4px;">
                            ${checkIn}
                          </div>
                          <div style="font-size: 12px; color: #889793; margin-top: 2px;">
                            From 2:00 PM IST
                          </div>
                        </td>
                        <td width="50%" style="padding: 18px 20px;">
                          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #71827d;">
                            CHECK-OUT
                          </div>
                          <div style="font-size: 16px; font-weight: 800; color: #0c2b24; margin-top: 4px;">
                            ${checkOut}
                          </div>
                          <div style="font-size: 12px; color: #889793; margin-top: 2px;">
                            Until 11:00 AM IST
                          </div>
                        </td>
                      </tr>
                    </table>

                    <!-- Trip Specs -->
                    <div style="font-size: 13px; color: #475a55; padding-bottom: 20px; border-bottom: 1px solid #efeae0;">
                      <strong>Travelers:</strong> ${guests} Guest(s) &nbsp;•&nbsp; <strong>Duration:</strong> ${nights} Night(s) &nbsp;•&nbsp; <strong>Voucher:</strong> Active Pass
                    </div>

                    <!-- Host Contact & Direction Action Card -->
                    <div style="background: linear-gradient(135deg, #f4faf7 0%, #e8f4ee 100%); border: 1px solid #b7dfcc; border-radius: 14px; padding: 20px; margin: 24px 0;">
                      <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #0c2b24; margin-bottom: 6px;">
                        🤝 Your Dedicated Host
                      </div>
                      <div style="font-size: 16px; font-weight: 800; color: #0c2b24;">
                        ${hostName} <span style="font-size: 11px; background-color: #0c2b24; color: #ffd58a; padding: 2px 8px; border-radius: 12px; margin-left: 6px;">Verified Host</span>
                      </div>
                      <div style="font-size: 13px; color: #405750; margin-top: 4px;">
                        Questions about directions or arrival? Message your host on Payana. Keep payments on Payana.
                      </div>

                      <!-- Buttons -->
                      <table cellpadding="0" cellspacing="0" style="margin-top: 16px;">
                        <tr>
                          <td style="padding-right: 12px;">
                            <a href="${messagesUrl}" target="_blank" style="display: inline-block; background-color: #c5832b; color: #ffffff; font-size: 13px; font-weight: 700; text-decoration: none; padding: 10px 18px; border-radius: 8px;">
                              💬 Message your host
                            </a>
                          </td>
                          <td>
                            <a href="${mapsUrl}" target="_blank" style="display: inline-block; background-color: #0c2b24; color: #ffffff; font-size: 13px; font-weight: 700; text-decoration: none; padding: 10px 18px; border-radius: 8px;">
                              🗺️ Directions
                            </a>
                          </td>
                        </tr>
                      </table>
                    </div>

                    <!-- Financial Summary Ledger -->
                    <div style="font-size: 14px; font-weight: 800; color: #0c2b24; margin-bottom: 12px;">
                      Payment Breakdown (${paymentMethod})
                    </div>
                    <table width="100%" cellpadding="0" cellspacing="0" style="font-size: 13px; color: #526762; margin-bottom: 24px; line-height: 24px;">
                      <tr>
                        <td>Room Rate (${nights} Nights)</td>
                        <td align="right">₹${(roomRate !== undefined ? roomRate : basePrice).toLocaleString("en-IN")}</td>
                      </tr>
                      ${
                        roomGst !== undefined
                          ? `<tr>
                              <td>Room Accommodation GST</td>
                              <td align="right">₹${Math.round(roomGst).toLocaleString("en-IN")}</td>
                            </tr>`
                          : ""
                      }
                      ${
                        cleaningFee > 0
                          ? `<tr>
                              <td>Cleaning & Linen Sanitization</td>
                              <td align="right">₹${cleaningFee.toLocaleString("en-IN")}</td>
                            </tr>`
                          : ""
                      }
                      ${
                        guestFee !== undefined && guestFee > 0
                          ? `<tr>
                              <td>Platform Service Fee (5%)</td>
                              <td align="right">₹${Math.round(guestFee).toLocaleString("en-IN")}</td>
                            </tr>`
                          : ""
                      }
                      ${
                        guestFeeGst !== undefined && guestFeeGst > 0
                          ? `<tr>
                              <td>GST on Platform Fee (18%)</td>
                              <td align="right">₹${Math.round(guestFeeGst).toLocaleString("en-IN")}</td>
                            </tr>`
                          : roomGst === undefined
                          ? `<tr>
                              <td>GST (Statutory Room Tax)</td>
                              <td align="right">₹${Math.round(gst).toLocaleString("en-IN")}</td>
                            </tr>`
                          : ""
                      }
                      <tr style="border-top: 1px dashed #d5cdbd; font-size: 16px; font-weight: 800; color: #0c2b24;">
                        <td style="padding-top: 8px;">Total Paid (All Inclusive)</td>
                        <td align="right" style="padding-top: 8px; color: #0c2b24;">₹${totalPaid.toLocaleString("en-IN")}</td>
                      </tr>
                    </table>

                    <!-- Escrow Protection Guarantee -->
                    <div style="background-color: #fffdfa; border: 1px solid #e8dfcd; border-radius: 12px; padding: 16px;">
                      <div style="font-size: 12px; font-weight: 800; color: #8a571c; display: flex; align-items: center; gap: 6px;">
                        🛡️ Payana 24-Hour Guest Escrow Guarantee
                      </div>
                      <p style="font-size: 12px; line-height: 18px; color: #627571; margin: 6px 0 0 0;">
                        Your payment is held securely in the Payana Escrow Vault and is only disbursed to the host 24 hours after you successfully check in. If the property does not match its description, you are covered by our 30-Minute Disruption Desk.
                      </p>
                    </div>

                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="padding: 24px 32px; background-color: #faf8f5; border-top: 1px solid #eee8dc; text-align: center;">
                    <p style="font-size: 12px; color: #71827d; margin: 0 0 6px 0;">
                      Questions about your stay? Reply directly to this email or contact <a href="mailto:support@payana.in" style="color: #b87326; text-decoration: none; font-weight: 700;">support@payana.in</a>.
                    </p>
                    <p style="font-size: 11px; color: #9aa8a4; margin: 0;">
                      Payana Hospitality • Operated by ZORVAK Studios LLP • Gangawati, Koppal, Karnataka – 583227, India
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  const rawSubject = `Booking Confirmed: ${propertyTitle} (#${bookingId})`;
  const recipientGate = filterStagingEmailRecipient(to);
  if (!recipientGate.allowed) {
    console.warn(`[STAGING EMAIL SINK] Booking confirmation suppressed for ${maskEmail(to)}: ${recipientGate.reason}`);
    return { success: true, simulated: true, sink: true, message: recipientGate.reason };
  }

  const effectiveTo = recipientGate.target;
  const effectiveSubject = recipientGate.redirected
    ? `[STAGING -> ${maskEmail(to)}] ${rawSubject}`
    : rawSubject;

  try {
    const { data, error } = await resend.emails.send({
      from: DEFAULT_FROM,
      to: effectiveTo,
      replyTo: SUPPORT_REPLY_TO,
      subject: effectiveSubject,
      html,
    });

    if (error) {
      console.error("Resend confirmation email error:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (err: any) {
    console.error("Failed to send booking confirmation email:", err);
    return { success: false, error: err?.message || "Failed to send email" };
  }
}

/**
 * 3. Host New Reservation Alert Email
 */
export async function sendHostNewBookingEmail(params: HostBookingAlertParams) {
  if (!resend) {
    console.warn("⚠️ RESEND_API_KEY is not configured. Simulating host booking alert for:", params.bookingId);
    return { success: true, simulated: true };
  }

  const {
    to,
    hostName,
    propertyTitle,
    bookingId,
    guestName,
    guestPhone,
    checkIn,
    checkOut,
    nights,
    guests,
    hostPayout,
  } = params;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>New Booking Received • ${bookingId}</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f7f4ee; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1f3b34;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f7f4ee; padding: 40px 16px;">
          <tr>
            <td align="center">
              <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 560px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e5dfd3; overflow: hidden; box-shadow: 0 10px 40px rgba(12, 43, 36, 0.09);">
                
                <!-- Brand Header -->
                <tr>
                  <td style="padding: 32px 32px 24px; background: linear-gradient(135deg, #0c2b24 0%, #15473c 100%); text-align: center;">
                    <div style="font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: 2px;">
                      PAYANA
                    </div>
                    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: #ffd58a; margin-top: 6px; font-weight: 700;">
                      🎉 NEW RESERVATION ALERT • HOST PORTAL
                    </div>
                  </td>
                </tr>

                <!-- Content -->
                <tr>
                  <td style="padding: 32px;">
                    <h2 style="font-size: 20px; font-weight: 800; color: #0c2b24; margin: 0 0 8px 0;">
                      Namaste ${hostName},
                    </h2>
                    <p style="font-size: 14px; line-height: 22px; color: #526762; margin: 0 0 20px 0;">
                      You have received a confirmed direct reservation for <strong>${propertyTitle}</strong>. Payment has been verified and deposited into the Payana 24-Hour Escrow Vault.
                    </p>

                    <!-- Guest Details Card -->
                    <div style="background-color: #f8faf9; border: 1px solid #dbe8e4; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
                      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; color: #0c2b24; margin-bottom: 12px;">
                        Traveler Information
                      </div>
                      <div style="font-size: 15px; font-weight: 700; color: #0c2b24;">
                        👤 ${guestName}
                      </div>
                      <div style="font-size: 13px; color: #475a55; margin-top: 4px;">
                        ${guestPhone ? `📞 Phone: <a href="tel:${guestPhone}" style="color: #0c2b24; font-weight: 700; text-decoration: none;">${guestPhone}</a>` : "📞 Phone: not provided"}
                      </div>
                      <div style="font-size: 13px; color: #475a55; margin-top: 4px;">
                        👥 Guests: <strong>${guests} Person(s)</strong> &nbsp;•&nbsp; <strong>${nights} Night(s)</strong>
                      </div>
                      <div style="font-size: 13px; color: #475a55; margin-top: 4px;">
                        🗓️ Dates: <strong>${checkIn} → ${checkOut}</strong>
                      </div>
                    </div>

                    <!-- Net Payout Card -->
                    <div style="background: linear-gradient(135deg, #fffaf2 0%, #fef3e2 100%); border: 1px solid #e8cca6; border-radius: 12px; padding: 20px; margin-bottom: 24px; text-align: center;">
                      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; color: #8a571c;">
                        Your Estimated Net Payout
                      </div>
                      <div style="font-size: 32px; font-weight: 800; color: #0c2b24; margin: 6px 0;">
                        ₹${hostPayout.toLocaleString("en-IN")}
                      </div>
                      <div style="font-size: 12px; color: #71827d;">
                        Disbursed directly via NEFT/IMPS 24 hours post guest check-in
                      </div>
                    </div>

                    <!-- Call to action button -->
                    <div style="text-align: center; margin-top: 24px;">
                      <a href="https://payana.in/host/dashboard" style="display: inline-block; background-color: #0c2b24; color: #ffffff; font-size: 14px; font-weight: 700; text-decoration: none; padding: 14px 28px; border-radius: 10px;">
                        Open Host Command Center ↗
                      </a>
                    </div>
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="padding: 20px 32px; background-color: #faf8f5; border-top: 1px solid #eee8dc; text-align: center;">
                    <p style="font-size: 11px; color: #9aa8a4; margin: 0;">
                      Payana Host Hospitality Network • Low 4% Commission
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  const rawSubject = `New Reservation: ${guestName} at ${propertyTitle} (#${bookingId})`;
  const recipientGate = filterStagingEmailRecipient(to);
  if (!recipientGate.allowed) {
    console.warn(`[STAGING EMAIL SINK] Host alert suppressed for ${maskEmail(to)}: ${recipientGate.reason}`);
    return { success: true, simulated: true, sink: true, message: recipientGate.reason };
  }

  const effectiveTo = recipientGate.target;
  const effectiveSubject = recipientGate.redirected
    ? `[STAGING -> ${maskEmail(to)}] ${rawSubject}`
    : rawSubject;

  try {
    const { data, error } = await resend.emails.send({
      from: DEFAULT_FROM,
      to: effectiveTo,
      replyTo: SUPPORT_REPLY_TO,
      subject: effectiveSubject,
      html,
    });

    if (error) {
      console.error("Resend host alert email error:", error);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (err: any) {
    console.error("Failed to send host alert email:", err);
    return { success: false, error: err?.message || "Failed to send email" };
  }
}

export interface BookingCancellationEmailParams {
  to: string;
  recipientName: string;
  bookingRef: string;
  propertyTitle: string;
  cancelledBy: "GUEST" | "HOST" | "ADMIN";
  refundAmountINR: number;
  explanation?: string;
  isHostNotification?: boolean;
}

export async function sendBookingCancellationEmail(params: BookingCancellationEmailParams) {
  if (!resend) {
    console.warn("⚠️ RESEND_API_KEY is not configured. Simulating cancellation email for:", params.bookingRef);
    return { success: true, simulated: true };
  }

  const {
    to,
    recipientName,
    bookingRef,
    propertyTitle,
    cancelledBy,
    refundAmountINR,
    explanation,
    isHostNotification = false,
  } = params;

  const subject = isHostNotification
    ? `Booking Cancelled: ${propertyTitle} (#${bookingRef})`
    : `Booking Cancelled & Refund Confirmation (#${bookingRef})`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <title>${subject}</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f7f4ee; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1f3b34;">
        <table width="100%" cellpadding="0" cellspacing="0" style="padding: 40px 16px;">
          <tr>
            <td align="center">
              <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 580px; background-color: #ffffff; border-radius: 16px; border: 1px solid #e5dfd3; overflow: hidden;">
                <tr>
                  <td style="padding: 28px; background: #15473c; text-align: center; color: #ffffff;">
                    <h2 style="margin: 0; font-size: 22px; letter-spacing: 1px;">PAYANA</h2>
                    <p style="margin: 6px 0 0; font-size: 13px; color: #ffd58a;">RESERVATION CANCELLED • #${bookingRef}</p>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 28px;">
                    <p style="font-size: 15px; margin: 0 0 16px;">Namaste ${recipientName},</p>
                    <p style="font-size: 14px; line-height: 1.6; margin: 0 0 16px;">
                      ${isHostNotification
                        ? `The reservation for <strong>${propertyTitle}</strong> (#${bookingRef}) has been cancelled by ${cancelledBy.toLowerCase()}. Dates have been released back to your calendar.`
                        : `Your reservation at <strong>${propertyTitle}</strong> (#${bookingRef}) has been cancelled.`}
                    </p>
                    ${!isHostNotification && refundAmountINR > 0 ? `
                      <div style="background-color: #f3f8f6; border: 1px solid #c2e2d8; border-radius: 10px; padding: 18px; margin-bottom: 20px;">
                        <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #15473c; font-weight: 700;">Refund Summary</span>
                        <div style="font-size: 24px; font-weight: 800; color: #0c2b24; margin-top: 6px;">₹${refundAmountINR.toLocaleString("en-IN")}</div>
                        <p style="font-size: 12px; color: #5a736a; margin: 6px 0 0;">
                          ${explanation || "Refund has been processed to your original payment method. Depending on your bank, it may take 5–7 business days to reflect."}
                        </p>
                      </div>
                    ` : ""}
                    <p style="font-size: 13px; color: #71827d; margin: 24px 0 0;">
                      If you have any questions, reply to this email or reach us at support@payana.in.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  const recipientGate = filterStagingEmailRecipient(to);
  if (!recipientGate.allowed) {
    return { success: true, simulated: true, sink: true, message: recipientGate.reason };
  }

  try {
    const { data, error } = await resend.emails.send({
      from: DEFAULT_FROM,
      to: recipientGate.target,
      replyTo: SUPPORT_REPLY_TO,
      subject,
      html,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to send email" };
  }
}

export interface ListingApprovedEmailParams {
  to: string;
  hostName: string;
  propertyTitle: string;
  propertyId: string;
  city?: string;
  nightlyPrice?: number;
}

/**
 * 5. Host Property Approved & Live Notification Email
 */
export async function sendListingApprovedEmail({
  to,
  hostName,
  propertyTitle,
  propertyId,
  city = "India",
  nightlyPrice = 0,
}: ListingApprovedEmailParams) {
  if (!resend) {
    console.warn("⚠️ RESEND_API_KEY is not configured. Simulating listing approval email for:", maskEmail(to));
    return { success: true, simulated: true, propertyId };
  }

  const subject = `🎉 Congratulations! Your property "${propertyTitle}" is now live on Payana`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Payana Property Listing Live</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f4efe6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1f3b34;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f4efe6; padding: 40px 16px;">
          <tr>
            <td align="center">
              <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 540px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e0d7c7; overflow: hidden; box-shadow: 0 12px 40px rgba(12, 43, 36, 0.08);">
                
                <!-- Gold Accent Top Border -->
                <tr>
                  <td style="height: 4px; background: linear-gradient(90deg, #d4a359 0%, #15473c 100%);"></td>
                </tr>

                <!-- Header -->
                <tr>
                  <td style="padding: 34px 32px 28px; background: linear-gradient(135deg, #09261f 0%, #123e33 100%); text-align: center;">
                    <div style="font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: 3px; text-transform: uppercase;">
                      PAYANA
                    </div>
                    <div style="display: inline-block; background-color: rgba(212, 163, 89, 0.15); border: 1px solid #d4a359; border-radius: 100px; padding: 4px 14px; margin-top: 10px; font-size: 11px; font-weight: 700; color: #e6be7e; letter-spacing: 1.5px; text-transform: uppercase;">
                      Host Partner Portal • Listing Approved &amp; Live
                    </div>
                  </td>
                </tr>

                <!-- Body -->
                <tr>
                  <td style="padding: 36px 36px 28px; text-align: left;">
                    <h2 style="font-size: 22px; font-weight: 700; color: #0c2b24; margin: 0 0 12px 0;">
                      Namaste ${hostName || "Host Partner"},
                    </h2>
                    <p style="font-size: 14px; line-height: 23px; color: #4a5e59; margin: 0 0 20px 0;">
                      Great news! Your property listing has successfully passed quality verification and is now <strong>officially published</strong> on Payana. Travelers across India can now discover, reserve, and experience your stay.
                    </p>

                    <!-- Property Summary Box -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #faf8f3; border: 1.5px solid #e7ded0; border-radius: 14px; margin: 20px 0; font-size: 13px;">
                      <tr>
                        <td style="padding: 14px 16px; border-bottom: 1px solid #ebe4d8; color: #6b807a; width: 38%;">Stay Title</td>
                        <td style="padding: 14px 16px; border-bottom: 1px solid #ebe4d8; color: #0c2b24; font-weight: 700;">${propertyTitle}</td>
                      </tr>
                      <tr>
                        <td style="padding: 12px 16px; border-bottom: 1px solid #ebe4d8; color: #6b807a;">Location</td>
                        <td style="padding: 12px 16px; border-bottom: 1px solid #ebe4d8; color: #0c2b24; font-weight: 600;">${city}</td>
                      </tr>
                      ${nightlyPrice > 0 ? `
                      <tr>
                        <td style="padding: 12px 16px; border-bottom: 1px solid #ebe4d8; color: #6b807a;">Base Rate</td>
                        <td style="padding: 12px 16px; border-bottom: 1px solid #ebe4d8; color: #0c2b24; font-weight: 600;">₹${nightlyPrice.toLocaleString("en-IN")} / night</td>
                      </tr>` : ""}
                      <tr>
                        <td style="padding: 12px 16px; border-bottom: 1px solid #ebe4d8; color: #6b807a;">Host Commission</td>
                        <td style="padding: 12px 16px; border-bottom: 1px solid #ebe4d8; color: #15803d; font-weight: 700;">Flat 4% (You keep 96%)</td>
                      </tr>
                      <tr>
                        <td style="padding: 12px 16px; color: #6b807a;">Settlement Speed</td>
                        <td style="padding: 12px 16px; color: #0c2b24; font-weight: 600;">Direct to bank within 24h of check-in</td>
                      </tr>
                    </table>

                    <!-- CTA Button -->
                    <div style="text-align: center; margin: 28px 0 20px;">
                      <a href="https://payana.in/host/dashboard" style="display: inline-block; background-color: #0c2b24; color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 12px; font-weight: 700; font-size: 14px; letter-spacing: 0.5px; box-shadow: 0 4px 14px rgba(12, 43, 36, 0.25);">
                        Open Host Dashboard &amp; Calendar →
                      </a>
                    </div>

                    <!-- Next Steps -->
                    <div style="background-color: #f1f8f5; border: 1px solid #c2e2d5; border-radius: 12px; padding: 14px 16px; margin: 20px 0;">
                      <strong style="color: #0c2b24; font-size: 13px;">What to do next:</strong>
                      <ul style="margin: 8px 0 0; padding-left: 18px; font-size: 12px; line-height: 20px; color: #164e3f;">
                        <li><strong>Check your calendar:</strong> Block any dates that are reserved offline or on other channels.</li>
                        <li><strong>Watch your email:</strong> We email you as soon as a guest books, and new bookings show in your dashboard.</li>
                        <li><strong>Set custom seasonal rates:</strong> Adjust weekend or festival rates directly from your calendar.</li>
                      </ul>
                    </div>

                    <p style="font-size: 12px; line-height: 19px; color: #71827d; margin: 20px 0 0;">
                      Need listing tweaks or support? Email <a href="mailto:support@payana.in" style="color: #0c2b24; font-weight: 700; text-decoration: underline;">support@payana.in</a>.
                    </p>
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="padding: 22px 36px; background-color: #faf8f5; border-top: 1px solid #eee8dc; text-align: center;">
                    <p style="font-size: 11px; color: #8c9b97; margin: 0; line-height: 18px;">
                      Payana Hospitality • Host Partner Operations<br>
                      Operated by ZORVAK Studios LLP • 2-7-169/19, Prashanthi Nagar, Gangawati, Koppal, Karnataka – 583227, India
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;

  const recipientGate = filterStagingEmailRecipient(to);
  if (!recipientGate.allowed) {
    return { success: true, simulated: true, sink: true, message: recipientGate.reason };
  }

  try {
    const { data, error } = await resend.emails.send({
      from: DEFAULT_FROM,
      to: recipientGate.target,
      replyTo: SUPPORT_REPLY_TO,
      subject,
      html,
    });
    if (error) {
      console.error("Resend error in sendListingApprovedEmail:", error);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err: any) {
    console.error("Failed to send listing approved email:", err);
    return { success: false, error: err?.message || "Failed to send email" };
  }
}
