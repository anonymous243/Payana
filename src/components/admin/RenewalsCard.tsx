"use client";

import React, { useEffect, useState } from "react";

/** System Health card: when each paid service (Railway, domain, email...) renews or expires. */

type Renewal = {
  id: string;
  name: string;
  plan: string;
  renewsOn: string;
  billing: "monthly" | "yearly" | "one_time";
  amountInr: number | null;
  autoRenew: boolean;
  note: string;
  daysLeft: number;
  state: "expired" | "urgent" | "soon" | "ok";
};

const EMPTY = { id: "", name: "", plan: "", renewsOn: "", billing: "monthly", amountInr: "", autoRenew: true, note: "" };

const STATE = {
  expired: { box: "border-red-300 bg-red-50", pill: "bg-red-600 text-white", text: (d: number) => `Expired ${-d} day${d === -1 ? "" : "s"} ago` },
  urgent: { box: "border-red-200 bg-red-50/50", pill: "bg-red-100 text-red-800", text: (d: number) => (d === 0 ? "Renews today" : `${d} day${d === 1 ? "" : "s"} left`) },
  soon: { box: "border-amber-200 bg-amber-50/50", pill: "bg-amber-100 text-amber-800", text: (d: number) => `${d} days left` },
  ok: { box: "border-line bg-white", pill: "bg-emerald-50 text-emerald-800", text: (d: number) => `${d} days left` },
};

const dateText = (d: string) =>
  new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function RenewalsCard() {
  const [list, setList] = useState<Renewal[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await fetch("/api/admin/health/renewals", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load renewals.");
      setList(data.renewals || []);
      setSuggestions(data.suggestions || []);
    } catch (e: any) {
      setError(e.message);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const send = async (body: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/health/renewals", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save.");
      setList(data.renewals || []);
      setForm(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const needsAction = list.filter((r) => r.state === "expired" || r.state === "urgent").length;
  const input = "mt-1 w-full px-3 py-2 rounded-xl border border-line bg-white text-sm text-brand";

  return (
    <section className="p-5 rounded-2xl bg-white border border-line space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-brand">Subscriptions &amp; renewals</h2>
          <p className="text-xs text-subtle mt-0.5">
            Railway, domain, email and other paid services. Copy the date from each provider&apos;s billing page.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {needsAction > 0 && (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-600 text-white">{needsAction} need attention</span>
          )}
          <button
            onClick={() => setForm({ ...EMPTY, name: list.some((r) => r.name === "Railway") ? "" : "Railway" })}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-brand text-white hover:bg-brand-hover"
          >
            Add service
          </button>
        </div>
      </div>

      {error && <p className="text-xs p-2 rounded-lg bg-red-50 border border-red-200 text-red-700">{error}</p>}

      {list.length === 0 && !form ? (
        <p className="text-xs text-subtle">
          Nothing tracked yet. Add Railway first: open Railway → Account → Billing and copy the next bill or plan end date.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {list.map((r) => {
            const s = STATE[r.state];
            return (
              <div key={r.id} className={`p-4 rounded-xl border ${s.box}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-brand">{r.name}</div>
                    <div className="text-[11px] text-subtle">
                      {[r.plan, r.billing === "one_time" ? "one-time" : r.billing, r.autoRenew ? "auto-renews" : "manual renewal"]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${s.pill}`}>{s.text(r.daysLeft)}</span>
                </div>
                <div className="mt-3 text-xs text-brand">
                  {r.state === "expired" ? "Expired on" : r.autoRenew ? "Renews on" : "Expires on"} <strong>{dateText(r.renewsOn)}</strong>
                  {r.amountInr != null && <> · ₹{r.amountInr.toLocaleString("en-IN")}</>}
                </div>
                {r.note && <p className="mt-1 text-[11px] text-subtle">{r.note}</p>}
                <div className="mt-3 flex gap-3 text-[11px] font-semibold">
                  <button
                    className="text-accent hover:underline"
                    onClick={() =>
                      setForm({
                        id: r.id,
                        name: r.name,
                        plan: r.plan,
                        renewsOn: r.renewsOn,
                        billing: r.billing,
                        amountInr: r.amountInr == null ? "" : String(r.amountInr),
                        autoRenew: r.autoRenew,
                        note: r.note,
                      })
                    }
                  >
                    Edit
                  </button>
                  <button
                    className="text-red-700 hover:underline"
                    disabled={busy}
                    onClick={() => window.confirm(`Stop tracking ${r.name}?`) && send({ action: "delete", id: r.id })}
                  >
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {form && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send({ action: "save", renewal: { ...form, amountInr: form.amountInr === "" ? null : Number(form.amountInr) } });
          }}
          className="p-4 rounded-xl border border-line bg-canvas grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs font-bold text-brand"
        >
          <label>
            Service
            <input list="renewal-suggestions" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={input} placeholder="Railway" />
            <datalist id="renewal-suggestions">
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label>
            Plan
            <input value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })} className={input} placeholder="Hobby / Pro" />
          </label>
          <label>
            Renews or expires on
            <input type="date" required value={form.renewsOn} onChange={(e) => setForm({ ...form, renewsOn: e.target.value })} className={input} />
          </label>
          <label>
            Billing
            <select value={form.billing} onChange={(e) => setForm({ ...form, billing: e.target.value })} className={input}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
              <option value="one_time">One-time / credits</option>
            </select>
          </label>
          <label>
            Amount (₹, optional)
            <input type="number" min={0} step="0.01" value={form.amountInr} onChange={(e) => setForm({ ...form, amountInr: e.target.value })} className={input} />
          </label>
          <label className="flex items-center gap-2 mt-5">
            <input type="checkbox" checked={form.autoRenew} onChange={(e) => setForm({ ...form, autoRenew: e.target.checked })} />
            Renews automatically (card on file)
          </label>
          <label className="sm:col-span-2 lg:col-span-3">
            Note (optional)
            <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={input} placeholder="e.g. Billed to ZORVAK card ending 1234" />
          </label>
          <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="px-4 py-2 rounded-xl border border-line bg-white font-semibold">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-brand text-white disabled:opacity-50">
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
