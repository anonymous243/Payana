"use client";

import React, { useEffect, useState } from "react";

/**
 * Messages: emails support sent to guests and hosts (through Resend), and a form to send one.
 * Only email is connected; WhatsApp and SMS are not set up yet.
 */

type Log = {
  id: string;
  bookingRef: string | null;
  recipientName: string;
  recipientRole: "Guest" | "Host";
  recipientContact: string;
  templateName: string;
  status: string;
  fullBody: string;
  sentBy: string | null;
  at: string | null;
};

const TEMPLATES = [
  {
    name: "Booking voucher resend",
    text: "Hello [Guest name],\n\nAs requested, here are the details of your booking [Booking ref] at [Stay name].\n\nIf anything is unclear, reply to this email.\n\nPayana support",
  },
  {
    name: "Check-in help",
    text: "Hello [Guest name],\n\nCheck-in at [Stay name] starts at [time]. The host's contact details are in your booking confirmation.\n\nIf you have trouble reaching the stay, reply to this email.\n\nPayana support",
  },
  { name: "General", text: "" },
];

const mapRow = (r: any): Log => ({
  id: String(r.id),
  bookingRef: r.booking_ref || null,
  recipientName: r.recipient_name || r.recipient_contact || "",
  recipientRole: r.recipient_role === "Host" ? "Host" : "Guest",
  recipientContact: r.recipient_contact || "",
  templateName: r.template_name || "",
  status: r.status || "",
  fullBody: r.full_body || "",
  sentBy: r.dispatched_by || null,
  at: r.created_at || null,
});

const when = (v: string | null) =>
  v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";
const input = "mt-1 w-full px-3 py-2 rounded-xl border border-line bg-white text-sm text-brand font-normal";

export default function AdminMessagesPage() {
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [form, setForm] = useState({ to: "", name: "", role: "Guest", bookingRef: "", template: TEMPLATES[0].name, body: TEMPLATES[0].text });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/admin/messages", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load messages.");
      setLogs((data.logs || []).map(mapRow));
    } catch (e: any) {
      setError(e.message || "Could not load messages.");
    }
  };

  useEffect(() => {
    load();
  }, []);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (/\[[^\]]+\]/.test(form.body)) {
      setMessage({ tone: "err", text: "Replace the [placeholders] in the message before sending." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/messages", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: "Email",
          recipientContact: form.to.trim(),
          recipientName: form.name.trim(),
          recipientRole: form.role,
          bookingRef: form.bookingRef.trim(),
          templateName: form.template,
          fullBody: form.body,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not send.");
      setMessage(
        data.status === "Sent"
          ? { tone: "ok", text: "Email sent." }
          : { tone: "err", text: "The email service did not accept it. It is logged as failed." }
      );
      if (data.status === "Sent") setComposing(false);
      load();
    } catch (err: any) {
      setMessage({ tone: "err", text: err.message || "Could not send." });
    } finally {
      setBusy(false);
    }
  };

  const q = search.trim().toLowerCase();
  const shown = (logs || []).filter(
    (l) => !q || [l.recipientName, l.recipientContact, l.bookingRef, l.templateName].some((v) => String(v || "").toLowerCase().includes(q))
  );
  const failed = (logs || []).filter((l) => l.status === "Failed").length;

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="bg-white p-6 rounded-2xl border border-line flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-serif font-bold text-brand">Messages</h1>
          <p className="text-xs text-brand/60 mt-1">
            Emails sent by support to guests and hosts. Only email is connected; WhatsApp and SMS are not set up yet.
          </p>
        </div>
        <button
          onClick={() => {
            setComposing(true);
            setMessage(null);
          }}
          className="px-4 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover"
        >
          Write email
        </button>
      </div>

      {message && (
        <p className={`p-3 rounded-xl border text-sm ${message.tone === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>
          {message.text}
        </p>
      )}

      {composing && (
        <form onSubmit={send} className="bg-white rounded-2xl border border-line p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-bold text-brand">
          <label>
            To (email)
            <input type="email" required value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} className={input} />
          </label>
          <label>
            Name
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={input} />
          </label>
          <label>
            They are a
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={input}>
              <option>Guest</option>
              <option>Host</option>
            </select>
          </label>
          <label>
            Booking ref (optional)
            <input value={form.bookingRef} onChange={(e) => setForm({ ...form, bookingRef: e.target.value })} className={input} />
          </label>
          <label className="sm:col-span-2">
            Template
            <select
              value={form.template}
              onChange={(e) => {
                const t = TEMPLATES.find((x) => x.name === e.target.value) || TEMPLATES[2];
                setForm({ ...form, template: t.name, body: t.text });
              }}
              className={input}
            >
              {TEMPLATES.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          </label>
          <label className="sm:col-span-2">
            Message
            <textarea required rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} className={input} />
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setComposing(false)} className="px-4 py-2 rounded-xl border border-line font-semibold">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-brand text-white disabled:opacity-50">
              {busy ? "Sending…" : "Send email"}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-2xl border border-line overflow-hidden">
        <div className="p-4 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email or booking ref"
            className="w-full sm:w-80 px-3 py-2 rounded-xl bg-sand border border-line text-xs text-brand focus:outline-none"
          />
          {logs && (
            <span className="text-xs text-brand/60">
              {logs.length} sent{failed > 0 && <span className="text-red-700 font-semibold"> · {failed} failed</span>}
            </span>
          )}
        </div>
        {error ? (
          <p className="p-6 text-sm text-red-700">{error}</p>
        ) : !logs ? (
          <p className="p-6 text-sm text-brand/60">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="p-10 text-center text-sm text-brand/60">No emails yet.</p>
        ) : (
          <ul className="divide-y divide-sand">
            {shown.map((l) => (
              <li key={l.id}>
                <button onClick={() => setOpen(open === l.id ? null : l.id)} className="w-full p-4 text-left hover:bg-sand/60">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-semibold text-brand">
                      {l.recipientName} <span className="text-xs font-normal text-brand/50">({l.recipientRole}, {l.recipientContact})</span>
                    </span>
                    <span className={`text-xs font-bold ${l.status === "Failed" ? "text-red-700" : "text-emerald-700"}`}>{l.status}</span>
                  </div>
                  <div className="text-xs text-brand/60 mt-0.5">
                    {l.templateName}
                    {l.bookingRef && ` · ${l.bookingRef}`} · {when(l.at)}
                    {l.sentBy && ` · by ${l.sentBy}`}
                  </div>
                </button>
                {open === l.id && (
                  <pre className="mx-4 mb-4 p-3 rounded-xl bg-sand border border-line text-xs text-brand whitespace-pre-wrap font-sans">
                    {l.fullBody}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
