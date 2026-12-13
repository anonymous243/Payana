import { button, escapeHtml, layout, send } from "@/lib/kyc/emails";
import { SUPPORT_REPLY_TO } from "@/lib/resend";
import { ticketUserEmail } from "@/lib/support/service";

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://payana.in").replace(/\/$/, "");

/**
 * Support emails. They never contain the ticket text (it may hold personal details): the reader
 * opens the ticket on Payana. Best-effort: failures are swallowed.
 */

/** Alert to the support mailbox that a new ticket or a user reply is waiting. */
export async function notifySupportTeam(input: { ticketRef: string; subject: string; isReply: boolean }): Promise<boolean> {
  try {
    const title = input.isReply ? "A user replied to a support ticket" : "New support ticket";
    const html = layout(
      title,
      `<p style="font-size:14px;line-height:22px;">Ticket <strong>${escapeHtml(input.ticketRef)}</strong>: ${escapeHtml(input.subject)}</p>
       <p style="margin:20px 0;">${button(`${APP_URL}/admin/support`, "Open the support inbox")}</p>`
    );
    return await send(SUPPORT_REPLY_TO, `${title}: ${input.ticketRef}`, html, "support-team-alert");
  } catch {
    return false;
  }
}

/** Tells the user that Payana support replied. */
export async function sendSupportReplyEmail(input: { ticketRef: string; resolved: boolean }): Promise<boolean> {
  try {
    const email = await ticketUserEmail(input.ticketRef);
    if (!email) return false;
    const html = layout(
      input.resolved ? "Your support request was answered and closed" : "Payana support replied",
      `<p style="font-size:14px;line-height:22px;">There is a new reply on your support request
         <strong>${escapeHtml(input.ticketRef)}</strong>.${input.resolved ? " We marked it as resolved; reply if you still need help and it reopens." : ""}</p>
       <p style="margin:20px 0;">${button(`${APP_URL}/support/${encodeURIComponent(input.ticketRef)}`, "Read the reply")}</p>`
    );
    return await send(email, `Payana support replied: ${input.ticketRef}`, html, "support-reply");
  } catch {
    return false;
  }
}
