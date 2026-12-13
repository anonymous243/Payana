import { isPhoneLoginEnabled } from "@/lib/settings/store";
import { isSmsTemplateConfigured } from "@/lib/sms";

/**
 * Phone (SMS) sign-in is available only when BOTH are true:
 *  1. a real, DLT-approved SMS sender is built and its credentials are set, and
 *  2. an admin has turned on `phone_login_enabled` (the settings route refuses that until 1 holds).
 *
 * Pages ask /api/auth/providers, so the "phone sign-in is unavailable" notice disappears and the
 * field starts accepting mobile numbers by itself once both are true. No page change needed.
 *
 * The sender is Fast2SMS on the DLT route (src/lib/sms.ts). It stays off until the DLT-approved
 * env vars (SMS_PROVIDER_API_KEY, SMS_SENDER_ID, SMS_DLT_TEMPLATE_ID) are set in Railway.
 */
export const SMS_SENDER_IMPLEMENTED = true;

export function isSmsProviderReady(): boolean {
  if (!SMS_SENDER_IMPLEMENTED) return false;
  return isSmsTemplateConfigured("OTP");
}

export async function isPhoneLoginAvailable(): Promise<boolean> {
  if (!isSmsProviderReady()) return false;
  try {
    return await isPhoneLoginEnabled();
  } catch {
    return false;
  }
}
