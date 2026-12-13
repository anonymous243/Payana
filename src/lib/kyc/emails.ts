import { sql } from "@/lib/db";
import { resend, DEFAULT_FROM, SUPPORT_REPLY_TO, filterStagingEmailRecipient } from "@/lib/resend";
import { mapTeamRoleToAdminRole } from "@/lib/adminTeam";
import { hasPermission } from "@/lib/permissions";

/**
 * KYC emails. Best-effort: a failed email never fails the request that triggered it, and
 * nothing personal (emails, names, ID numbers) is written to logs. Admin alerts contain no
 * documents or ID numbers, only the host's name and a link to the review queue.
 */

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://payana.in").replace(/\/$/, "");

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Branded Payana email shell (also used by chat notifications). */
export function layout(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f4efe6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f3b34;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe6;padding:32px 16px;"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#fff;border-radius:16px;border:1px solid #e0d7c7;">
<tr><td style="padding:28px 32px;">
<div style="font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#C5832B;">Payana</div>
<h1 style="font-size:20px;color:#0c2b24;margin:8px 0 16px;">${escapeHtml(title)}</h1>
${bodyHtml}
<p style="font-size:12px;color:#71827d;margin:24px 0 0;">Questions? Email <a href="mailto:support@payana.in" style="color:#0c2b24;font-weight:700;">support@payana.in</a>.</p>
</td></tr>
<tr><td style="padding:16px 32px;background:#faf8f5;border-top:1px solid #eee8dc;font-size:11px;color:#8c9b97;text-align:center;">
Operated by ZORVAK Studios LLP • 2-7-169/19, Prashanthi Nagar, Gangawati, Koppal, Karnataka – 583227, India
</td></tr></table></td></tr></table></body></html>`;
}

export function button(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;background:#0c2b24;color:#fff;font-size:13px;font-weight:700;text-decoration:none;padding:10px 18px;border-radius:10px;">${escapeHtml(label)}</a>`;
}

/** Best-effort send: staging allowlist applied, reply-to support, only the error name is logged. */
export async function send(to: string, subject: string, html: string, tag: string): Promise<boolean> {
  if (!resend) return false;
  const gate = filterStagingEmailRecipient(to);
  if (!gate.allowed) return false;
  try {
    const { error } = await resend.emails.send({ from: DEFAULT_FROM, to: gate.target, replyTo: SUPPORT_REPLY_TO, subject, html });
    if (error) {
      console.error(`[kyc-email] ${tag} failed:`, error.name || "send error");
      return false;
    }
    return true;
  } catch (err: any) {
    console.error(`[kyc-email] ${tag} failed:`, err?.name || "send error");
    return false;
  }
}

/** Emails of ACTIVE admin team members whose role may review KYC (kyc:verify). */
export async function kycReviewerEmails(): Promise<string[]> {
  if (!sql) return [];
  try {
    const rows = await sql`SELECT email, admin_role FROM admin_team_members WHERE status = 'ACTIVE';`;
    return rows
      .filter((r: any) => {
        const role = mapTeamRoleToAdminRole(r.admin_role);
        return role !== null && hasPermission(role, "kyc:verify");
      })
      .map((r: any) => String(r.email).trim().toLowerCase())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Tells KYC reviewers that a host has documents waiting. Returns how many emails were sent. */
export async function notifyKycSubmitted(hostName: string): Promise<number> {
  const recipients = await kycReviewerEmails();
  const name = hostName?.trim() || "A host";
  const html = layout(
    "New host KYC to review",
    `<p style="font-size:14px;line-height:22px;">${escapeHtml(name)} has submitted identity and property documents for review.</p>
     <p style="margin:20px 0;">${button(`${APP_URL}/admin/kyc`, "Open KYC review")}</p>
     <p style="font-size:12px;color:#71827d;">Documents are not attached to this email. Open them in the admin portal (authenticator code required).</p>`
  );
  let sent = 0;
  for (const to of recipients) {
    if (await send(to, "New host KYC to review", html, "admin-alert")) sent++;
  }
  return sent;
}

/** Tells the host their KYC was approved or needs changes. */
export async function sendKycDecisionEmail(input: {
  to: string;
  hostName: string;
  decision: "APPROVE" | "REJECT";
  reason?: string | null;
  bankVerified: boolean;
}): Promise<boolean> {
  const name = input.hostName?.trim() || "there";
  if (input.decision === "APPROVE") {
    const html = layout(
      "Your KYC is approved",
      `<p style="font-size:14px;line-height:22px;">Namaste ${escapeHtml(name)}, your identity and property documents have been approved.</p>
       <p style="font-size:14px;line-height:22px;">${
         input.bankVerified
           ? "Your bank account is verified too, so you are ready to receive payouts."
           : "Next, our team verifies your bank account. Payouts start once that is done."
       }</p>
       <p style="margin:20px 0;">${button(`${APP_URL}/host/dashboard`, "Open host dashboard")}</p>`
    );
    return send(input.to, "Your Payana KYC is approved", html, "host-approved");
  }
  const html = layout(
    "Please update your KYC documents",
    `<p style="font-size:14px;line-height:22px;">Namaste ${escapeHtml(name)}, our team could not approve your documents yet.</p>
     <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:12px 16px;font-size:13px;color:#991b1b;">
       <strong>Reason:</strong> ${escapeHtml(input.reason || "Please contact support.")}
     </div>
     <p style="font-size:14px;line-height:22px;margin-top:16px;">Please upload corrected documents from the KYC tab of your host dashboard. They will be reviewed again.</p>
     <p style="margin:20px 0;">${button(`${APP_URL}/host/dashboard`, "Update documents")}</p>`
  );
  return send(input.to, "Action needed: update your Payana KYC documents", html, "host-rejected");
}
