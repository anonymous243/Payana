"use client";

import React, { useEffect, useState } from "react";

/**
 * Guest-host chats open for staff review: conversations a guest or host reported, and those on
 * disputed bookings. Other conversations are private and not listed. Opening one is audited.
 */

type Chat = {
  conversationId: string;
  bookingRef: string;
  stayTitle: string;
  bookingStatus: string;
  reportedAt: string | null;
  reportedByRole: string | null;
  reportReason: string | null;
  lastMessageAt: string | null;
  messageCount: number;
};

type Thread = {
  chat: Chat & { guestName: string; hostName: string };
  messages: Array<{ id: string; from: "guest" | "host"; body: string; sentAt: string }>;
};

function when(iso: string | null) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

export default function AdminChatsPage() {
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Thread | null>(null);
  const [openError, setOpenError] = useState("");
  const [loadingId, setLoadingId] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/chats", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not load conversations.");
        setChats(data.chats || []);
      })
      .catch((e) => setError(e.message || "Could not load conversations."));
  }, []);

  const view = async (id: string) => {
    setLoadingId(id);
    setOpenError("");
    try {
      const res = await fetch(`/api/admin/chats/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not open the conversation.");
      setOpen(data as Thread);
    } catch (e: any) {
      setOpenError(e.message || "Could not open the conversation.");
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="bg-white p-6 rounded-2xl border border-line">
        <h1 className="text-2xl font-serif font-bold text-brand">Guest–host chats</h1>
        <p className="text-xs text-brand/60 mt-1">
          Only conversations that a guest or host reported, or that belong to a disputed booking. Every conversation you open
          is recorded in the audit log.
        </p>
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}
      {chats === null && !error && <p className="text-sm text-subtle">Loading…</p>}
      {chats && chats.length === 0 && (
        <div className="bg-white p-8 rounded-2xl border border-line text-center text-sm text-subtle">
          No reported or disputed conversations.
        </div>
      )}

      {chats && chats.length > 0 && (
        <div className="bg-white rounded-2xl border border-line overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-sand text-left text-brand/70">
              <tr>
                <th className="px-4 py-3">Booking</th>
                <th className="px-4 py-3">Why it is here</th>
                <th className="px-4 py-3">Messages</th>
                <th className="px-4 py-3">Last message</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {chats.map((c) => (
                <tr key={c.conversationId} className="align-top">
                  <td className="px-4 py-3">
                    <div className="font-mono font-bold text-brand">{c.bookingRef}</div>
                    <div className="text-subtle">{c.stayTitle}</div>
                    <div className="text-subtle">{c.bookingStatus}</div>
                  </td>
                  <td className="px-4 py-3 max-w-xs">
                    {c.reportedAt ? (
                      <>
                        <span className="inline-block px-2 py-0.5 rounded-full bg-danger-wash text-danger font-bold text-2xs">
                          Reported by {c.reportedByRole || "user"} · {when(c.reportedAt)}
                        </span>
                        <p className="mt-1 text-ink whitespace-pre-wrap break-words">{c.reportReason}</p>
                      </>
                    ) : (
                      <span className="inline-block px-2 py-0.5 rounded-full bg-accent-wash text-accent-ink font-bold text-2xs">
                        Booking disputed
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">{c.messageCount}</td>
                  <td className="px-4 py-3">{when(c.lastMessageAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => view(c.conversationId)}
                      disabled={loadingId === c.conversationId}
                      className="px-3 py-1.5 rounded-lg bg-brand text-white font-bold hover:bg-brand-hover"
                    >
                      {loadingId === c.conversationId ? "Opening…" : "Read"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {openError && <p className="text-sm text-danger">{openError}</p>}

      {open && (
        <div className="bg-white p-6 rounded-2xl border border-line space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-brand">
                {open.chat.bookingRef} · {open.chat.stayTitle}
              </h2>
              <p className="text-xs text-subtle">
                Guest: {open.chat.guestName} · Host: {open.chat.hostName} · Shown as written (contacts not hidden)
              </p>
            </div>
            <button type="button" onClick={() => setOpen(null)} className="text-xs font-semibold text-subtle hover:text-brand">
              Close
            </button>
          </div>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto">
            {open.messages.map((m) => (
              <div key={m.id} className={`flex ${m.from === "host" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words ${
                    m.from === "host" ? "bg-brand text-white" : "bg-sand text-ink"
                  }`}
                >
                  <div className={`text-2xs font-bold mb-0.5 ${m.from === "host" ? "text-white/70" : "text-subtle"}`}>
                    {m.from === "host" ? `Host · ${open.chat.hostName}` : `Guest · ${open.chat.guestName}`} · {when(m.sentAt)}
                  </div>
                  {m.body}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
