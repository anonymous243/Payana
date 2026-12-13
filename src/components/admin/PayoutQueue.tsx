"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2Icon, CloseIcon, DownloadIcon, RefreshCwIcon, ShieldCheckIcon } from "@/components/icons";

type PayoutStatus = "SCHEDULED" | "IN_BATCH" | "PAID" | "ON_HOLD" | "CANCELLED";

interface PayoutRow {
  id: string;
  status: PayoutStatus;
  amount_paise: string | number;
  payout_batch_id: string;
  utr: string | null;
  paid_at: string | null;
  hold_reason: string | null;
  cancel_reason: string | null;
  booking_ref: string | null;
  check_in: string | null;
  check_out: string | null;
  booking_status: string | null;
  property_title: string | null;
  host_name: string | null;
  bank_account_last4: string | null;
  ifsc: string | null;
  bank_name: string | null;
  bank_verified: boolean;
  admin_approved: boolean;
  batch_ref: string | null;
  batch_status: string | null;
}

interface BatchRow {
  id: string;
  batch_ref: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  bank_format: string;
  transfer_mode: string;
  payout_count: number;
  total_paise: string | number;
  created_by_email: string | null;
  approved_by_email: string | null;
  reject_reason: string | null;
  created_at: string;
}

type Dialog =
  | { kind: "approve"; batch: BatchRow }
  | { kind: "redownload"; batch: BatchRow }
  | { kind: "reject"; batch: BatchRow }
  | { kind: "paid"; payout: PayoutRow }
  | { kind: "hold"; payout: PayoutRow }
  | { kind: "release"; payout: PayoutRow };

const STATUS_TABS: Array<{ key: PayoutStatus | "ALL"; label: string }> = [
  { key: "SCHEDULED", label: "Ready to batch" },
  { key: "IN_BATCH", label: "In a batch" },
  { key: "ON_HOLD", label: "On hold" },
  { key: "PAID", label: "Paid" },
  { key: "CANCELLED", label: "Cancelled" },
  { key: "ALL", label: "All" },
];

const STATUS_STYLE: Record<PayoutStatus, string> = {
  SCHEDULED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  IN_BATCH: "bg-blue-50 text-blue-800 border-blue-200",
  PAID: "bg-emerald-100 text-emerald-900 border-emerald-300",
  ON_HOLD: "bg-amber-50 text-amber-800 border-amber-200",
  CANCELLED: "bg-gray-100 text-gray-600 border-gray-200",
};

