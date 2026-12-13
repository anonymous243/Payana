"use client";

import { ShieldCheckIcon, CheckCircle2Icon, CloseIcon, FileTextIcon, ExternalLinkIcon, AlertTriangleIcon } from "@/components/icons";
import { DEFAULT_KYC_DOC_RULES } from "@/lib/settings/types";
import { KYC_DOC_FORMATS } from "@/lib/kyc/docNumbers";
import { useDashboard } from "../_lib/context";

export function KycTab() {
  const {
    hostProfile,
    isUploadingKyc,
    kycUploadProgress,
    kycUploadError,
    setKycUploadError,
    selectedKycDocType,
    setSelectedKycDocType,
    docNumberInput,
    setDocNumberInput,
    kycDocRules,
    panInput,
    setPanInput,
    isSavingPan,
    bankDetails,
    handleUploadKycFile,
    handleRemoveKycDoc,
    handleSavePan,
  } = useDashboard();

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Clearance Banner */}
      <div className={`p-6 sm:p-7 rounded-3xl border shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4 ${
        hostProfile?.adminApproved
          ? "bg-gradient-to-r from-brand to-brand-hover text-white border-brand"
          : (hostProfile?.kycDocuments?.length || 0) > 0
          ? "bg-amber-50/70 border-amber-200 text-[#78350f]"
          : "bg-rose-50/70 border-rose-200 text-[#881337]"
      }`}>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon className={`w-5 h-5 ${hostProfile?.adminApproved ? "text-[#4ade80]" : (hostProfile?.kycDocuments?.length || 0) > 0 ? "text-amber-600" : "text-rose-600"}`} />
            <span className={`text-2xs font-bold uppercase tracking-wider ${hostProfile?.adminApproved ? "text-accent-soft" : "text-current"}`}>
              Host Compliance &amp; Payout Clearance
            </span>
          </div>
          <h2 className={`text-xl sm:text-2xl font-serif font-bold ${hostProfile?.adminApproved ? "text-white" : "text-inherit"}`}>
            {hostProfile?.adminApproved
              ? "✓ KYC approved"
              : hostProfile?.kycStatus === "REJECTED"
              ? "Please update your documents"
              : (hostProfile?.kycDocuments?.length || 0) > 0
              ? "Documents under review by Payana"
              : "Identity & property documents required"}
          </h2>
          <p className={`text-xs ${hostProfile?.adminApproved ? "text-white/80" : "text-current/80"} max-w-2xl`}>
            {hostProfile?.adminApproved
              ? `Your identity and property documents are approved.${hostProfile?.bankVerified ? "" : " Your bank account still needs to be verified before payouts."} Payouts become eligible 24 hours after you mark a guest as checked in.`
              : hostProfile?.kycStatus === "REJECTED"
              ? `Our team could not approve your documents: ${hostProfile?.kycRejectionReason || "please contact support@payana.in"}. Upload corrected documents below and they will be reviewed again.`
              : (hostProfile?.kycDocuments?.length || 0) > 0
              ? "Our team is checking your documents. We will update this page once they are reviewed."
              : "Upload a government ID and your property ownership or lease document. We need these before you can be paid."}
          </p>
        </div>

        <div className="shrink-0 flex items-center gap-2">
          <span className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
            hostProfile?.adminApproved
              ? "bg-[#10b981]/20 border-[#10b981] text-[#4ade80]"
              : (hostProfile?.kycDocuments?.length || 0) > 0
              ? "bg-amber-100 border-amber-300 text-amber-800"
              : "bg-rose-100 border-rose-300 text-rose-800"
          }`}>
            {hostProfile?.adminApproved
              ? "Approved"
              : (hostProfile?.kycDocuments?.length || 0) > 0
              ? "Under review"
              : "Documents needed"}
          </span>
        </div>
      </div>

      {/* 4-Step Verification Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Step 1: Mobile & Email */}
        <div className="card p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-2xs font-bold text-subtle uppercase">Step 1</span>
            <span className="px-2 py-0.5 rounded-full bg-success-wash text-success text-2xs font-bold">
              ✓ Verified
            </span>
          </div>
          <div className="font-bold text-sm text-brand">Host Mobile &amp; Email</div>
          <p className="text-2xs text-muted">
            Confirmed when you signed in with a one-time code.
          </p>
        </div>

        {/* Step 2: Bank Disbursal */}
        <div className="card p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-2xs font-bold text-subtle uppercase">Step 2</span>
            <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
              hostProfile?.bankVerified
                ? "bg-success-wash text-success"
                : "bg-accent-wash text-accent-ink"
            }`}>
              {hostProfile?.bankVerified ? "✓ Verified" : "Not verified yet"}
            </span>
          </div>
          <div className="font-bold text-sm text-brand">Bank Account &amp; IFSC</div>
          <p className="text-2xs text-muted">
            {bankDetails.accountNumber} · {bankDetails.ifsc}
          </p>
        </div>

        {/* Step 3: Income Tax PAN */}
        <div className="card p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-2xs font-bold text-subtle uppercase">Step 3</span>
            <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
              hostProfile?.panLast4 || bankDetails.pan
                ? "bg-success-wash text-success"
                : "bg-danger-wash text-danger"
            }`}>
              {hostProfile?.panLast4 || bankDetails.pan ? "✓ Linked" : "PAN Required"}
            </span>
          </div>
          <div className="font-bold text-sm text-brand">PAN</div>
          <p className="text-2xs text-muted font-mono">
            {hostProfile?.panMasked || bankDetails.pan || "Not linked"}
          </p>
        </div>

        {/* Step 4: Documents Uploaded */}
        <div className="card p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-2xs font-bold text-subtle uppercase">Step 4</span>
            <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
              hostProfile?.adminApproved
                ? "bg-success-wash text-success"
                : (hostProfile?.kycDocuments?.length || 0) > 0
                ? "bg-accent-wash text-accent-ink"
                : "bg-danger-wash text-danger"
            }`}>
              {hostProfile?.adminApproved
                ? "✓ Approved"
                : (hostProfile?.kycDocuments?.length || 0) > 0
                ? `${hostProfile.kycDocuments.length} Uploaded`
                : "Upload Needed"}
            </span>
          </div>
          <div className="font-bold text-sm text-brand">Government ID &amp; Deed</div>
          <p className="text-2xs text-muted">
            Aadhaar, Passport, Title Deed, or Electricity Bill.
          </p>
        </div>
      </div>

      {/* Document Upload Widget & PAN Management */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Document Upload Box */}
        <div className="lg:col-span-2 bg-white rounded-3xl p-6 sm:p-7 border border-line shadow-xs space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-sand">
            <div>
              <h3 className="text-lg font-serif font-bold text-brand">
                Upload Compliance Documents
              </h3>
              <p className="text-xs text-subtle mt-0.5">
                Upload government identification and property ownership / lease documents (PDF, JPG, PNG up to 15MB).
              </p>
            </div>
            <span className="p-2 bg-sand-deep rounded-xl text-brand">
              <FileTextIcon className="w-5 h-5" />
            </span>
          </div>

          {/* Document Type Selector (Dynamic from Admin Platform Settings) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-bold text-brand uppercase tracking-wider">
                Select Document Category
              </label>
              <span className="text-2xs text-subtle">
                {kycDocRules.filter((r) => r.enabled).length} Enabled by Admin
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {(kycDocRules.filter((r) => r.enabled).length > 0
                ? kycDocRules.filter((r) => r.enabled)
                : DEFAULT_KYC_DOC_RULES.filter((r) => r.enabled)
              ).map((rule) => (
                <button
                  key={rule.id}
                  type="button"
                  onClick={() => {
                    setSelectedKycDocType(rule.id);
                    setDocNumberInput("");
                    setKycUploadError("");
                  }}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                    selectedKycDocType === rule.id
                      ? "border-brand bg-sand-deep/60 font-bold text-brand"
                      : "border-[#e5ded0] bg-white text-[#556762] hover:bg-sand"
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{rule.label}</span>
                      {rule.required && (
                        <span className="px-1.5 py-0.2 rounded text-2xs font-bold bg-rose-100 text-rose-800 shrink-0">
                          Mandatory
                        </span>
                      )}
                    </div>
                    <span className="text-2xs text-subtle block truncate mt-0.5">{rule.category}</span>
                  </div>
                  {selectedKycDocType === rule.id && (
                    <CheckCircle2Icon className="w-4 h-4 text-brand shrink-0" />
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Statutory Document / Registration Number Input */}
          {(() => {
            const activeRule =
              kycDocRules.find((r) => r.label === selectedKycDocType || r.id === selectedKycDocType) ||
              kycDocRules.find((r) => r.enabled) ||
              kycDocRules[0];
            if (!activeRule || !activeRule.requiresDocNumber) return null;

            return (
              <div className="p-4 rounded-2xl bg-sand border border-line space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-brand flex items-center gap-1.5">
                    <span>{activeRule.docNumberLabel || "Statutory Document Number"}</span>
                    {activeRule.required && <span className="text-rose-600 font-bold">*</span>}
                  </label>
                  {activeRule.docNumberLength && (
                    <span className="text-2xs font-mono font-bold text-subtle px-2 py-0.5 rounded bg-white border border-line">
                      Required: {activeRule.docNumberLength} Characters
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={KYC_DOC_FORMATS[activeRule.id]?.maxInput || activeRule.docNumberLength || 50}
                  value={docNumberInput}
                  onChange={(e) => {
                    setDocNumberInput(e.target.value);
                    setKycUploadError("");
                  }}
                  placeholder={activeRule.docNumberPlaceholder || "Enter identification number before uploading..."}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-line bg-white font-mono text-xs font-bold uppercase text-brand focus:outline-none focus:ring-2 focus:ring-brand"
                />
                <div className="flex items-center justify-between text-2xs text-subtle">
                  <span>
                    {docNumberInput ? `${docNumberInput.replace(/[\s-]/g, "").length} entered` : "Number required before upload"}
                    {activeRule.docNumberLength ? ` / ${activeRule.docNumberLength}` : ""}
                  </span>
                  <span className="text-2xs text-emerald-700 font-semibold">
                    Only the last digits are shown
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Upload Area */}
          <div className="p-6 rounded-2xl border-2 border-dashed border-[#c5bba8] bg-sand hover:bg-[#f7f3ec] transition-colors text-center space-y-3 relative">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              disabled={isUploadingKyc}
              onChange={handleUploadKycFile}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
              title="Choose a KYC document"
            />
            <div className="w-12 h-12 rounded-2xl bg-brand text-white flex items-center justify-center mx-auto shadow-xs">
              <FileTextIcon className="w-6 h-6" />
            </div>
            <div>
              <span className="font-bold text-sm text-brand block">
                {isUploadingKyc ? "Uploading Document..." : `Click to Upload ${(kycDocRules.find((r) => r.id === selectedKycDocType || r.label === selectedKycDocType) || { label: "Document" }).label}`}
              </span>
              <span className="text-xs text-subtle mt-1 block">
                PDF, JPG or PNG, up to 15MB · stored privately
              </span>
            </div>
            <button
              type="button"
              disabled={isUploadingKyc}
              className="btn btn-primary btn-sm pointer-events-none"
            >
              {isUploadingKyc ? "Processing File..." : "+ Select File from Device"}
            </button>
          </div>

          {/* Progress / Error */}
          {isUploadingKyc && (
            <div className="p-3.5 bg-[#f0f9f5] border border-[#a7f3d0] rounded-xl flex items-center gap-3 text-xs text-success">
              <div className="w-4 h-4 border-2 border-success border-t-transparent rounded-full animate-spin shrink-0" />
              <span>{kycUploadProgress}</span>
            </div>
          )}
          {kycUploadError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
              <AlertTriangleIcon className="w-4 h-4 shrink-0" />
              <span>{kycUploadError}</span>
            </div>
          )}
        </div>

        {/* Right Col: Tax PAN & Security Box */}
        <div className="space-y-6">
          {/* Income Tax PAN Box */}
          <div className="bg-white rounded-3xl p-6 border border-line shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-sand">
              <h4 className="font-serif font-bold text-base text-brand">
                Income Tax PAN
              </h4>
            </div>

            <div className="p-4 rounded-2xl bg-sand border border-line space-y-1 text-xs">
              <span className="text-subtle block">Linked PAN Number</span>
              <div className="font-mono text-base font-bold text-brand">
                {hostProfile?.panMasked || bankDetails.pan || "Not yet submitted"}
              </div>
            </div>

            {/* Form to update PAN */}
            <form onSubmit={handleSavePan} className="space-y-2 text-xs">
              <label className="block text-2xs font-bold text-brand">
                Update 10-Character PAN:
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={10}
                  placeholder="e.g. ABCDE1234F"
                  value={panInput}
                  onChange={(e) => setPanInput(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-line bg-sand font-mono font-bold uppercase text-brand focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isSavingPan || panInput.length !== 10}
                  className="btn btn-primary btn-sm"
                >
                  {isSavingPan ? "Saving..." : "Save PAN"}
                </button>
              </div>
            </form>
          </div>

          {/* DPDP Act & Privacy Card */}
          <div className="bg-[#f0f9f5] rounded-3xl p-6 border border-[#c6e8dc] text-xs space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheckIcon className="w-5 h-5 text-success" />
              <strong className="text-brand font-bold">
                How we handle your documents
              </strong>
            </div>
            <p className="text-[#2c5348] text-2xs leading-relaxed">
              Your documents are stored in private storage that only the Payana verification team can open. They are used to verify you and for tax records, and are not shown to guests.
            </p>
          </div>
        </div>
      </div>

      {/* Uploaded Documents Vault Table */}
      <div className="bg-white rounded-3xl p-6 sm:p-7 border border-line shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-sand">
          <div>
            <h3 className="text-lg font-serif font-bold text-brand">
              Uploaded Compliance Vault ({hostProfile?.kycDocuments?.length || 0} Files)
            </h3>
            <p className="text-xs text-subtle mt-0.5">
              Immutable log of verification evidence submitted for your partner profile.
            </p>
          </div>
        </div>

        {hostProfile?.kycDocuments && hostProfile.kycDocuments.length > 0 ? (
          <div className="divide-y divide-sand">
            {hostProfile.kycDocuments.map((doc: any, idx: number) => {
              const docUrl = typeof doc === "string" ? doc : doc.url;
              const docName = typeof doc === "string" ? `Document #${idx + 1}` : (doc.name || `Document #${idx + 1}`);
              const docType = typeof doc === "string" ? "Verification Proof" : (doc.type || "Document");
              const docDate = typeof doc === "object" && doc.uploadedAt ? new Date(doc.uploadedAt).toLocaleDateString("en-IN") : "Active";
              const docSize = typeof doc === "object" && doc.size ? `${(doc.size / (1024 * 1024)).toFixed(2)} MB` : null;

              return (
                <div
                  key={idx}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-sand-deep text-brand flex items-center justify-center shrink-0">
                      <FileTextIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-brand truncate">{docName}</strong>
                        <span className="px-2 py-0.5 rounded-full bg-sand-deep text-subtle text-2xs font-semibold shrink-0">
                          {docType}
                        </span>
                        {(doc.docNumberMasked || doc.docNumber) && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 font-mono text-2xs font-bold border border-emerald-200 shrink-0">
                            ID: {doc.docNumberMasked || doc.docNumber}
                          </span>
                        )}
                      </div>
                      <span className="text-2xs text-subtle block mt-0.5">
                        Uploaded {docDate} {docSize ? `· ${docSize}` : ""}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                    <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
                      hostProfile?.adminApproved
                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        : "bg-amber-50 text-amber-800 border border-amber-200"
                    }`}>
                      {hostProfile?.adminApproved ? "✓ Verified" : "Under Review"}
                    </span>
                    <a
                      href={docUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-secondary btn-sm flex items-center gap-1.5"
                    >
                      <span>Inspect</span>
                      <ExternalLinkIcon className="w-3 h-3" />
                    </a>
                    <button
                      type="button"
                      onClick={() => handleRemoveKycDoc(idx)}
                      className="p-1.5 rounded-xl text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                      title="Remove document"
                    >
                      <CloseIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-8 text-center bg-sand rounded-2xl border border-dashed border-line space-y-2">
            <div className="w-10 h-10 rounded-2xl bg-brand/10 text-brand flex items-center justify-center mx-auto">
              <FileTextIcon className="w-5 h-5" />
            </div>
            <strong className="text-sm text-brand block">No KYC documents uploaded yet</strong>
            <p className="text-xs text-subtle max-w-sm mx-auto">
              Please upload your Aadhaar/Passport and property title deed above to unlock direct bank settlements.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
