import { button, escapeHtml, layout, send } from "@/lib/kyc/emails";
import { recipientEmail, type ChatSide } from "@/lib/chat/service";

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://payana.in").replace(/\/$/, "");

/**
 * "You have a new message" email. Never contains the message text (it may hold personal
 * details) and never the sender's contact details. Best-effort: failures are swallowed.
 */
export async function sendNewMessageEmail(input: { to: ChatSide; bookingRef: string; stayTitle: string }): Promise<boolean> {
  try {
    const email = await recipientEmail(input.bookingRef, input.to);
    if (!email) return false;
    const who = input.to === "host" ? "your guest" : "your host";
    const html = layout(
      "You have a new message",
      `<p style="font-size:14px;line-height:22px;">You have a new message from ${who} about booking
         <strong>${escapeHtml(input.bookingRef)}</strong> at ${escapeHtml(input.stayTitle)}.</p>
       <p style="margin:20px 0;">${button(`${APP_URL}/messages/${encodeURIComponent(input.bookingRef)}`, "Read and reply")}</p>
       <p style="font-size:12px;color:#71827d;">For your safety, keep conversations and payments on Payana.</p>`
    );
    return await send(email, `New message about booking ${input.bookingRef}`, html, "chat-new-message");
  } catch {
    return false;
  }
}
