"use client";

import React, { useCallback, useEffect, useState } from "react";

/**
 * Host KYC review queue. Lists hosts by KYC status; documents open through 5-minute links
 * (step-up + audit log on the server); approve / reject need a fresh TOTP code.
 */

type KycStatus = "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "NOT_SUBMITTED";

interface QueueDoc {
  key: string;
  name: string;
  type: string;
  category: string | null;
  docNumberMasked: string | null;
  uploadedAt: string;
}

interface QueueHost {
  hostId: string;
  hostName: string;
  hostEmail: string;
  kycStatus: KycStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  agreementVersion: string | null;
  agreementAcceptedAt: string | null;
  accountHolderName: string | null;
  bankName: string | null;
  ifsc: string | null;
  bankAccountLast4: string | null;
  panLast4: string | null;
  bankVerified: boolean;
  gstin: string | null;
  propertyCount: number;
  documents: QueueDoc[];
}

const TABS: Array<{ id: KycStatus; label: string }> = [
  { id: "PENDING_REVIEW", label: "Waiting for review" },
  { id: "REJECTED", label: "Rejected" },
  { id: "APPROVED", label: "Approved" },
  { id: "NOT_SUBMITTED", label: "Not submitted" },
];

const inputClass =
  "w-full px-3 py-2 rounded-xl border border-line text-sm text-brand focus:outline-none focus:ring-2 focus:ring-emerald-600";
const primaryBtn =
  "px-4 py-2 bg-brand hover:bg-brand-hover text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50";
const secondaryBtn =
  "px-4 py-2 border border-line bg-white hover:bg-canvas text-brand rounded-xl text-xs font-bold transition-colors disabled:opacity-50";
const dangerBtn =
  "px-4 py-2 border border-danger text-danger hover:bg-danger-wash rounded-xl text-xs font-bold transition-colors disabled:opacity-50";

