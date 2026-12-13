import { NAMED_ROLES } from "@/lib/permissions";
/**
 * Data Masking & PII Protection Utilities
 * Enforces role-based data anonymization on API responses.
 */

export function maskEmail(email?: string | null): string {
  if (!email || typeof email !== "string" || !email.includes("@")) {
    return "***@***.***";
  }
  const [local, domain] = email.split("@");
  if (local.length <= 2) {
    return `${local[0] || "*"}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

export function maskPhone(phone?: string | null): string {
  if (!phone || typeof phone !== "string") {
    return "+91 ******0000";
  }
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) {
    return "******";
  }
  return `+91 ******${digits.slice(-4)}`;
}

export function maskBankAccount(account?: string | null): string {
  if (!account || typeof account !== "string") {
    return "XXXX-XXXX-0000";
  }
  const clean = account.replace(/\s+/g, "");
  if (clean.length <= 4) {
    return "XXXX-XXXX-****";
  }
  return `XXXX-XXXX-${clean.slice(-4)}`;
}

export function maskPan(pan?: string | null): string {
  if (!pan || typeof pan !== "string") {
    return "XX*****XX";
  }
  const clean = pan.trim().toUpperCase();
  if (clean.length <= 4) {
    return "XXXXX****";
  }
  return `${clean.slice(0, 2)}XXXXX${clean.slice(-2)}`;
}

/**
 * Recursively masks sensitive fields in objects and arrays according to caller's role.
 * - SUPER_ADMIN / ADMIN: Unmasked
 * - SUPPORT: Masks bank accounts, PAN, and payment secrets; retains email & phone for support
 * - READ_ONLY: Masks ALL PII (phone, email, bank account, PAN)
 * - OPS_INSPECTOR: Masks financial and bank details
 */
export function maskDataForRole(data: any, role?: string, parentStatus?: string): any {
  if (!data) return data;
  const normalizedRole = (role || "").toLowerCase();

  // Super admins see full operational detail
  if (normalizedRole === "super_admin") {
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => maskDataForRole(item, role, parentStatus));
  }

  if (typeof data !== "object") {
    return data;
  }

  // Dates (and binary values) are not records: copying them with {...data} turned every
  // check-in/check-out/created_at into {} — which crashed the host dashboard ("Objects are not
  // valid as a React child") and showed broken dates to every role except super_admin.
  if (data instanceof Date || Buffer.isBuffer(data)) {
    return data;
  }

  const copy = { ...data };
  const effectiveStatus = typeof copy.status === "string" ? copy.status : parentStatus || "";

  // 1. SUPPORT role: Needs email and phone for guest messaging, but MUST NOT see bank accounts or PAN
  if (normalizedRole === "support") {
    if ("bank_account" in copy) copy.bank_account = maskBankAccount(copy.bank_account);
    if ("bank_account_number" in copy) copy.bank_account_number = maskBankAccount(copy.bank_account_number);
    if ("account_number" in copy) copy.account_number = maskBankAccount(copy.account_number);
    if ("pan" in copy) copy.pan = maskPan(copy.pan);
    if ("pan_number" in copy) copy.pan_number = maskPan(copy.pan_number);
    if ("ifsc" in copy) copy.ifsc = "XXXX***";
    if ("ifsc_code" in copy) copy.ifsc_code = "XXXX***";
  }

  // 2. READ_ONLY role — and any UNKNOWN role (fail closed, e.g. the removed legacy "admin"):
  //    strictly forbidden from viewing ANY raw PII (only names, booking refs, and status)
  else if (normalizedRole === "read_only" || !(NAMED_ROLES as readonly string[]).includes(normalizedRole)) {
    if ("email" in copy) copy.email = maskEmail(copy.email);
    if ("guest_email" in copy) copy.guest_email = maskEmail(copy.guest_email);
    if ("host_email" in copy) copy.host_email = maskEmail(copy.host_email);
    if ("phone" in copy) copy.phone = maskPhone(copy.phone);
    if ("guest_phone" in copy) copy.guest_phone = maskPhone(copy.guest_phone);
    if ("host_phone" in copy) copy.host_phone = maskPhone(copy.host_phone);
    if ("bank_account" in copy) copy.bank_account = maskBankAccount(copy.bank_account);
    if ("bank_account_number" in copy) copy.bank_account_number = maskBankAccount(copy.bank_account_number);
    if ("account_number" in copy) copy.account_number = maskBankAccount(copy.account_number);
    if ("pan" in copy) copy.pan = maskPan(copy.pan);
    if ("pan_number" in copy) copy.pan_number = maskPan(copy.pan_number);
    if ("ifsc" in copy) copy.ifsc = "XXXX***";
    if ("ifsc_code" in copy) copy.ifsc_code = "XXXX***";
  }

  // 3. OPS_INSPECTOR role: Inspects listings and reviews; masks bank accounts
  else if (normalizedRole === "ops_inspector") {
    if ("bank_account" in copy) copy.bank_account = maskBankAccount(copy.bank_account);
    if ("bank_account_number" in copy) copy.bank_account_number = maskBankAccount(copy.bank_account_number);
    if ("account_number" in copy) copy.account_number = maskBankAccount(copy.account_number);
    if ("pan" in copy) copy.pan = maskPan(copy.pan);
    if ("pan_number" in copy) copy.pan_number = maskPan(copy.pan_number);
  }

  // 4. HOST role: Must NEVER see raw guest government ID numbers;
  //    mask guest phone and email unless the booking is active/confirmed.
  else if (normalizedRole === "host") {
    delete copy.id_number;
    delete copy.idNumber;
    delete copy.guest_id_number;
    delete copy.guestIdNumber;

    // "Checked-in" is the real booking status value (lower-cased: "checked-in").
    const activeStatuses = new Set(["confirmed", "checked-in", "checkedin", "checked_in", "completed", "in_escrow"]);
    if (!activeStatuses.has(effectiveStatus.toLowerCase())) {
      if ("email" in copy) copy.email = maskEmail(copy.email);
      if ("guest_email" in copy) copy.guest_email = maskEmail(copy.guest_email);
      if ("guestEmail" in copy) copy.guestEmail = maskEmail(copy.guestEmail);
      if ("phone" in copy) copy.phone = maskPhone(copy.phone);
      if ("guest_phone" in copy) copy.guest_phone = maskPhone(copy.guest_phone);
      if ("guestPhone" in copy) copy.guestPhone = maskPhone(copy.guestPhone);
    }
  }

  // Also recursively sanitize nested booking/user records if present
  for (const key of Object.keys(copy)) {
    if (copy[key] && typeof copy[key] === "object") {
      copy[key] = maskDataForRole(copy[key], role, effectiveStatus);
    }
  }

  return copy;
}

