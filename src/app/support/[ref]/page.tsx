"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PayanaLogo } from "@/components/icons";

type Message = { id: string; from: "user" | "staff"; body: string; sentAt: string; authorName?: string };
type Data = {
  ticket: {
    ticketRef: string;
    category: string;
    subject: string;
    status: "OPEN" | "WAITING_ON_USER" | "RESOLVED";
    bookingRef: string | null;
    createdAt: string;
  };
  messages: Message[];
};

const STATUS_LABEL = { OPEN: "Waiting for Payana", WAITING_ON_USER: "Payana replied", RESOLVED: "Resolved" } as const;

function when(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export default function SupportTicketPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = use(params);
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "signed_out" | "error">("loading");
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [justCreated, setJustCreated] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/support/tickets/${encodeURIComponent(ref)}`, { credentials: "include", cache: "no-store" }).catch(() => null);
    if (!res) return setState((s) => (s === "loading" ? "error" : s));
    if (res.status === 401) return setState("signed_out");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || "Could not load this request.");
      return setState("error");
    }
    setData(body as Data);
    setState("ready");
  }, [ref]);

  useEffect(() => {
    setJustCreated(new URLSearchParams(window.location.search).get("new") === "1");
    load();
  }, [load]);

  async function reply() {
    if (!draft.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/support/tickets/${encodeURIComponent(ref)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: draft }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not send.");
      setDraft("");
      await load();
    } catch (err: any) {
      setError(err.message || "Could not send.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas text-brand flex flex-col">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <Link href="/" className="hover:opacity-90">
          <PayanaLogo className="h-8 sm:h-9" />
        </Link>
        <Link href="/support" className="btn btn-secondary btn-sm">← All requests</Link>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-4">
        {state === "loading" && <p className="text-sm text-subtle">Loading…</p>}
        {state === "signed_out" && (
          <div className="card p-6 space-y-3">
            <p className="text-sm">Sign in to see this request.</p>
            <div className="flex gap-2">
              <Link href={`/login?next=${encodeURIComponent(`/support/${ref}`)}`} className="btn btn-primary btn-sm">Guest sign in</Link>
              <Link href="/host/login" className="btn btn-secondary btn-sm">Host sign in</Link>
            </div>
          </div>
        )}
        {state === "error" && !data && <p className="text-sm text-danger">{error || "Could not load this request."}</p>}

        {data && (
          <>
            {justCreated && (
              <div className="p-3 rounded-xl bg-success-wash text-success text-sm font-semibold">
                Sent. Your request number is {data.ticket.ticketRef}. We will email you when we reply.
              </div>
            )}
            <div className="card p-4 space-y-1">
              <div className="flex items-start justify-between gap-3">
                <h1 className="text-lg font-bold">{data.ticket.subject}</h1>
                <span className="text-2xs font-bold px-2 py-1 rounded-full bg-sand shrink-0">{STATUS_LABEL[data.ticket.status]}</span>
              </div>
              <p className="text-xs text-subtle">
                <span className="font-mono">{data.ticket.ticketRef}</span>
                {data.ticket.bookingRef ? <> · booking <span className="font-mono">{data.ticket.bookingRef}</span></> : null} · opened{" "}
                {when(data.ticket.createdAt)}
              </p>
            </div>

            <div className="space-y-3">
              {data.messages.map((m) => (
                <div key={m.id} className={`flex ${m.from === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap break-words ${
                      m.from === "user" ? "bg-brand text-white rounded-br-md" : "bg-white border border-line rounded-bl-md"
                    }`}
                  >
                    <div className={`text-2xs font-bold mb-1 ${m.from === "user" ? "text-white/70" : "text-accent-ink"}`}>
                      {m.from === "user" ? "You" : m.authorName || "Payana support"} · {when(m.sentAt)}
                    </div>
                    {m.body}
                  </div>
                </div>
              ))}
            </div>

            <div className="card p-3 space-y-2">
              <label htmlFor="support-reply" className="text-sm font-semibold">
                {data.ticket.status === "RESOLVED" ? "Still need help? Reply to reopen" : "Reply"}
              </label>
              <textarea
                id="support-reply"
                value={draft}
                maxLength={5000}
                rows={4}
                onChange={(e) => setDraft(e.target.value)}
                className="w-full rounded-xl border border-line p-3 text-sm"
              />
              {error && <p className="text-sm text-danger">{error}</p>}
              <button type="button" onClick={reply} disabled={busy || !draft.trim()} className="btn btn-primary btn-sm">
                {busy ? "Sending…" : "Send"}
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