function fmt(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

export default function AdminKycPage() {
  const [tab, setTab] = useState<KycStatus>("PENDING_REVIEW");
  const [hosts, setHosts] = useState<QueueHost[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<QueueHost | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState<{ retry: () => Promise<void> } | null>(null);
  const [totpCode, setTotpCode] = useState("");

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 5000);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/kyc/queue?status=${tab}`, { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load the KYC queue.");
      setHosts(Array.isArray(data.hosts) ? data.hosts : []);
    } catch (err: any) {
      showToast(err.message || "Could not load the KYC queue.");
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    load();
  }, [load]);

  /** Runs a request; on STEP_UP_REQUIRED asks for a TOTP code and retries once verified. */
  const withStepUp = async (request: () => Promise<Response>, onSuccess: (data: any) => void) => {
    const run = async () => {
      setBusy(true);
      try {
        const res = await request();
        const data = await res.json().catch(() => ({}));
        if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
          setStepUp({ retry: run });
          return;
        }
        if (!res.ok) throw new Error(data.error || "Request failed.");
        onSuccess(data);
      } catch (err: any) {
        showToast(err.message || "Request failed.");
      } finally {
        setBusy(false);
      }
    };
    await run();
  };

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
      showToast(err.message || "Verification failed.");
    }
  };

  const [docLinks, setDocLinks] = useState<Record<string, string>>({});

  // Gets a 5-minute link for one document (server checks step-up and writes the audit log).
  const openDocument = (doc: QueueDoc) =>
    withStepUp(
      () => fetch(`/api/admin/documents/${doc.key}`, { credentials: "include" }),
      (data) => {
        if (data?.downloadUrl) setDocLinks((prev) => ({ ...prev, [doc.key]: data.downloadUrl }));
      }
    );

  const review = (decision: "APPROVE" | "REJECT") => {
    if (!selected) return;
    if (decision === "REJECT" && rejectReason.trim().length < 10) {
      showToast("Write a reason of at least 10 characters. The host will see it.");
      return;
    }
    withStepUp(
      () =>
        fetch("/api/admin/kyc/review", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hostId: selected.hostId, decision, reason: rejectReason.trim() || undefined }),
        }),
      () => {
        showToast(decision === "APPROVE" ? `KYC approved for ${selected.hostName}.` : `KYC rejected for ${selected.hostName}.`);
        setSelected(null);
        setRejectReason("");
        load();
      }
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-serif font-bold text-brand">KYC review</h1>
        <p className="text-xs text-brand/70 mt-1">
          Check each host&apos;s identity and property documents. A host is paid only after KYC is approved here
          and their bank account is verified. Opening a document needs a fresh authenticator code and is logged.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold border ${
              tab === t.id ? "bg-brand text-white border-brand" : "bg-white text-brand border-line"
            }`}
          >
            {t.label}
          </button>
        ))}
        <button type="button" onClick={load} disabled={loading} className={secondaryBtn}>
          Refresh
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-line overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-canvas text-brand/70 uppercase tracking-wider">
            <tr>
              <th className="text-left px-4 py-3">Host</th>
              <th className="text-left px-4 py-3">Submitted</th>
              <th className="text-left px-4 py-3">Documents</th>
              <th className="text-left px-4 py-3">Bank</th>
              <th className="text-left px-4 py-3">Listings</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-brand/60">Loading…</td>
              </tr>
            ) : hosts.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-brand/60">No hosts in this list.</td>
              </tr>
            ) : (
              hosts.map((h) => (
                <tr key={h.hostId} className="hover:bg-canvas">
                  <td className="px-4 py-3">
                    <div className="font-bold text-brand">{h.hostName || "—"}</div>
                    <div className="text-brand/60">{h.hostEmail}</div>
                  </td>
                  <td className="px-4 py-3">{fmt(h.submittedAt)}</td>
                  <td className="px-4 py-3">{h.documents.length}</td>
                  <td className="px-4 py-3">
                    {h.bankVerified ? (
                      <span className="text-emerald-700 font-bold">Verified</span>
                    ) : (
                      <span className="text-amber-700 font-bold">Not verified</span>
                    )}
                  </td>
                  <td className="px-4 py-3">{h.propertyCount}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" className={primaryBtn} onClick={() => setSelected(h)}>
                      Review
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 flex justify-end">
          <div className="w-full max-w-xl h-full bg-white overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-serif font-bold text-brand">{selected.hostName || "Host"}</h2>
                <div className="text-xs text-brand/60">{selected.hostEmail}</div>
                <div className="text-xs mt-1">
                  Status: <strong>{selected.kycStatus.replace("_", " ")}</strong>
                  {selected.reviewedAt && ` · reviewed ${fmt(selected.reviewedAt)}`}
                </div>
              </div>
              <button type="button" className={secondaryBtn} onClick={() => { setSelected(null); setDocLinks({}); }}>
                Close
              </button>
            </div>

            {selected.rejectionReason && (
              <div className="p-3 rounded-xl bg-danger-wash border border-[#fecaca] text-xs text-danger">
                Last rejection reason: {selected.rejectionReason}
              </div>
            )}

            <section className="space-y-2">
              <h3 className="text-sm font-bold text-brand">Documents</h3>
              {selected.documents.length === 0 ? (
                <p className="text-xs text-brand/60">No valid documents uploaded.</p>
              ) : (
                selected.documents.map((d) => (
                  <div key={d.key} className="flex items-center justify-between gap-3 p-3 rounded-xl border border-line">
                    <div className="text-xs">
                      <div className="font-bold text-brand">{d.type}</div>
                      <div className="text-brand/60">
                        {d.name}
                        {d.docNumberMasked ? ` · No. ${d.docNumberMasked}` : ""} · {fmt(d.uploadedAt)}
                      </div>
                    </div>
                    {docLinks[d.key] ? (
                      <a href={docLinks[d.key]} target="_blank" rel="noopener noreferrer" className={primaryBtn}>
                        Open (link valid 5 min)
                      </a>
                    ) : (
                      <button type="button" className={secondaryBtn} disabled={busy} onClick={() => openDocument(d)}>
                        Get secure link
                      </button>
                    )}
                  </div>
                ))
              )}
            </section>

            <section className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-canvas border border-line">
                <div className="text-brand/60">Account holder</div>
                <div className="font-bold">{selected.accountHolderName || "—"}</div>
              </div>
              <div className="p-3 rounded-xl bg-canvas border border-line">
                <div className="text-brand/60">Bank</div>
                <div className="font-bold">
                  {selected.bankName || "—"} · {selected.ifsc || "—"} · ••••{selected.bankAccountLast4 || "—"}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-canvas border border-line">
                <div className="text-brand/60">PAN</div>
                <div className="font-bold">{selected.panLast4 ? `••••••${selected.panLast4}` : "—"}</div>
              </div>
              <div className="p-3 rounded-xl bg-canvas border border-line">
                <div className="text-brand/60">Host agreement</div>
                <div className="font-bold">
                  {selected.agreementAcceptedAt ? `${selected.agreementVersion || ""} · ${fmt(selected.agreementAcceptedAt)}` : "Not accepted"}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-canvas border border-line">
                <div className="text-brand/60">GSTIN</div>
                <div className="font-bold">{selected.gstin || "—"}</div>
              </div>
              <div className="p-3 rounded-xl bg-canvas border border-line">
                <div className="text-brand/60">Bank verification</div>
                <div className="font-bold">{selected.bankVerified ? "Verified" : "Not verified (separate check)"}</div>
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-bold text-brand">Checklist before approving</h3>
              <ul className="text-xs text-brand/80 list-disc pl-5 space-y-1">
                <li>The ID document is readable, not expired, and the name matches the account holder.</li>
                <li>The property document shows the host owns or may rent out the property.</li>
                <li>The last 4 digits shown match the uploaded document.</li>
              </ul>
            </section>

            {(selected.kycStatus === "PENDING_REVIEW" || selected.kycStatus === "APPROVED") && (
              <section className="space-y-3 border-t border-line pt-4">
                <textarea
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value.slice(0, 500))}
                  className={inputClass}
                  rows={3}
                  placeholder="Reason for rejection (shown to the host), e.g. 'The Aadhaar photo is blurred; please upload a clear copy.'"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" className={dangerBtn} disabled={busy} onClick={() => review("REJECT")}>
                    {selected.kycStatus === "APPROVED" ? "Revoke approval" : "Reject"}
                  </button>
                  {selected.kycStatus === "PENDING_REVIEW" && (
                    <button type="button" className={primaryBtn} disabled={busy} onClick={() => review("APPROVE")}>
                      Approve KYC
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {stepUp && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={submitStepUp} className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-line space-y-4">
            <h3 className="text-sm font-bold text-brand">Confirm with your authenticator</h3>
            <p className="text-xs text-brand/70">KYC documents and decisions need a fresh 6-digit code (valid for 5 minutes).</p>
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

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[70] px-4 py-3 rounded-xl bg-brand text-white text-xs font-semibold shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
