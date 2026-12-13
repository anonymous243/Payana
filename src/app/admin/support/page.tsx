"use client";

import React, { useCallback, useEffect, useState } from "react";

/**
 * Support inbox: tickets from guests and hosts. Viewing needs messages:read; replying, notes,
 * status and assignment need messages:write (the server enforces this). Internal notes are never
 * shown to the user. Every action is audited.
 */

type Status = "OPEN" | "WAITING_ON_USER" | "RESOLVED";
type Row = {
  id: string;
  ticketRef: string;
  category: string;
  subject: string;
  status: Status;
  userRole: "guest" | "host";
  userName: string;
  bookingRef: string | null;
  assignedTo: string | null;
  assignedToName: string | null;
  updatedAt: string;
  waitingSince: string | null;
};
type Message = { id: string; from: "user" | "staff"; internal: boolean; body: string; sentAt: string; authorName?: string };
type Detail = { ticket: Row & { userEmail: string | null; createdAt: string }; messages: Message[] };

const FILTERS = [
  { id: "open", label: "Needs reply" },
  { id: "mine", label: "Assigned to me" },
  { id: "waiting", label: "Waiting on user" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
] as const;

const STATUS_LABEL: Record<Status, string> = { OPEN: "Needs reply", WAITING_ON_USER: "Waiting on user", RESOLVED: "Resolved" };
const CATEGORY_LABEL: Record<string, string> = {
  BOOKING: "Booking",
  PAYMENT_REFUND: "Payment / refund",
  CANCELLATION: "Cancellation",
  HOST_LISTING: "Listing",
  PAYOUT: "Payout",
  ACCOUNT: "Account",
  SAFETY: "Safety",
  OTHER: "Other",
};

function when(iso: string | null) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export default function AdminSupportPage() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("open");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [me, setMe] = useState("");
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const loadList = useCallback(async () => {
    setError("");
    try {
      const res = await fetch(`/api/admin/support?filter=${filter}`, { credentials: "include", cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load tickets.");
      setRows(data.tickets || []);
      setMe(data.me || "");
    } catch (e: any) {
      setError(e.message || "Could not load tickets.");
    }
  }, [filter]);

  useEffect(() => {
    setRows(null);
    loadList();
  }, [loadList]);

  const open = async (id: string) => {
    setNotice(null);
    const res = await fetch(`/api/admin/support/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setNotice({ tone: "err", text: data.error || "Could not open the ticket." });
    setDetail(data as Detail);
    setDraft("");
  };

  const act = async (payload: Record<string, unknown>, okText: string) => {
    if (!detail) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/support/${encodeURIComponent(detail.ticket.id)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not update the ticket.");
      setNotice({ tone: "ok", text: okText });
      if (payload.action === "reply" || payload.action === "note") setDraft("");
      await Promise.all([open(detail.ticket.id), loadList()]);
    } catch (e: any) {
      setNotice({ tone: "err", text: e.message || "Could not update the ticket." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="bg-white p-6 rounded-2xl border border-line">
        <h1 className="text-2xl font-serif font-bold text-brand">Support inbox</h1>
        <p className="text-xs text-brand/60 mt-1">
          Requests from guests and hosts. Replies are emailed to the user (without the text; they read it on Payana). Internal notes are
          never shown to the user.
        </p>
        <div className="flex flex-wrap gap-2 mt-4">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                filter === f.id ? "bg-brand text-white border-brand" : "bg-white text-brand border-line hover:bg-sand"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 items-start">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-line overflow-hidden">
          {rows === null && !error && <p className="p-4 text-sm text-subtle">Loading…</p>}
          {rows && rows.length === 0 && <p className="p-6 text-sm text-subtle text-center">No tickets here.</p>}
          {rows && rows.length > 0 && (
            <ul className="divide-y divide-line max-h-[70vh] overflow-y-auto">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => open(r.id)}
                    className={`w-full text-left px-4 py-3 hover:bg-sand ${detail?.ticket.id === r.id ? "bg-sand" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-brand truncate">{r.subject}</span>
                      <span className="text-2xs text-subtle shrink-0">{when(r.waitingSince || r.updatedAt)}</span>
                    </div>
                    <div className="text-xs text-subtle truncate">
                      <span className="font-mono">{r.ticketRef}</span> · {r.userName} ({r.userRole}) · {CATEGORY_LABEL[r.category] || r.category}
                    </div>
                    <div className="text-2xs mt-0.5">
                      <span className="font-bold">{STATUS_LABEL[r.status]}</span>
                      {r.assignedToName ? ` · ${r.assignedToName}` : " · unassigned"}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="lg:col-span-3">
          {!detail ? (
            <div className="bg-white rounded-2xl border border-line p-8 text-center text-sm text-subtle">Choose a ticket.</div>
          ) : (
            <div className="bg-white rounded-2xl border border-line p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-brand">{detail.ticket.subject}</h2>
                  <p className="text-xs text-subtle">
                    <span className="font-mono">{detail.ticket.ticketRef}</span> · {detail.ticket.userName} ({detail.ticket.userRole})
                    {detail.ticket.userEmail ? ` · ${detail.ticket.userEmail}` : ""}
                    {detail.ticket.bookingRef ? ` · booking ${detail.ticket.bookingRef}` : ""} · opened {when(detail.ticket.createdAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {detail.ticket.assignedTo === me ? (
                    <button type="button" disabled={busy} onClick={() => act({ action: "assign", toMe: false }, "Released.")} className="px-3 py-1.5 rounded-lg border border-line text-xs font-bold hover:bg-sand">
                      Release
                    </button>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => act({ action: "assign", toMe: true }, "Assigned to you.")} className="px-3 py-1.5 rounded-lg border border-line text-xs font-bold hover:bg-sand">
                      Assign to me
                    </button>
                  )}
                  {detail.ticket.status !== "RESOLVED" ? (
                    <button type="button" disabled={busy} onClick={() => act({ action: "status", status: "RESOLVED" }, "Marked resolved.")} className="px-3 py-1.5 rounded-lg border border-line text-xs font-bold hover:bg-sand">
                      Mark resolved
                    </button>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => act({ action: "status", status: "OPEN" }, "Reopened.")} className="px-3 py-1.5 rounded-lg border border-line text-xs font-bold hover:bg-sand">
                      Reopen
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2 max-h-[50vh] overflow-y-auto">
                {detail.messages.map((m) => (
                  <div key={m.id} className={`flex ${m.from === "staff" ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words ${
                        m.internal ? "bg-accent-wash border border-dashed border-accent" : m.from === "staff" ? "bg-brand text-white" : "bg-sand"
                      }`}
                    >
                      <div className={`text-2xs font-bold mb-0.5 ${m.from === "staff" && !m.internal ? "text-white/70" : "text-subtle"}`}>
                        {m.internal ? `Internal note · ${m.authorName}` : m.from === "staff" ? m.authorName : detail.ticket.userName} · {when(m.sentAt)}
                      </div>
                      {m.body}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <textarea
                  value={draft}
                  maxLength={5000}
                  rows={4}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Write a reply or an internal note"
                  className="w-full rounded-xl border border-line p-3 text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy || !draft.trim()} onClick={() => act({ action: "reply", body: draft }, "Reply sent.")} className="px-4 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover">
                    Send reply
                  </button>
                  <button type="button" disabled={busy || !draft.trim()} onClick={() => act({ action: "reply", body: draft, resolve: true }, "Reply sent and resolved.")} className="px-4 py-2 rounded-xl border border-brand text-brand text-xs font-bold hover:bg-sand">
                    Reply &amp; resolve
                  </button>
                  <button type="button" disabled={busy || !draft.trim()} onClick={() => act({ action: "note", body: draft }, "Note added.")} className="px-4 py-2 rounded-xl border border-line text-xs font-bold hover:bg-sand ml-auto">
                    Add internal note
                  </button>
                </div>
                {notice && <p className={`text-xs ${notice.tone === "ok" ? "text-success" : "text-danger"}`}>{notice.text}</p>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
