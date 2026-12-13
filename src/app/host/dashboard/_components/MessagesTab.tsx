"use client";

import Link from "next/link";
import { useDashboard } from "../_lib/context";

function when(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

/** The host's guest conversations. Opening one goes to /messages/<booking ref>. */
export function MessagesTab() {
  const { conversations, conversationsState } = useDashboard();

  return (
    <div className="space-y-4">
      <p className="text-sm text-subtle">
        Guests can message you once a booking is confirmed. Phone numbers and emails stay hidden until the check-in date.
        To start a conversation, open a booking and choose “Message guest”.
      </p>

      {conversationsState === "loading" && <p className="text-sm text-subtle">Loading messages…</p>}
      {conversationsState === "error" && (
        <p className="text-sm text-danger">Could not load messages. Refresh the page to try again.</p>
      )}
      {conversationsState === "ready" && conversations.length === 0 && (
        <div className="card p-8 text-center text-sm text-subtle">No messages yet.</div>
      )}

      {conversations.length > 0 && (
        <ul className="card divide-y divide-line overflow-hidden">
          {conversations.map((c) => (
            <li key={c.bookingRef}>
              <Link
                href={`/messages/${encodeURIComponent(c.bookingRef)}`}
                className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-sand transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-brand truncate">{c.otherName}</div>
                  <div className="text-xs text-subtle truncate">
                    {c.stayTitle} · <span className="font-mono">{c.bookingRef}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-2xs text-subtle">{when(c.lastMessageAt)}</span>
                  {c.unread > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-2xs font-black bg-accent-wash text-accent-ink">
                      {c.unread} new
                    </span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
