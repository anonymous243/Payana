"use client";

import { CloseIcon } from "@/components/icons";
import { useDashboard } from "../_lib/context";

export function EditBankModal() {
  const {
    showEditBankModal,
    bankDetails,
    setBankDetails,
    setShowEditBankModal,
    isUpdatingBank,
    setIsUpdatingBank,
    showToast,
    setHostProfile,
  } = useDashboard();
  if (!showEditBankModal) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-xl border border-line space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#eee]">
          <h3 className="font-serif font-bold text-lg text-brand">
            Payout bank account
          </h3>
          <button
            type="button"
            onClick={() => setShowEditBankModal(false)}
            className="p-1 rounded-full hover:bg-sand-deep"
          >
            <CloseIcon className="w-5 h-5 text-subtle" />
          </button>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setIsUpdatingBank(true);
            try {
              const payload: any = {
                accountHolderName: bankDetails.beneficiary.trim(),
                bankName: bankDetails.bankName.trim(),
                ifsc: bankDetails.ifsc.trim().toUpperCase(),
              };
              const cleanAcc = bankDetails.accountNumber.replace(/\s+/g, "");
              if (!cleanAcc.includes("•")) {
                payload.bankAccount = cleanAcc;
              }
              const res = await fetch("/api/host/profile", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
              });
              const json = await res.json().catch(() => ({}));
              if (!res.ok) {
                showToast(`⚠️ ${json.error || "Failed to update bank details."}`);
                return;
              }
              setShowEditBankModal(false);
              // Changed bank details must be verified again before the next payout (server rule).
              setHostProfile((prev: any) => ({ ...(prev || {}), bankVerified: false }));
              showToast("Bank details saved. We will verify them before your next payout.");
            } catch {
              showToast("⚠️ Network error while saving bank details.");
            } finally {
              setIsUpdatingBank(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="text-xs font-bold text-brand block mb-1">Account holder name (as on PAN)</label>
            <input
              type="text"
              value={bankDetails.beneficiary}
              onChange={(e) => setBankDetails({ ...bankDetails, beneficiary: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-line bg-sand"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-bold text-brand block mb-1">Bank Name</label>
              <input
                type="text"
                value={bankDetails.bankName}
                onChange={(e) => setBankDetails({ ...bankDetails, bankName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-line bg-sand"
                required
              />
            </div>
            <div>
              <label className="text-xs font-bold text-brand block mb-1">IFSC Code</label>
              <input
                type="text"
                value={bankDetails.ifsc}
                onChange={(e) => setBankDetails({ ...bankDetails, ifsc: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-line bg-sand"
                required
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-brand block mb-1">Bank Account Number</label>
            <input
              type="text"
              value={bankDetails.accountNumber}
              onChange={(e) => setBankDetails({ ...bankDetails, accountNumber: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-line bg-sand"
              required
            />
          </div>

          <div className="p-3 rounded-xl bg-sand border border-line text-2xs text-subtle">
            Payana verifies your bank account before the first payout. Changing bank details pauses payouts until the new account is verified.
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowEditBankModal(false)}
              className="btn btn-secondary btn-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isUpdatingBank}
              className="btn btn-primary btn-md"
            >
              {isUpdatingBank ? "Saving…" : "Save bank details"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
