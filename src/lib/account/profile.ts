import { sql } from "@/lib/db";

let avatarColumnPromise: Promise<boolean> | null = null;

/**
 * Checks whether `users.avatar_url` exists (trying an idempotent ALTER TABLE first
 * when the DB role permits DDL, otherwise falling back cleanly without crashing).
 */
export async function hasUsersAvatarColumn(): Promise<boolean> {
  if (!sql) return false;
  if (!avatarColumnPromise) {
    avatarColumnPromise = (async () => {
      try {
        await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;`;
        return true;
      } catch {
        try {
          const rows = await sql`
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'avatar_url'
            LIMIT 1;
          `;
          return rows.length > 0;
        } catch {
          return false;
        }
      }
    })();
  }
  return avatarColumnPromise;
}

export interface ValidatedProfileInput {
  fullName: string;
  phone: string | null;
}

/**
 * Normalizes and validates user-editable profile fields (full_name + phone).
 * Phone is optional (empty string clears it); when set, accepts 10-digit Indian
 * mobile numbers (auto-prefixed or stored cleanly) or E.164 numbers (+...).
 */
export function validateProfileUpdate(input: {
  full_name?: unknown;
  phone?: unknown;
}): { ok: true; data: ValidatedProfileInput } | { ok: false; error: string } {
  const rawName = typeof input.full_name === "string" ? input.full_name.trim() : "";
  if (rawName.length < 2 || rawName.length > 80) {
    return { ok: false, error: "Full name must be between 2 and 80 characters." };
  }
  if (/[\x00-\x1F\x7F<>]/.test(rawName)) {
    return { ok: false, error: "Full name contains invalid characters." };
  }

  const rawPhone = typeof input.phone === "string" ? input.phone.trim() : "";
  if (!rawPhone) {
    return { ok: true, data: { fullName: rawName, phone: null } };
  }

  const stripped = rawPhone.replace(/[\s\-()]/g, "");
  const isIndian10 = /^[6-9]\d{9}$/.test(stripped);
  const isIndianWithPrefix = /^\+91[6-9]\d{9}$/.test(stripped);
  const isE164 = /^\+[1-9]\d{7,14}$/.test(stripped);

  if (!isIndian10 && !isIndianWithPrefix && !isE164) {
    return {
      ok: false,
      error: "Enter a valid 10-digit mobile number or international number with country code (e.g. +919876543210).",
    };
  }

  const normalizedPhone = isIndian10 ? `+91${stripped}` : stripped;
  return { ok: true, data: { fullName: rawName, phone: normalizedPhone } };
}
