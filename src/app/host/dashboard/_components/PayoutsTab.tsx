"use client";

import { HostPayoutStatement } from "@/components/host/HostPayoutStatement";
import { useDashboard } from "../_lib/context";

/**
 * Payouts: the real statement from /api/host/payouts (fees, tax withheld, status, UTR) and the bank
 * account payouts go to. No figures are computed in the browser.
 */
export function PayoutsTab() {
  const { bankDetails, hostProfile, setShowEditBankModal } = useDashboard();

  const hasBank = Boolean(hostProfile?.bankAccountLast4 || bankDetails.accountNumber);
  const verified = Boolean(hostProfile?.bankVerified);
  const field = (v: string | null | undefined) => (v && v.trim() ? v : "Not added yet");

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <HostPayoutStatement />

      <div className="bg-white rounded-3xl p-6 border border-line shadow-xs space-y-4 max-w-xl">
        <div className="flex items-center justify-between gap-3">
          <h4 className="font-serif font-bold text-base text-brand">Payout bank account</h4>
          <span
            className={`px-2.5 py-0.5 rounded-full text-2xs font-bold ${
              verified ? "bg-success-wash text-success" : hasBank ? "bg-accent-wash text-accent-ink" : "bg-danger-wash text-danger"
            }`}
          >
            {verified ? "Verified" : hasBank ? "Waiting for verification" : "Not added"}
          </span>
        </div>

        <dl className="p-4 rounded-2xl bg-sand border border-line grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="text-subtle">Account holder</dt>
            <dd className="font-semibold text-brand">{field(bankDetails.beneficiary)}</dd>
          </div>
          <div>
            <dt className="text-subtle">Bank</dt>
            <dd className="font-semibold text-brand">{field(bankDetails.bankName)}</dd>
          </div>
          <div>
            <dt className="text-subtle">Account number</dt>
            <dd className="font-mono font-semibold text-brand">{field(bankDetails.accountNumber)}</dd>
          </div>
          <div>
            <dt className="text-subtle">IFSC</dt>
            <dd className="font-mono font-semibold text-brand">{field(bankDetails.ifsc)}</dd>
          </div>
        </dl>

        <p className="text-xs text-muted">
          Payouts are sent by bank transfer only to a verified account. If you change these details, they are verified
          again before your next payout.
        </p>

        <button type="button" onClick={() => setShowEditBankModal(true)} className="btn btn-secondary btn-sm">
          {hasBank ? "Change bank account" : "Add bank account"}
        </button>
      </div>
    </div>
  );
}
