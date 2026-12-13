"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PayanaLogo } from "@/components/icons";

type Ticket = {
  ticketRef: string;
  category: string;
  subject: string;
  status: "OPEN" | "WAITING_ON_USER" | "RESOLVED";
  bookingRef: string | null;
  updatedAt: string;
  unreadReplies: number;
};

const STATUS_LABEL: Record<Ticket["status"], string> = {
  OPEN: "Waiting for Payana",
  WAITING_ON_USER: "Payana replied",
  RESOLVED: "Resolved",
};

function when(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export default function SupportPage() {
  const [state, setState] = useState<"loading" | "ready" | "signed_out" | "error">("loading");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [categories, setCategories] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ category: "", subject: "", body: "", bookingRef: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const booking = new URLSearchParams(window.location.search).get("booking");
    if (booking) setForm((f) => ({ ...f, bookingRef: booking.slice(0, 60), category: "BOOKING" }));

    fetch("/api/support/tickets", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) return setState("signed_out");
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error();
        setTickets(data.tickets || []);
        setCategories(data.categories || {});
        setState("ready");
      })
      .catch(() => setState("error"));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/support/tickets", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not send your request.");
      window.location.href = `/support/${encodeURIComponent(data.ticketRef)}?new=1`;
    } catch (err: any) {
      setError(err.message || "Could not send your request.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas text-brand flex flex-col">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <Link href="/" className="hover:opacity-90">
          <PayanaLogo className="h-8 sm:h-9" />
        </Link>
        <Link href="/help" className="btn btn-secondary btn-sm">Help centre</Link>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-serif font-bold">Contact support</h1>
          <p className="text-sm text-subtle mt-1">
            Send us a message and follow the replies here. We also email you when we reply. Never share card numbers, UPI PINs, OTP codes or passwords.
          </p>
        </div>

        {state === "loading" && <p className="text-sm text-subtle">Loading…</p>}
        {state === "error" && <p className="text-sm text-danger">Could not load your requests. Refresh the page, or email support@payana.in.</p>}
        {state === "signed_out" && (
          <div className="card p-6 space-y-3">
            <h2 className="text-lg font-bold">Sign in to contact support</h2>
            <p className="text-sm text-subtle">
              No account? Email support@payana.in.
            </p>
            <div className="flex gap-2">
              <Link href="/login?next=/support" className="btn btn-primary btn-sm">Guest sign in</Link>
              <Link href="/host/login" className="btn btn-secondary btn-sm">Host sign in</Link>
            </div>
          </div>
        )}

        {state === "ready" && (
          <>
            <form onSubmit={submit} className="card p-5 space-y-3">
              <h2 className="text-lg font-bold">New request</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-sm font-semibold space-y-1">
                  <span>What is it about?</span>
                  <select
                    required
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full rounded-xl border border-line p-2.5 text-sm bg-white"
                  >
                    <option value="">Choose…</option>
                    {Object.entries(categories).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-semibold space-y-1">
                  <span>Booking reference (optional)</span>
                  <input
                    value={form.bookingRef}
                    maxLength={60}
                    onChange={(e) => setForm({ ...form, bookingRef: e.target.value })}
                    placeholder="PYN-…"
                    className="w-full rounded-xl border border-line p-2.5 text-sm font-mono"
                  />
                </label>
              </div>
              <label className="block text-sm font-semibold space-y-1">
                <span>Subject</span>
                <input
                  required
                  value={form.subject}
                  maxLength={150}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  className="w-full rounded-xl border border-line p-2.5 text-sm"
                />
              </label>
              <label className="block text-sm font-semibold space-y-1">
                <span>Message</span>
                <textarea
                  required
                  value={form.body}
                  maxLength={5000}
                  rows={6}
                  onChange={(e) => setForm({ ...form, body: e.target.value })}
                  className="w-full rounded-xl border border-line p-3 text-sm"
                />
              </label>
              {error && <p className="text-sm text-danger">{error}</p>}
              <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
                {busy ? "Sending…" : "Send to Payana support"}
              </button>
            </form>

            <section className="space-y-2">
              <h2 className="text-lg font-bold">Your requests</h2>
              {tickets.length === 0 ? (
                <p className="text-sm text-subtle">You have not contacted support yet.</p>
              ) : (
                <ul className="card divide-y divide-line overflow-hidden">
                  {tickets.map((t) => (
                    <li key={t.ticketRef}>
                      <Link href={`/support/${encodeURIComponent(t.ticketRef)}`} className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-sand">
                        <div className="min-w-0">
                          <div className="text-sm font-bold truncate">{t.subject}</div>
                          <div className="text-xs text-subtle">
                            <span className="font-mono">{t.ticketRef}</span>
                            {t.bookingRef ? <> · booking <span className="font-mono">{t.bookingRef}</span></> : null} · {when(t.updatedAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {t.unreadReplies > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-2xs font-black bg-accent-wash text-accent-ink">{t.unreadReplies} new</span>
                          )}
                          <span className="text-2xs font-bold text-subtle">{STATUS_LABEL[t.status]}</span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