function formatInr(paise: string | number) {
  return `₹${(Number(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const inputClass =
  "w-full px-3 py-2 rounded-xl border border-line text-sm text-brand focus:outline-none focus:ring-2 focus:ring-emerald-600";
const primaryBtn =
  "px-4 py-2 bg-brand hover:bg-brand-hover text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50";
const secondaryBtn =
  "px-3 py-1.5 bg-white hover:bg-sand text-brand border border-line rounded-xl text-xs font-bold transition-colors disabled:opacity-50";

export function PayoutQueue({ onToast }: { onToast: (message: string, type?: "success" | "info") => void }) {
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<PayoutStatus | "ALL">("SCHEDULED");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bankFormat, setBankFormat] = useState("universal");
  const [transferMode, setTransferMode] = useState("NEFT");
  const [busy, setBusy] = useState(false);

  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogInput, setDialogInput] = useState("");
  const [dialogError, setDialogError] = useState("");

  // Step-up (fresh TOTP) prompt, then retry the original request once
  const [stepUp, setStepUp] = useState<{ retry: () => Promise<void> } | null>(null);
  const [totpCode, setTotpCode] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, bRes] = await Promise.all([
        fetch("/api/admin/finance/payouts", { credentials: "include" }),
        fetch("/api/admin/finance/payouts/batches", { credentials: "include" }),
      ]);
      const pData = await pRes.json().catch(() => ({}));
      const bData = await bRes.json().catch(() => ({}));
      if (!pRes.ok) throw new Error(pData.error || "Could not load payouts.");
      setPayouts(Array.isArray(pData.payouts) ? pData.payouts : []);
      setBatches(Array.isArray(bData.batches) ? bData.batches : []);
      setSelectedIds([]);
    } catch (err: any) {
      onToast(err.message || "Could not load payouts.", "info");
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    load();
  }, [load]);

  /** POSTs JSON; on STEP_UP_REQUIRED asks for a TOTP code and retries. Returns data or null. */
  const post = useCallback(
    async (url: string, body: unknown, onSuccess: (data: any) => void, onError?: (msg: string) => void) => {
      const run = async () => {
        setBusy(true);
        try {
          const res = await fetch(url, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
            setStepUp({ retry: run });
            return;
          }
          if (!res.ok) {
            const detail = Array.isArray(data?.details?.ineligible || data?.details?.blocked)
              ? " " +
                (data.details.ineligible || data.details.blocked)
                  .map((d: any) => `${d.booking_ref || d.payout_id}: ${d.reason}`)
                  .join("; ")
              : "";
            const msg = `${data.error || "Request failed."}${detail}`;
            if (onError) onError(msg);
            else onToast(msg, "info");
            return;
          }
          onSuccess(data);
        } catch (err: any) {
          const msg = err?.message || "Request failed.";
          if (onError) onError(msg);
          else onToast(msg, "info");
        } finally {
          setBusy(false);
        }
      };
      await run();
    },
    [onToast]
  );

  const submitStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const pending = stepUp;
    try {
      const res = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Verification failed.");
      setStepUp(null);
      setTotpCode("");
      if (pending) await pending.retry();
    } catch (err: any) {
      onToast(err.message || "Verification failed.", "info");
    }
  };

  const visible = useMemo(
    () => (tab === "ALL" ? payouts : payouts.filter((p) => p.status === tab)),
    [payouts, tab]
  );
  const countBy = (s: PayoutStatus) => payouts.filter((p) => p.status === s).length;
  const isBatchable = (p: PayoutRow) =>
    p.status === "SCHEDULED" && p.bank_verified && p.admin_approved && p.booking_status === "Completed";
  const selectedTotal = payouts
    .filter((p) => selectedIds.includes(p.id))
    .reduce((sum, p) => sum + Number(p.amount_paise), 0);
  const readyTotal = payouts.filter(isBatchable).reduce((sum, p) => sum + Number(p.amount_paise), 0);

  const createBatch = () =>
    post(
      "/api/admin/finance/payouts/batches",
      { payoutIds: selectedIds, format: bankFormat, mode: transferMode },
      (data) => {
        onToast(`Batch ${data.batch.batch_ref} created. A different admin must approve it.`);
        load();
      }
    );

  const openDialog = (d: Dialog) => {
    setDialog(d);
    setDialogInput("");
    setDialogError("");
  };

  const submitDialog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dialog) return;
    const done = (msg: string) => {
      setDialog(null);
      onToast(msg);
      load();
    };
    const fail = (msg: string) => setDialogError(msg);

    switch (dialog.kind) {
      case "approve":
        return post(
          `/api/admin/finance/payouts/batches/${dialog.batch.id}/approve`,
          { debitAccount: dialogInput.trim() },
          (data) => {
            downloadCsv(data.csv, data.filename);
            done(`Batch approved. ${data.filename} downloaded: upload it to the bank, then record each UTR.`);
          },
          fail
        );
      case "redownload":
        return post(
          `/api/admin/finance/payouts/batches/${dialog.batch.id}/file`,
          { debitAccount: dialogInput.trim() },
          (data) => {
            downloadCsv(data.csv, data.filename);
            done(`${data.filename} downloaded (${data.payoutCount} unpaid payout(s)).`);
          },
          fail
        );
      case "reject":
        return post(
          `/api/admin/finance/payouts/batches/${dialog.batch.id}/reject`,
          { reason: dialogInput.trim() },
          (data) => done(`Batch rejected. ${data.releasedCount} payout(s) are ready to batch again.`),
          fail
        );
      case "paid":
        return post(
          `/api/admin/finance/payouts/${dialog.payout.id}/mark-paid`,
          { utr: dialogInput.trim() },
          () => done(`Payout for ${dialog.payout.booking_ref} marked paid.`),
          fail
        );
      case "hold":
      case "release":
        return post(
          `/api/admin/finance/payouts/${dialog.payout.id}/hold`,
          { action: dialog.kind, reason: dialogInput.trim() },
          () => done(dialog.kind === "hold" ? "Payout put on hold." : "Payout released from hold."),
          fail
        );
    }
  };

  const dialogCopy: Record<Dialog["kind"], { title: string; label: string; placeholder: string; button: string; note?: string }> = {
    approve: {
      title: "Approve batch and download bank file",
      label: "Company debit account number",
      placeholder: "9 to 18 digits",
      button: "Approve & download",
      note: "You must be a different admin from the one who created this batch. Bank details and amounts come from the database.",
    },
    redownload: {
      title: "Download bank file again",
      label: "Company debit account number",
      placeholder: "9 to 18 digits",
      button: "Download",
      note: "Paid and held payouts are left out, so nobody is paid twice.",
    },
    reject: { title: "Reject batch", label: "Reason", placeholder: "Why is this batch rejected?", button: "Reject batch" },
    paid: {
      title: "Record bank UTR",
      label: "UTR from the bank statement",
      placeholder: "12 to 22 letters or digits",
      button: "Mark paid",
      note: "Only record a UTR after the bank confirms the transfer. Each UTR can be used once.",
    },
    hold: {
      title: "Put payout on hold",
      label: "Reason",
      placeholder: "e.g. bank returned the transfer, guest dispute",
      button: "Hold payout",
      note: "For a payout in an approved batch, only hold it if the bank did NOT pay it.",
    },
    release: { title: "Release hold", label: "Reason", placeholder: "Why is it safe to pay now?", button: "Release" },
  };

  return (
    <div className="space-y-6">
      {/* Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-line shadow-xs">
          <div className="text-xs font-bold text-brand/70 uppercase tracking-wide">Ready to batch</div>
          <div className="text-3xl font-bold font-serif text-emerald-800 my-2">{formatInr(readyTotal)}</div>
          <div className="text-xs text-brand/60">Completed stays, host bank verified and approved</div>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-line shadow-xs">
          <div className="text-xs font-bold text-brand/70 uppercase tracking-wide">In a batch / on hold</div>
          <div className="text-3xl font-bold font-serif text-brand my-2">
            {countBy("IN_BATCH")} / {countBy("ON_HOLD")}
          </div>
          <div className="text-xs text-brand/60">Awaiting approval, bank transfer or a decision</div>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-line shadow-xs">
          <div className="text-xs font-bold text-brand/70 uppercase tracking-wide">Paid</div>
          <div className="text-3xl font-bold font-serif text-brand my-2">{countBy("PAID")}</div>
          <div className="text-xs text-brand/60 flex items-center gap-1.5">
            <ShieldCheckIcon className="w-4 h-4 text-emerald-600" />
            Paid only after a bank UTR is recorded
          </div>
        </div>
      </div>

      {/* Batches */}
      <div className="bg-white rounded-2xl border border-line shadow-xs overflow-hidden">
        <div className="p-5 border-b border-line flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-brand">Payout batches</h2>
            <p className="text-xs text-brand/60 mt-0.5">
              One admin creates a batch; a different admin approves it and downloads the bank file.
            </p>
          </div>
          <button onClick={load} disabled={loading} className={`${secondaryBtn} flex items-center gap-1.5`}>
            <RefreshCwIcon className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-canvas text-brand/70 text-xs font-bold uppercase border-b border-line">
                <th className="py-3 px-4">Batch</th>
                <th className="py-3 px-4">Payouts</th>
                <th className="py-3 px-4">Total</th>
                <th className="py-3 px-4">Created / approved by</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-brand/60">
                    No batches yet.
                  </td>
                </tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id}>
                    <td className="py-3 px-4 font-mono font-bold text-brand">
                      {b.batch_ref}
                      <div className="text-[10px] font-sans text-brand/50">
                        {b.bank_format.toUpperCase()} · {b.transfer_mode}
                      </div>
                    </td>
                    <td className="py-3 px-4">{b.payout_count}</td>
                    <td className="py-3 px-4 font-bold text-emerald-800">{formatInr(b.total_paise)}</td>
                    <td className="py-3 px-4 text-xs text-brand/70">
                      {b.created_by_email || "—"}
                      <div>{b.approved_by_email || "not approved"}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-bold">
                      {b.status.replace("_", " ")}
                      {b.reject_reason && <div className="font-normal text-brand/60">{b.reject_reason}</div>}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      {b.status === "PENDING_APPROVAL" && (
                        <>
                          <button className={primaryBtn} disabled={busy} onClick={() => openDialog({ kind: "approve", batch: b })}>
                            Approve
                          </button>
                          <button className={secondaryBtn} disabled={busy} onClick={() => openDialog({ kind: "reject", batch: b })}>
                            Reject
                          </button>
                        </>
                      )}
                      {b.status === "APPROVED" && (
                        <button
                          className={`${secondaryBtn} inline-flex items-center gap-1`}
                          disabled={busy}
                          onClick={() => openDialog({ kind: "redownload", batch: b })}
                        >
                          <DownloadIcon className="w-3.5 h-3.5" /> Bank file
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payouts */}
      <div className="bg-white rounded-2xl border border-line shadow-xs overflow-hidden">
        <div className="p-5 border-b border-line space-y-4">
          <div className="flex flex-wrap gap-2">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  setTab(t.key);
                  setSelectedIds([]);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  tab === t.key ? "bg-brand text-white border-brand" : "bg-white text-brand border-line"
                }`}
              >
                {t.label} ({t.key === "ALL" ? payouts.length : countBy(t.key)})
              </button>
            ))}
          </div>
          {tab === "SCHEDULED" && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs font-bold text-brand">
                Bank format
                <select value={bankFormat} onChange={(e) => setBankFormat(e.target.value)} className={`${inputClass} mt-1`}>
                  <option value="universal">Universal CMS</option>
                  <option value="hdfc">HDFC Enet</option>
                  <option value="icici">ICICI CIB</option>
                  <option value="sbi">SBI CINB</option>
                </select>
              </label>
              <label className="text-xs font-bold text-brand">
                Transfer mode
                <select value={transferMode} onChange={(e) => setTransferMode(e.target.value)} className={`${inputClass} mt-1`}>
                  <option value="NEFT">NEFT</option>
                  <option value="RTGS">RTGS</option>
                  <option value="IMPS">IMPS</option>
                  <option value="AUTO">Auto (RTGS ≥ ₹2 lakh)</option>
                </select>
              </label>
              <button className={primaryBtn} disabled={busy || selectedIds.length === 0} onClick={createBatch}>
                Create batch ({selectedIds.length}) · {formatInr(selectedTotal)}
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-canvas text-brand/70 text-xs font-bold uppercase border-b border-line">
                <th className="py-3 px-4 w-10" />
                <th className="py-3 px-4">Booking</th>
                <th className="py-3 px-4">Host & property</th>
                <th className="py-3 px-4">Bank</th>
                <th className="py-3 px-4">Amount</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-xs text-brand/60">
                    {loading ? "Loading…" : "No payouts here."}
                  </td>
                </tr>
              ) : (
                visible.map((p) => {
                  const batchable = isBatchable(p);
                  const inApprovedBatch = p.status === "IN_BATCH" && p.batch_status === "APPROVED";
                  return (
                    <tr key={p.id} className={selectedIds.includes(p.id) ? "bg-emerald-50/40" : ""}>
                      <td className="py-3 px-4 text-center">
                        {p.status === "SCHEDULED" && (
                          <input
                            type="checkbox"
                            disabled={!batchable}
                            checked={selectedIds.includes(p.id)}
                            onChange={() =>
                              setSelectedIds((prev) =>
                                prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                              )
                            }
                          />
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-brand">
                        {p.booking_ref || "—"}
                        <div className="text-[10px] font-sans text-brand/50">
                          {p.check_in ? String(p.check_in).slice(0, 10) : ""} → {p.check_out ? String(p.check_out).slice(0, 10) : ""}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-brand">{p.host_name || "—"}</div>
                        <div className="text-xs text-brand/60">{p.property_title || ""}</div>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono">
                        {p.bank_account_last4 ? `${p.bank_name || "Bank"} •••• ${p.bank_account_last4}` : "No bank details"}
                        <div className="text-brand/50">{p.ifsc || ""}</div>
                        {!(p.bank_verified && p.admin_approved) && (
                          <div className="text-amber-700 font-sans font-bold">Not verified</div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-bold text-emerald-800">{formatInr(p.amount_paise)}</td>
                      <td className="py-3 px-4 text-xs">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full font-bold border ${STATUS_STYLE[p.status]}`}>
                          {p.status.replace("_", " ")}
                        </span>
                        {p.batch_ref && p.status === "IN_BATCH" && (
                          <div className="mt-1 text-brand/60">
                            {p.batch_ref} ({(p.batch_status || "").replace("_", " ").toLowerCase()})
                          </div>
                        )}
                        {p.utr && <div className="mt-1 font-mono text-emerald-800">UTR {p.utr}</div>}
                        {p.hold_reason && <div className="mt-1 text-amber-800">{p.hold_reason}</div>}
                        {p.cancel_reason && <div className="mt-1 text-gray-600">{p.cancel_reason}</div>}
                      </td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        {inApprovedBatch && (
                          <button className={primaryBtn} disabled={busy} onClick={() => openDialog({ kind: "paid", payout: p })}>
                            Record UTR
                          </button>
                        )}
                        {(p.status === "SCHEDULED" || inApprovedBatch) && (
                          <button className={secondaryBtn} disabled={busy} onClick={() => openDialog({ kind: "hold", payout: p })}>
                            Hold
                          </button>
                        )}
                        {p.status === "ON_HOLD" && (
                          <button className={secondaryBtn} disabled={busy} onClick={() => openDialog({ kind: "release", payout: p })}>
                            Release
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Action dialog */}
      {dialog && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={submitDialog} className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-line space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-brand">{dialogCopy[dialog.kind].title}</h3>
              <button type="button" onClick={() => setDialog(null)} className="p-1 rounded-lg hover:bg-sand">
                <CloseIcon className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-brand/70">
              {"batch" in dialog
                ? `${dialog.batch.batch_ref} · ${dialog.batch.payout_count} payout(s) · ${formatInr(dialog.batch.total_paise)}`
                : `${dialog.payout.booking_ref} · ${dialog.payout.host_name || ""} · ${formatInr(dialog.payout.amount_paise)}`}
            </div>
            <label className="block text-xs font-bold text-brand">
              {dialogCopy[dialog.kind].label}
              <input
                autoFocus
                value={dialogInput}
                onChange={(e) => setDialogInput(e.target.value)}
                placeholder={dialogCopy[dialog.kind].placeholder}
                className={`${inputClass} mt-1 font-mono`}
                autoComplete="off"
              />
            </label>
            {dialogCopy[dialog.kind].note && <p className="text-xs text-brand/60">{dialogCopy[dialog.kind].note}</p>}
            {dialogError && <p className="text-xs font-semibold text-rose-700">{dialogError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className={secondaryBtn} onClick={() => setDialog(null)}>
                Cancel
              </button>
              <button type="submit" className={`${primaryBtn} inline-flex items-center gap-1.5`} disabled={busy || !dialogInput.trim()}>
                <CheckCircle2Icon className="w-4 h-4" />
                {busy ? "Working…" : dialogCopy[dialog.kind].button}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Step-up (TOTP) prompt */}
      {stepUp && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={submitStepUp} className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-line space-y-4">
            <h3 className="text-sm font-bold text-brand">Confirm with your authenticator</h3>
            <p className="text-xs text-brand/70">Money actions need a fresh 6-digit code (valid for 5 minutes).</p>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className={`${inputClass} font-mono tracking-widest text-center`}
              placeholder="000000"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => {
                  setStepUp(null);
                  setTotpCode("");
                }}
              >
                Cancel
              </button>
              <button type="submit" className={primaryBtn} disabled={totpCode.length !== 6}>
                Verify
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
