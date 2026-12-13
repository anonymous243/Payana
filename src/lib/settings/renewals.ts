/**
 * Service renewals tracker (Railway, domain, Cloudflare, Resend, ...), shown on System Health.
 * Dates are typed in by an admin from each provider's billing page; nothing here calls a
 * provider API (no Railway API access from the app). Stored in platform_settings.service_renewals.
 */

export interface ServiceRenewal {
  id: string;
  name: string; // e.g. "Railway"
  plan: string; // e.g. "Hobby", "Pro"
  renewsOn: string; // YYYY-MM-DD (next bill / plan or credit expiry)
  billing: "monthly" | "yearly" | "one_time";
  amountInr: number | null;
  autoRenew: boolean;
  note: string;
}

export const SUGGESTED_SERVICES = ["Railway", "payana.in domain", "Cloudflare", "Resend", "Razorpay", "Google Workspace"];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max) : "";

/** Validates one entry; returns an error message or the cleaned entry. */
export function sanitizeRenewal(input: any): { error: string } | { value: ServiceRenewal } {
  const name = clean(input?.name, 60);
  if (!name) return { error: "Service name is required." };
  const renewsOn = clean(input?.renewsOn, 10);
  if (!DATE.test(renewsOn) || Number.isNaN(Date.parse(renewsOn + "T00:00:00Z"))) {
    return { error: "Renewal date must be a real date (YYYY-MM-DD)." };
  }
  const billing = ["monthly", "yearly", "one_time"].includes(input?.billing) ? input.billing : "monthly";
  let amountInr: number | null = null;
  if (input?.amountInr !== undefined && input?.amountInr !== null && input?.amountInr !== "") {
    const n = Number(input.amountInr);
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return { error: "Amount must be a number of rupees." };
    amountInr = Math.round(n * 100) / 100;
  }
  const id = /^[a-z0-9-]{6,40}$/.test(String(input?.id || "")) ? String(input.id) : "";
  return {
    value: {
      id,
      name,
      plan: clean(input?.plan, 60),
      renewsOn,
      billing,
      amountInr,
      autoRenew: input?.autoRenew === true,
      note: clean(input?.note, 200),
    },
  };
}

/** Whole days from today (IST) to the renewal date; negative = already passed. */
export function daysUntil(renewsOn: string, now = new Date()): number {
  const todayIst = new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  return Math.round((Date.parse(renewsOn + "T00:00:00Z") - Date.parse(todayIst + "T00:00:00Z")) / 86400000);
}

export function renewalState(days: number): "expired" | "urgent" | "soon" | "ok" {
  if (days < 0) return "expired";
  if (days <= 7) return "urgent";
  if (days <= 30) return "soon";
  return "ok";
}

export function withStatus(list: ServiceRenewal[], now = new Date()) {
  return [...list]
    .map((r) => {
      const days = daysUntil(r.renewsOn, now);
      return { ...r, daysLeft: days, state: renewalState(days) };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
}
