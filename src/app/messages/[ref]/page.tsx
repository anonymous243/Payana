"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PayanaLogo } from "@/components/icons";

type Message = { id: string; from: "guest" | "host"; mine: boolean; body: string; sentAt: string };
type Thread = {
  side: "guest" | "host";
  booking: { ref: string; status: string; stayTitle: string; checkIn: string; checkOut: string };
  otherName: string;
  canSend: boolean;
  closesOn: string;
  contactsHidden: boolean;
  reported: boolean;
  messages: Message[];
};

const MAX_LEN = 2000;
const POLL_MS = 15000;

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    });
  } catch {
    return "";
  }
}

function formatDate(ymd: string) {
  const d = new Date(`${String(ymd).slice(0, 10)}T00:00:00+05:30`);
  return Number.isNaN(d.getTime())
    ? ymd
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

export default function BookingMessagesPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = use(params);
  const [thread, setThread] = useState<Thread | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "signed_out" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportMsg, setReportMsg] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(ref)}`, { credentials: "include", cache: "no-store" });
      if (res.status === 401) {
        setState("signed_out");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(data?.error || "Could not load messages.");
        setState("error");
        return;
      }
      setThread(data as Thread);
      setState("ready");
    } catch {
      // Keep the last thread on screen if a background refresh fails.
      setState((s) => (s === "loading" ? "error" : s));
      setLoadError("Could not load messages. Check your connection.");
    }
  }, [ref]);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const n = thread?.messages.length || 0;
    if (n !== lastCount.current) {
      lastCount.current = n;
      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [thread]);

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setSendError("");
    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(ref)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSendError(data?.error || "Could not send. Please try again.");
        return;
      }
      setDraft("");
      await load();
    } catch {
      setSendError("Could not send. Check your connection.");
    } finally {
      setSending(false);
    }
  }

  async function report() {
    const reason = reportReason.trim();
    if (!reason) return;
    const res = await fetch(`/api/chat/${encodeURIComponent(ref)}/report`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setReportMsg(data?.error || "Could not send the report.");
      return;
    }
    setReportOpen(false);
    setReportReason("");
    setReportMsg("Reported. Payana support will review this conversation and contact you by email if needed.");
    load();
  }

  const backHref = thread?.side === "host" ? "/host/dashboard" : "/trips";
  const backLabel = thread?.side === "host" ? "Host dashboard" : "My trips";

  return (
    <div className="min-h-screen bg-canvas text-brand flex flex-col">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <Link href="/" className="hover:opacity-90">
          <PayanaLogo className="h-8 sm:h-9" />
        </Link>
        <Link href={backHref} className="btn btn-secondary btn-sm">
          ← {backLabel}
        </Link>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-4">
        {state === "loading" && <p className="text-sm text-subtle">Loading messages…</p>}

        {state === "signed_out" && (
          <div className="card p-6 space-y-3">
            <h1 className="text-lg font-bold">Sign in to see your messages</h1>
            <div className="flex gap-2">
              <Link href={`/login?next=${encodeURIComponent(`/messages/${ref}`)}`} className="btn btn-primary btn-sm">Guest sign in</Link>
              <Link href="/host/login" className="btn btn-secondary btn-sm">Host sign in</Link>
            </div>
          </div>
        )}

        {state === "error" && !thread && (
          <div className="card p-6 space-y-3">
            <h1 className="text-lg font-bold">Messages unavailable</h1>
            <p className="text-sm text-subtle">{loadError}</p>
            <Link href="/trips" className="btn btn-secondary btn-sm w-fit">Back</Link>
          </div>
        )}

        {thread && (
          <>
            <div className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-2xs font-bold uppercase tracking-wider text-accent-ink">
                  {thread.side === "guest" ? "Your host" : "Your guest"}
                </div>
                <h1 className="text-lg font-bold">{thread.otherName}</h1>
                <p className="text-xs text-subtle">
                  {thread.booking.stayTitle} · {formatDate(thread.booking.checkIn)} – {formatDate(thread.booking.checkOut)} ·{" "}
                  <span className="font-mono">{thread.booking.ref}</span>
                </p>
              </div>
              {thread.messages.length > 0 && !thread.reported && (
                <button
                  type="button"
                  onClick={() => setReportOpen((o) => !o)}
                  className="text-xs font-semibold text-danger hover:underline self-start sm:self-auto"
                >
                  Report this conversation
                </button>
              )}
              {thread.reported && (
                <span className="text-2xs font-bold px-2 py-1 rounded-full bg-danger-wash text-danger self-start sm:self-auto">
                  Reported to Payana
                </span>
              )}
            </div>

            {reportOpen && (
              <div className="card p-4 space-y-2">
                <label htmlFor="report-reason" className="text-sm font-bold">What is wrong?</label>
                <p className="text-xs text-subtle">
                  Payana support will read this conversation. Use this for abuse, threats, requests to pay outside Payana, or anything unsafe.
                </p>
                <textarea
                  id="report-reason"
                  value={reportReason}
                  maxLength={500}
                  onChange={(e) => setReportReason(e.target.value)}
                  rows={3}
                  className="w-full rounded-xl border border-line p-3 text-sm"
                />
                <div className="flex gap-2">
                  <button type="button" onClick={report} disabled={!reportReason.trim()} className="btn btn-primary btn-sm">
                    Send report
                  </button>
                  <button type="button" onClick={() => setReportOpen(false)} className="btn btn-secondary btn-sm">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {reportMsg && <p className="text-xs text-subtle">{reportMsg}</p>}

            {thread.contactsHidden && (
              <p className="text-xs text-[#586b66] bg-sand rounded-xl px-3 py-2">
                Phone numbers, emails and links show as “[contact hidden]” until the check-in date. Never pay outside Payana.
              </p>
            )}

            <div className="card p-4 flex-1 min-h-[320px] max-h-[60vh] overflow-y-auto space-y-3" aria-live="polite">
              {thread.messages.length === 0 && (
                <p className="text-sm text-subtle text-center py-10">
                  No messages yet. {thread.canSend ? `Say hello to ${thread.otherName}.` : ""}
                </p>
              )}
              {thread.messages.map((m) => (
                <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words ${
                      m.mine ? "bg-brand text-white rounded-br-md" : "bg-sand text-ink rounded-bl-md"
                    }`}
                  >
                    {m.body}
                    <div className={`text-2xs mt-1 ${m.mine ? "text-white/70" : "text-subtle"}`}>{formatTime(m.sentAt)}</div>
                  </div>
                </div>
              ))}
              <div ref={bottomRef} />
            </div>

            {thread.canSend ? (
              <div className="card p-3 space-y-2">
                <label htmlFor="chat-draft" className="sr-only">Message</label>
                <textarea
                  id="chat-draft"
                  value={draft}
                  maxLength={MAX_LEN}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
                  }}
                  rows={3}
                  placeholder={`Message ${thread.otherName}`}
                  className="w-full rounded-xl border border-line p-3 text-sm resize-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2xs text-subtle">
                    {draft.length}/{MAX_LEN}
                    {sendError && <span className="text-danger ml-2">{sendError}</span>}
                  </span>
                  <button type="button" onClick={send} disabled={!draft.trim() || sending} className="btn btn-primary btn-sm">
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-subtle text-center">
                This conversation is closed (it closed on {formatDate(thread.closesOn)} or the booking was cancelled). For help, email support@payana.in.
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
