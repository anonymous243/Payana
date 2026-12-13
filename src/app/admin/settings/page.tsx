"use client";

import React, { useState, useEffect } from "react";
import {
  SettingsIcon,
  ShieldCheckIcon,
  FileTextIcon,
  CheckCircle2Icon,
  AlertTriangleIcon,
  SparklesIcon,
  KeyIcon,
  ClockIcon,
  CloseIcon,
  SlidersIcon,
} from "@/components/icons";
import { PlatformSettings, DEFAULT_KYC_DOC_RULES } from "@/lib/settings/types";
import { MaintenanceModeCard } from "@/components/admin/MaintenanceModeCard";

interface GstSlabItem {
  id: string;
  slab_name: string;
  min_paise: number;
  max_paise: number | null;
  rate_bps: number;
  itc_allowed: boolean;
  confirmed_by_ca: boolean;
  ca_reference?: {
    ca_name: string;
    confirmation_date: string;
    document_reference: string;
  } | null;
}

interface CancellationPolicyItem {
  id: string;
  name: string;
  display_name: string;
  description: string;
  is_default: boolean;
  active: boolean;
  tiers: Array<{
    id?: string;
    cutoff_hours: number;
    refund_room_rate_bps: number;
    refund_cleaning_fee: boolean;
    refund_platform_fee: boolean;
    guest_explanation: string;
    tier_order: number;
  }>;
}

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState<PlatformSettings>({
    hostFeeRate: 4,
    guestFeeRate: 5,
    gstRate: 18,
    escrowWindowHours: 24,
    broadcastActive: false,
    broadcastSeverity: "info",
    broadcastMessage:
      "",
    corporateDebitAccount: "",
    corporateBankIfsc: "",
    supportPhone: "",
    supportEmail: "support@payana.in",
    updatedAt: new Date().toISOString(),
    updatedBy: "admin@payana.in",
    prices_include_gst: false,
    cleaning_fee_in_gst_tariff: false,
    discounts_affect_gst_slab: false,
    platform_fee_gst_rate_bps: 1800,
    tds_194o_rate_bps: null,
    gst_tcs_rate_bps: null,
    tax_settings_confirmed_by_ca: false,
    tax_settings_ca_reference: null,
    kyc_doc_rules: DEFAULT_KYC_DOC_RULES,
  });

  // GST Slabs & CA State
  const [slabs, setSlabs] = useState<GstSlabItem[]>([]);
  const [hasUnconfirmedSlabs, setHasUnconfirmedSlabs] = useState(false);
  const [showSlabsModal, setShowSlabsModal] = useState(false);
  const [showCaConfirmModal, setShowCaConfirmModal] = useState(false);

  // Slabs Draft Editor State
  const [slabsDraft, setSlabsDraft] = useState<
    Array<{
      slab_name: string;
      min_inr: number;
      max_inr: number | null;
      rate_bps: number;
      itc_allowed: boolean;
    }>
  >([]);

  // CA Confirmation Form State
  const [caName, setCaName] = useState("");
  const [caDate, setCaDate] = useState(new Date().toISOString().split("T")[0]);
  const [caDocRef, setCaDocRef] = useState("");
  const [stepUpCode, setStepUpCode] = useState("");
  const [isSubmittingCa, setIsSubmittingCa] = useState(false);
  const [isSubmittingSlabs, setIsSubmittingSlabs] = useState(false);

  // Cancellation Policies & Tiers State (Piece C2a)
  const [policies, setPolicies] = useState<CancellationPolicyItem[]>([]);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [selectedPolicyDraft, setSelectedPolicyDraft] = useState<CancellationPolicyItem | null>(null);
  const [policyStepUpCode, setPolicyStepUpCode] = useState("");
  const [isSubmittingPolicy, setIsSubmittingPolicy] = useState(false);
  const [policyValidationErr, setPolicyValidationErr] = useState<string | null>(null);

  const [, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "info" } | null>(null);

  const showToast = (message: string, type: "success" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  };

  const loadAll = async () => {
    try {
      const [resSettings, resSlabs, resPolicies] = await Promise.all([
        fetch("/api/admin/settings"),
        fetch("/api/admin/tax/slabs"),
        fetch("/api/admin/cancellation-policies"),
      ]);

      const dataSettings = await resSettings.json();
      if (dataSettings.settings) {
        setSettings(dataSettings.settings);
      }

      const dataSlabs = await resSlabs.json();
      if (dataSlabs.activeSlabs) {
        setSlabs(dataSlabs.activeSlabs);
        setHasUnconfirmedSlabs(dataSlabs.hasUnconfirmedSlabs);
      }

      const dataPolicies = await resPolicies.json();
      if (dataPolicies.policies && Array.isArray(dataPolicies.policies)) {
        setPolicies(dataPolicies.policies);
      }
    } catch (err) {
      console.error("Failed to load settings or tax slabs:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveSettings = async () => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save settings");

      setSettings(data.settings);
      showToast("✓ Platform parameters & tax rules updated successfully!");
      // Reload slabs to check if unconfirmed status was reset
      await loadAll();
    } catch (err: any) {
      showToast(`Error: ${err.message}`, "info");
    } finally {
      setIsSaving(false);
    }
  };

  const openSlabsEditor = () => {
    // Populate draft from current slabs
    const draft = slabs.map((s) => ({
      slab_name: s.slab_name,
      min_inr: Math.round(s.min_paise / 100),
      max_inr: s.max_paise !== null ? Math.round(s.max_paise / 100) : null,
      rate_bps: s.rate_bps,
      itc_allowed: s.itc_allowed,
    }));
    setSlabsDraft(
      draft.length > 0
        ? draft
        : [
            { slab_name: "Exempt / Nil Rated", min_inr: 0, max_inr: 1000, rate_bps: 0, itc_allowed: false },
            { slab_name: "Economy Homestays", min_inr: 1001, max_inr: 7500, rate_bps: 500, itc_allowed: false },
            { slab_name: "Luxury Villas & Resorts", min_inr: 7501, max_inr: null, rate_bps: 1800, itc_allowed: true },
          ]
    );
    setShowSlabsModal(true);
  };

  const handlePublishSlabs = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingSlabs(true);

    try {
      // Validate continuity
      if (slabsDraft.length === 0) throw new Error("At least one GST slab is required.");
      if (slabsDraft[0].min_inr !== 0) throw new Error("First slab must start at ₹0.");
      const last = slabsDraft[slabsDraft.length - 1];
      if (last.max_inr !== null) throw new Error("Final slab must be unbounded (Max = Infinity).");

      for (let i = 0; i < slabsDraft.length - 1; i++) {
        const curr = slabsDraft[i];
        const next = slabsDraft[i + 1];
        if (curr.max_inr === null) throw new Error(`Intermediate slab '${curr.slab_name}' cannot be unbounded.`);
        if (next.min_inr !== curr.max_inr + 1) {
          throw new Error(
            `Gap/overlap detected between '${curr.slab_name}' (up to ₹${curr.max_inr}) and '${next.slab_name}' (starts at ₹${next.min_inr}). Next slab must start at ₹${curr.max_inr + 1}.`
          );
        }
      }

      // Format payload in paise
      const payloadSlabs = slabsDraft.map((s) => ({
        slab_name: s.slab_name,
        min_paise: s.min_inr * 100,
        max_paise: s.max_inr !== null ? s.max_inr * 100 : null,
        rate_bps: Number(s.rate_bps),
        itc_allowed: Boolean(s.itc_allowed),
      }));

      const res = await fetch("/api/admin/tax/slabs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slabs: payloadSlabs }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to publish new slab version.");

      setShowSlabsModal(false);
      showToast("✓ New GST slab version published. Status reset to unconfirmed pending CA review.");
      await loadAll();
    } catch (err: any) {
      showToast(`Slab Error: ${err.message}`, "info");
    } finally {
      setIsSubmittingSlabs(false);
    }
  };

  const handleCaConfirmationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingCa(true);

    try {
      if (!caName || !caDate || !caDocRef) {
        throw new Error("CA Name, Date, and Audit Reference Document are mandatory.");
      }
      if (!stepUpCode || stepUpCode.length < 6) {
        throw new Error("6-digit TOTP step-up authentication code is required.");
      }

      // 1. Step-up Re-authentication
      const stepUpRes = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: stepUpCode, passkey: stepUpCode }),
      });
      const stepUpData = await stepUpRes.json();
      if (!stepUpRes.ok) {
        throw new Error(stepUpData.error || "Step-up TOTP verification failed.");
      }

      // 2. Submit CA confirmation to PUT /api/admin/tax/slabs
      const confirmRes = await fetch("/api/admin/tax/slabs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ca_name: caName,
          confirmation_date: caDate,
          document_reference: caDocRef,
        }),
      });

      const confirmData = await confirmRes.json();
      if (!confirmRes.ok) {
        throw new Error(confirmData.error || "Failed to confirm GST slabs and tax settings.");
      }

      setShowCaConfirmModal(false);
      setStepUpCode("");
      showToast("✓ GST Slabs and Tax Settings successfully confirmed by CA! Live-key gate unlocked.");
      await loadAll();
    } catch (err: any) {
      showToast(`CA Confirmation Error: ${err.message}`, "info");
    } finally {
      setIsSubmittingCa(false);
    }
  };

  const openPolicyEditor = (policy: CancellationPolicyItem) => {
    setSelectedPolicyDraft(JSON.parse(JSON.stringify(policy)));
    setPolicyValidationErr(null);
    setPolicyStepUpCode("");
    setShowPolicyModal(true);
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPolicyDraft) return;

    setIsSubmittingPolicy(true);
    setPolicyValidationErr(null);

    try {
      const draft = selectedPolicyDraft;
      if (!draft.display_name?.trim()) throw new Error("Policy display name is required.");
      if (!draft.description?.trim()) throw new Error("Policy description is required.");
      if (!draft.tiers || draft.tiers.length === 0) throw new Error("At least one tier is required.");

      // Check tier ordering
      const sorted = [...draft.tiers].sort((a, b) => b.cutoff_hours - a.cutoff_hours);
      for (let i = 0; i < sorted.length - 1; i++) {
        if (sorted[i].cutoff_hours <= sorted[i + 1].cutoff_hours) {
          throw new Error(`Tiers must have strictly descending cutoff hours (${sorted[i].cutoff_hours}h <= ${sorted[i + 1].cutoff_hours}h).`);
        }
      }
      if (sorted[sorted.length - 1].cutoff_hours !== 0) {
        throw new Error(`The final tier must have exactly 0 cutoff hours (effective up to check-in). Found ${sorted[sorted.length - 1].cutoff_hours}h.`);
      }

      for (const t of draft.tiers) {
        if (t.refund_room_rate_bps < 0 || t.refund_room_rate_bps > 10000) {
          throw new Error("Refund room rate must be between 0% and 100%.");
        }
        if (!t.guest_explanation?.trim()) {
          throw new Error("Guest explanation text is required for every tier.");
        }
      }

      if (!policyStepUpCode || policyStepUpCode.length < 6) {
        throw new Error("6-digit TOTP step-up authentication code is required to alter cancellation policies.");
      }

      // 1. Step-up Re-authentication
      const stepUpRes = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: policyStepUpCode, passkey: policyStepUpCode }),
      });
      const stepUpData = await stepUpRes.json();
      if (!stepUpRes.ok) {
        throw new Error(stepUpData.error || "Step-up TOTP verification failed.");
      }

      // 2. Save policy & tiers
      const saveRes = await fetch("/api/admin/cancellation-policies", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: draft.id,
          name: draft.name,
          displayName: draft.display_name,
          description: draft.description,
          isDefault: draft.is_default,
          tiers: sorted,
        }),
      });

      const saveData = await saveRes.json();
      if (!saveRes.ok) {
        throw new Error(saveData.error || "Failed to update cancellation policy.");
      }

      setShowPolicyModal(false);
      setPolicyStepUpCode("");
      showToast(`✓ Cancellation policy '${draft.display_name}' updated successfully!`);
      await loadAll();
    } catch (err: any) {
      setPolicyValidationErr(err.message);
      showToast(`Policy Save Error: ${err.message}`, "info");
    } finally {
      setIsSubmittingPolicy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* TOAST NOTIFICATION */}
      {toast && (
        <div className="fixed top-14 right-6 z-50 bg-brand border border-emerald-500 text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2 text-xs font-semibold animate-bounce">
          <CheckCircle2Icon className="w-4 h-4 text-emerald-400" />
          <span>{toast.message}</span>
        </div>
      )}

      {/* HEADER */}
      <div className="bg-white p-6 rounded-2xl border border-line shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif font-bold text-brand flex items-center gap-2.5">
            <SettingsIcon className="w-6 h-6 text-emerald-700" />
            Platform Settings &amp; Rules
          </h1>
          <p className="text-xs text-brand/60 mt-1">
            Configure statutory GST slabs, CA compliance, withholding taxes, platform commission, and operational parameters.
          </p>
        </div>

        <button
          disabled={isSaving}
          onClick={handleSaveSettings}
          className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          <CheckCircle2Icon className="w-4 h-4" />
          <span>{isSaving ? "Saving..." : "Save All Changes"}</span>
        </button>
      </div>

      {/* MAINTENANCE MODE (pause new bookings) — own route, step-up + audit */}
      <MaintenanceModeCard onToast={(msg) => showToast(msg)} />

      {/* ========================================================================= */}
      {/* PIECE C1: GST SLABS & STATUTORY CA TAX GOVERNANCE */}
      {/* ========================================================================= */}
      <div className="bg-white p-6 rounded-2xl border border-line shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line pb-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheckIcon className="w-5 h-5 text-emerald-700" />
              <h2 className="text-base font-bold text-brand">
                GST Slabs &amp; Statutory Tax Configuration (Piece C1)
              </h2>
            </div>
            <p className="text-xs text-brand/60 mt-1">
              Accommodation tariff brackets versioned by <code className="font-mono text-emerald-800">effective_from</code>.
              Live payments (<code className="font-mono text-xs">rzp_live_*</code>) remain blocked until confirmed by a Chartered Accountant.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={openSlabsEditor}
              className="px-3.5 py-2 bg-sand hover:bg-[#EFECE6] border border-line text-brand rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersIcon className="w-3.5 h-3.5 text-emerald-700" />
              <span>Edit Slabs (Publish Version)</span>
            </button>

            <button
              onClick={() => setShowCaConfirmModal(true)}
              className="px-3.5 py-2 bg-brand hover:bg-[#153e35] text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <KeyIcon className="w-3.5 h-3.5 text-amber-400" />
              <span>Confirm as CA (Step-Up MFA)</span>
            </button>
          </div>
        </div>

        {/* LIVE-KEY GATE STATUS BANNER */}
        {hasUnconfirmedSlabs || !settings.tax_settings_confirmed_by_ca ? (
          <div className="p-4 bg-amber-50/80 border border-amber-200 rounded-xl flex items-start gap-3 text-xs">
            <AlertTriangleIcon className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold text-amber-900 block">
                ⚠️ Live Payment Gateway Gate: LOCKED
              </span>
              <p className="text-amber-800">
                Live Razorpay credentials (<code className="font-mono">rzp_live_*</code>) are strictly refused at checkout and startup
                because active slabs or tax settings have not been confirmed by a Chartered Accountant. Any slab version edit
                or tax parameter modification automatically resets confirmation to unconfirmed.
              </p>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-emerald-50/80 border border-emerald-200 rounded-xl flex items-start gap-3 text-xs">
            <CheckCircle2Icon className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold text-emerald-900 block">
                ✓ Live Payment Gateway Gate: UNLOCKED &amp; CA-CONFIRMED
              </span>
              <p className="text-emerald-800">
                Active GST slabs and tax parameters have been legally signed off by{" "}
                <span className="font-bold">{settings.tax_settings_ca_reference?.ca_name}</span> on{" "}
                <span className="font-mono">{settings.tax_settings_ca_reference?.confirmation_date}</span>{" "}
                (Doc Ref: <span className="font-mono font-bold">{settings.tax_settings_ca_reference?.document_reference}</span>).
              </p>
            </div>
          </div>
        )}

        {/* ACTIVE SLABS TABLE */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border border-line rounded-xl overflow-hidden">
            <thead className="bg-sand text-brand font-bold border-b border-line">
              <tr>
                <th className="p-3">Slab Name</th>
                <th className="p-3">Tariff Range (Per Night)</th>
                <th className="p-3">GST Rate</th>
                <th className="p-3">Input Tax Credit (ITC)</th>
                <th className="p-3">CA Sign-off Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {slabs.map((slab) => (
                <tr key={slab.id} className="hover:bg-slate-50/50">
                  <td className="p-3 font-bold text-brand">{slab.slab_name}</td>
                  <td className="p-3 font-mono">
                    ₹{(slab.min_paise / 100).toLocaleString("en-IN")} —{" "}
                    {slab.max_paise !== null ? `₹${(slab.max_paise / 100).toLocaleString("en-IN")}` : "Unbounded (∞)"}
                  </td>
                  <td className="p-3 font-mono font-bold text-emerald-800">
                    {(slab.rate_bps / 100).toFixed(1)}% ({slab.rate_bps} bps)
                  </td>
                  <td className="p-3">
                    {slab.itc_allowed ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                        ITC Allowed
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-600 border border-gray-200">
                        No ITC
                      </span>
                    )}
                  </td>
                  <td className="p-3">
                    {slab.confirmed_by_ca && slab.ca_reference?.document_reference ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1 w-fit">
                        <CheckCircle2Icon className="w-3 h-3 text-emerald-600" />
                        <span>Confirmed ({slab.ca_reference.document_reference})</span>
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1 w-fit">
                        <ClockIcon className="w-3 h-3 text-amber-600" />
                        <span>Unconfirmed</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* STATUTORY TAX SETTINGS & WITHHOLDING RULES */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          {/* Prices Include GST */}
          <div className="p-4 bg-sand rounded-xl border border-line space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-brand text-xs">Room Prices Include GST</label>
              <input
                type="checkbox"
                checked={Boolean(settings.prices_include_gst)}
                onChange={(e) => setSettings({ ...settings, prices_include_gst: e.target.checked })}
                className="w-4 h-4 text-emerald-600 rounded border-gray-300 cursor-pointer"
              />
            </div>
            <p className="text-[11px] text-brand/60">
              {settings.prices_include_gst
                ? "Inclusive: Sticker room price includes GST (taxable base back-calculated with zero line-item drift)."
                : "Exclusive (Default): GST is added on top of the nightly accommodation tariff."}
            </p>
          </div>

          {/* Cleaning Fee Counts Toward Tariff */}
          <div className="p-4 bg-sand rounded-xl border border-line space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-brand text-xs">
                Cleaning Fee in Tariff Slab <span className="text-[10px] text-amber-700 font-bold">TODO(CA)</span>
              </label>
              <input
                type="checkbox"
                checked={Boolean(settings.cleaning_fee_in_gst_tariff)}
                onChange={(e) => setSettings({ ...settings, cleaning_fee_in_gst_tariff: e.target.checked })}
                className="w-4 h-4 text-emerald-600 rounded border-gray-300 cursor-pointer"
              />
            </div>
            <p className="text-[11px] text-brand/60">
              Default is <span className="font-bold">false</span> (room tariff per day alone determines the GST slab bracket TODO(CA)).
              If enabled, cleaning fee is bundled into the daily tariff.
            </p>
          </div>

          {/* Discounts Affect GST Slab */}
          <div className="p-4 bg-sand rounded-xl border border-line space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-brand text-xs">
                Discounts Affect Slab <span className="text-[10px] text-amber-700 font-bold">TODO(CA)</span>
              </label>
              <input
                type="checkbox"
                checked={Boolean(settings.discounts_affect_gst_slab)}
                onChange={(e) => setSettings({ ...settings, discounts_affect_gst_slab: e.target.checked })}
                className="w-4 h-4 text-emerald-600 rounded border-gray-300 cursor-pointer"
              />
            </div>
            <p className="text-[11px] text-brand/60">
              Default is <span className="font-bold">false</span> (tariff before discounts decides the slab rate).
              Consult CA if coupons can push stays into lower tax brackets.
            </p>
          </div>

          {/* TDS 194-O */}
          <div className="p-4 bg-sand rounded-xl border border-line space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-brand text-xs">
                E-Commerce TDS Rate (bps) <span className="text-[10px] text-amber-700 font-bold">TODO(CA)</span>
              </label>
              <span className="font-mono text-xs font-bold text-emerald-800">
                {typeof settings.tds_194o_rate_bps === "number"
                  ? `${settings.tds_194o_rate_bps} bps (${settings.tds_194o_rate_bps / 100}%)`
                  : "Not configured, ask CA"}
              </span>
            </div>
            <input
              type="number"
              placeholder="Leave blank if unset"
              value={settings.tds_194o_rate_bps ?? ""}
              onChange={(e) => {
                const val = e.target.value.trim();
                setSettings({ ...settings, tds_194o_rate_bps: val === "" ? null : parseInt(val, 10) || 0 });
              }}
              className="w-full p-2 bg-white rounded-lg border border-line font-mono text-xs text-brand"
            />
            <p className="text-[11px] text-brand/60">
              Zero deductions computed while unset. Must be entered and CA-confirmed with reference.
            </p>
          </div>

          {/* GST TCS */}
          <div className="p-4 bg-sand rounded-xl border border-line space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-brand text-xs">
                E-Commerce GST TCS Rate (bps) <span className="text-[10px] text-amber-700 font-bold">TODO(CA)</span>
              </label>
              <span className="font-mono text-xs font-bold text-emerald-800">
                {typeof settings.gst_tcs_rate_bps === "number"
                  ? `${settings.gst_tcs_rate_bps} bps (${settings.gst_tcs_rate_bps / 100}%)`
                  : "Not configured, ask CA"}
              </span>
            </div>
            <input
              type="number"
              placeholder="Leave blank if unset"
              value={settings.gst_tcs_rate_bps ?? ""}
              onChange={(e) => {
                const val = e.target.value.trim();
                setSettings({ ...settings, gst_tcs_rate_bps: val === "" ? null : parseInt(val, 10) || 0 });
              }}
              className="w-full p-2 bg-white rounded-lg border border-line font-mono text-xs text-brand"
            />
            <p className="text-[11px] text-brand/60">
              Zero deductions computed while unset. Must be entered and CA-confirmed with reference.
            </p>
          </div>

          {/* Platform Fee GST */}
          <div className="p-4 bg-sand rounded-xl border border-line space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-brand text-xs">Platform Fee GST Rate (bps)</label>
              <span className="font-mono text-xs font-bold text-emerald-800">
                {settings.platform_fee_gst_rate_bps || 1800} bps (18%)
              </span>
            </div>
            <input
              type="number"
              value={settings.platform_fee_gst_rate_bps || 1800}
              onChange={(e) => setSettings({ ...settings, platform_fee_gst_rate_bps: parseInt(e.target.value, 10) || 1800 })}
              className="w-full p-2 bg-white rounded-lg border border-line font-mono text-xs text-brand"
            />
            <p className="text-[11px] text-brand/60">
              Statutory 18% GST applied to platform service commissions.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* COMMERCIAL COMMISSIONS */}
        <div className="bg-white p-6 rounded-2xl border border-line shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-brand flex items-center gap-2">
              <ShieldCheckIcon className="w-5 h-5 text-emerald-600" />
              Platform Fees &amp; Commission
            </h2>
            <span className="text-[10px] font-mono bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded border border-emerald-200">
              Low Fees
            </span>
          </div>
          <p className="text-xs text-brand/60">
            Payana offers low 4% host fees compared to standard competitor 15–20% charges.
          </p>

          <div className="space-y-4 pt-2 text-xs">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="font-bold text-brand">
                  Host Fee (%)
                </label>
                <span className="font-mono font-bold text-emerald-800">{settings.hostFeeRate}%</span>
              </div>
              <input
                type="number"
                min="0"
                max="25"
                step="0.5"
                value={settings.hostFeeRate}
                onChange={(e) => setSettings({ ...settings, hostFeeRate: parseFloat(e.target.value) || 0 })}
                className="w-full p-2.5 rounded-xl bg-sand border border-line text-xs font-bold text-brand"
              />
              <span className="text-[11px] text-brand/50">Deducted from nightly payout to host.</span>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="font-bold text-brand">
                  Guest Service Fee (%)
                </label>
                <span className="font-mono font-bold text-emerald-800">{settings.guestFeeRate}%</span>
              </div>
              <input
                type="number"
                min="0"
                max="25"
                step="0.5"
                value={settings.guestFeeRate}
                onChange={(e) => setSettings({ ...settings, guestFeeRate: parseFloat(e.target.value) || 0 })}
                className="w-full p-2.5 rounded-xl bg-sand border border-line text-xs font-bold text-brand"
              />
              <span className="text-[11px] text-brand/50">Charged to travelers on top of stay rate.</span>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="font-bold text-brand">
                  Automated Escrow Hold (Hours)
                </label>
                <span className="font-mono font-bold text-emerald-800">{settings.escrowWindowHours} hrs</span>
              </div>
              <input
                type="number"
                min="0"
                max="168"
                step="1"
                value={settings.escrowWindowHours}
                onChange={(e) => setSettings({ ...settings, escrowWindowHours: parseInt(e.target.value) || 24 })}
                className="w-full p-2.5 rounded-xl bg-sand border border-line text-xs font-bold text-brand"
              />
              <span className="text-[11px] text-brand/50">Holding period before funds unlock for host withdrawal.</span>
            </div>
          </div>
        </div>

        {/* EMERGENCY WEBSITE BROADCAST ALERT */}
        <div className="bg-white p-6 rounded-2xl border border-line shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-brand flex items-center gap-2">
              <AlertTriangleIcon className="w-5 h-5 text-amber-600" />
              Emergency Broadcast Alert
            </h2>
            <div className="flex items-center gap-2">
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                settings.broadcastActive ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-500"
              }`}>
                {settings.broadcastActive ? "Active" : "Disabled"}
              </span>
              <input
                type="checkbox"
                checked={settings.broadcastActive}
                onChange={(e) => setSettings({ ...settings, broadcastActive: e.target.checked })}
                className="w-4 h-4 text-emerald-600 rounded border-gray-300 cursor-pointer"
              />
            </div>
          </div>
          <p className="text-xs text-brand/60">
            Show a live banner on the website header for weather alerts, landslides, or urgent updates.
          </p>

          <div className="space-y-3 pt-2 text-xs">
            <div>
              <label className="block font-bold text-brand mb-1">
                Severity Level
              </label>
              <select
                value={settings.broadcastSeverity}
                onChange={(e) => setSettings({ ...settings, broadcastSeverity: e.target.value as any })}
                className="w-full p-2.5 rounded-xl bg-sand border border-line text-xs font-bold text-brand"
              >
                <option value="info">Info (Green - Advisory / Operational update)</option>
                <option value="warning">Warning (Amber - Monsoon weather advisory)</option>
                <option value="urgent">Urgent (Red - Road closures / Natural event)</option>
              </select>
            </div>

            <div>
              <label className="block font-bold text-brand mb-1">
                Broadcast Banner Text
              </label>
              <textarea
                rows={3}
                value={settings.broadcastMessage}
                onChange={(e) => setSettings({ ...settings, broadcastMessage: e.target.value })}
                placeholder="Enter alert text shown to all visitors on payana.in..."
                className="w-full p-3 rounded-xl bg-sand border border-line text-xs font-medium text-brand resize-none"
              />
            </div>

            {/* LIVE PREVIEW BOX */}
            <div className="space-y-1.5 pt-1">
              <span className="text-[11px] font-bold text-brand/70 uppercase tracking-wider">
                Live Visitor Preview:
              </span>
              <div
                className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                  !settings.broadcastActive
                    ? "bg-gray-100 text-gray-500 border-gray-200 opacity-60"
                    : settings.broadcastSeverity === "urgent"
                    ? "bg-rose-50 text-rose-900 border-rose-300"
                    : settings.broadcastSeverity === "warning"
                    ? "bg-amber-50 text-amber-900 border-amber-300"
                    : "bg-brand text-emerald-200 border-emerald-500/40"
                }`}
              >
                <SparklesIcon className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>{settings.broadcastMessage || "No message set."}</span>
              </div>
            </div>
          </div>
        </div>

        {/* HOST KYC COMPLIANCE & REQUIRED DOCUMENT RULES */}
        <div className="bg-white p-6 rounded-2xl border border-line shadow-xs space-y-5 lg:col-span-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-line">
            <div>
              <h2 className="text-base font-bold text-brand flex items-center gap-2">
                <ShieldCheckIcon className="w-5 h-5 text-emerald-700" />
                Host KYC Compliance &amp; Document Rules (DPDP Act 2023)
              </h2>
              <p className="text-xs text-brand/60 mt-0.5">
                Toggle which document categories hosts must upload. When a document requires a statutory registration number (e.g. 12-digit Aadhaar, 10-char PAN), hosts must enter it before uploading.
              </p>
            </div>
            <span className="px-3 py-1 bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold rounded-full w-fit">
              {((settings.kyc_doc_rules || DEFAULT_KYC_DOC_RULES).filter((r) => r.enabled).length)} Active Categories
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(settings.kyc_doc_rules || DEFAULT_KYC_DOC_RULES).map((rule, idx) => (
              <div
                key={rule.id}
                className={`p-4 rounded-xl border transition-all ${
                  rule.enabled
                    ? "bg-sand border-[#DCD3C1] shadow-2xs"
                    : "bg-gray-50/70 border-gray-200 opacity-60"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold text-accent uppercase tracking-wider">
                        {rule.category}
                      </span>
                      {rule.required && rule.enabled && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-100 text-rose-800">
                          Mandatory
                        </span>
                      )}
                    </div>
                    <strong className="text-xs font-bold text-brand block">
                      {rule.label}
                    </strong>
                    <p className="text-[11px] text-subtle leading-relaxed">
                      {rule.description}
                    </p>
                  </div>

                  {/* Master Toggle */}
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => {
                        const updated = [...(settings.kyc_doc_rules || DEFAULT_KYC_DOC_RULES)];
                        updated[idx] = { ...updated[idx], enabled: e.target.checked };
                        setSettings({ ...settings, kyc_doc_rules: updated });
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand"></div>
                  </label>
                </div>

                {rule.enabled && (
                  <div className="mt-3 pt-3 border-t border-line space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-brand font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.required}
                          onChange={(e) => {
                            const updated = [...(settings.kyc_doc_rules || DEFAULT_KYC_DOC_RULES)];
                            updated[idx] = { ...updated[idx], required: e.target.checked };
                            setSettings({ ...settings, kyc_doc_rules: updated });
                          }}
                          className="w-3.5 h-3.5 text-emerald-700 rounded border-gray-300 cursor-pointer"
                        />
                        <span>Mandatory for Host Payouts</span>
                      </label>

                      <label className="flex items-center gap-1.5 text-[11px] text-brand font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.requiresDocNumber}
                          onChange={(e) => {
                            const updated = [...(settings.kyc_doc_rules || DEFAULT_KYC_DOC_RULES)];
                            updated[idx] = { ...updated[idx], requiresDocNumber: e.target.checked };
                            setSettings({ ...settings, kyc_doc_rules: updated });
                          }}
                          className="w-3.5 h-3.5 text-emerald-700 rounded border-gray-300 cursor-pointer"
                        />
                        <span>Require Statutory ID Number</span>
                      </label>
                    </div>

                    {rule.requiresDocNumber && (
                      <div className="p-2.5 bg-white rounded-lg border border-line space-y-1.5 mt-2">
                        <div className="text-[10px] font-bold text-subtle uppercase">
                          Number Label &amp; Format
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="text-[10px] text-subtle">Field Label:</span>
                            <input
                              type="text"
                              value={rule.docNumberLabel}
                              onChange={(e) => {
                                const updated = [...(settings.kyc_doc_rules || DEFAULT_KYC_DOC_RULES)];
                                updated[idx] = { ...updated[idx], docNumberLabel: e.target.value };
                                setSettings({ ...settings, kyc_doc_rules: updated });
                              }}
                              className="w-full p-1.5 bg-sand rounded border border-line text-[11px] font-bold text-brand"
                            />
                          </div>
                          <div>
                            <span className="text-[10px] text-subtle">Expected Digits/Chars:</span>
                            <input
                              type="number"
                              placeholder="Any length"
                              value={rule.docNumberLength || ""}
                              onChange={(e) => {
                                const updated = [...(settings.kyc_doc_rules || DEFAULT_KYC_DOC_RULES)];
                                updated[idx] = {
                                  ...updated[idx],
                                  docNumberLength: e.target.value ? parseInt(e.target.value, 10) : null,
                                };
                                setSettings({ ...settings, kyc_doc_rules: updated });
                              }}
                              className="w-full p-1.5 bg-sand rounded border border-line text-[11px] font-mono font-bold text-brand"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* BANKING & CORPORATE DETAILS */}
        <div className="bg-white p-6 rounded-2xl border border-line shadow-xs space-y-4 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-brand flex items-center gap-2">
              <FileTextIcon className="w-5 h-5 text-emerald-700" />
              Corporate Banking &amp; Support Credentials (ZORVAK Studios LLP)
            </h2>
            <span className="text-[11px] text-brand/50">
              Last modified: {new Date(settings.updatedAt).toLocaleDateString("en-IN")} by {settings.updatedBy}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs pt-1">
            <div className="p-3 bg-sand rounded-xl border border-line space-y-1">
              <div className="text-[10px] text-brand/60 font-bold uppercase">Corporate Debit Account</div>
              <input
                type="text"
                value={settings.corporateDebitAccount}
                onChange={(e) => setSettings({ ...settings, corporateDebitAccount: e.target.value })}
                className="w-full p-2 bg-white rounded-lg border border-line font-mono font-bold text-brand"
              />
            </div>

            <div className="p-3 bg-sand rounded-xl border border-line space-y-1">
              <div className="text-[10px] text-brand/60 font-bold uppercase">Bank IFSC Code</div>
              <input
                type="text"
                value={settings.corporateBankIfsc}
                onChange={(e) => setSettings({ ...settings, corporateBankIfsc: e.target.value.toUpperCase() })}
                className="w-full p-2 bg-white rounded-lg border border-line font-mono font-bold text-brand"
              />
            </div>

            <div className="p-3 bg-sand rounded-xl border border-line space-y-1">
              <div className="text-[10px] text-brand/60 font-bold uppercase">Emergency Support Phone</div>
              <input
                type="text"
                value={settings.supportPhone}
                onChange={(e) => setSettings({ ...settings, supportPhone: e.target.value })}
                className="w-full p-2 bg-white rounded-lg border border-line font-bold text-brand"
              />
            </div>

            <div className="p-3 bg-sand rounded-xl border border-line space-y-1">
              <div className="text-[10px] text-brand/60 font-bold uppercase">Support Email Desk</div>
              <input
                type="email"
                value={settings.supportEmail}
                onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                className="w-full p-2 bg-white rounded-lg border border-line font-bold text-brand"
              />
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* PIECE C2a: CANCELLATION POLICIES & TIERS GOVERNANCE */}
        {/* ========================================================================= */}
        <div className="bg-white p-6 rounded-2xl border border-line shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line pb-4">
            <div>
              <div className="flex items-center gap-2">
                <ClockIcon className="w-5 h-5 text-emerald-700" />
                <h2 className="text-base font-bold text-brand">
                  Cancellation Policies &amp; Tiers (Piece C2a)
                </h2>
              </div>
              <p className="text-xs text-brand/60 mt-1">
                Editable presets with per-tier platform fee and room refund rules. Cutoffs are evaluated in <code className="font-mono text-emerald-800">Asia/Kolkata</code> relative to check-in time.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {policies.map((pol) => (
              <div
                key={pol.id || pol.name}
                className={`p-4 rounded-xl border transition-all flex flex-col justify-between ${
                  pol.is_default
                    ? "border-emerald-500 bg-emerald-50/20 shadow-xs"
                    : "border-line bg-sand/60"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-brand">{pol.display_name}</span>
                      <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800">
                        {pol.name}
                      </span>
                    </div>
                    {pol.is_default && (
                      <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-700 text-white tracking-wider">
                        Default
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-brand/70 leading-relaxed">{pol.description}</p>

                  <div className="space-y-1.5 pt-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-brand/60 block">
                      Configured Tiers ({pol.tiers.length})
                    </span>
                    <div className="space-y-1 text-xs">
                      {pol.tiers.map((t, idx) => (
                        <div
                          key={idx}
                          className="p-2 rounded-lg bg-white border border-line flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between font-mono text-[11px]">
                            <span className="font-bold text-emerald-900">
                              ≥ {t.cutoff_hours}h before check-in
                            </span>
                            <span className="font-bold text-slate-700">
                              {t.refund_room_rate_bps / 100}% room
                              {t.refund_cleaning_fee ? " + cleaning" : ""}
                              {t.refund_platform_fee ? " + platform fee" : ""}
                            </span>
                          </div>
                          <div className="text-[11px] text-brand/80 italic">
                            &quot;{t.guest_explanation}&quot;
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="pt-4 flex justify-end">
                  <button
                    onClick={() => openPolicyEditor(pol)}
                    className="px-3.5 py-1.5 bg-white hover:bg-sand border border-line text-brand rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer"
                  >
                    <SlidersIcon className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Edit Policy &amp; Tiers</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

      </div>

      {/* ========================================================================= */}
      {/* MODAL 1: SLABS VERSION EDITOR (SUPER ADMIN) */}
      {/* ========================================================================= */}
      {showSlabsModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-line max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 className="text-base font-bold text-brand flex items-center gap-2">
                  <SlidersIcon className="w-5 h-5 text-emerald-700" />
                  Publish New GST Slabs Version
                </h3>
                <p className="text-xs text-brand/60 mt-0.5">
                  Append new rows versioned by effective timestamp. Slabs must start at ₹0 with continuous coverage.
                </p>
              </div>
              <button
                onClick={() => setShowSlabsModal(false)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handlePublishSlabs} className="space-y-4 text-xs">
              <div className="space-y-3">
                {slabsDraft.map((slab, index) => (
                  <div key={index} className="p-3 bg-sand rounded-xl border border-line space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-brand">Slab {index + 1}</span>
                      {index > 0 && index === slabsDraft.length - 1 && (
                        <button
                          type="button"
                          onClick={() => setSlabsDraft(slabsDraft.filter((_, i) => i !== index))}
                          className="text-rose-600 hover:underline font-bold text-[11px]"
                        >
                          Remove Slab
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <div className="sm:col-span-2">
                        <label className="text-[10px] text-gray-500 font-bold uppercase">Slab Title</label>
                        <input
                          type="text"
                          required
                          value={slab.slab_name}
                          onChange={(e) => {
                            const updated = [...slabsDraft];
                            updated[index].slab_name = e.target.value;
                            setSlabsDraft(updated);
                          }}
                          className="w-full p-2 bg-white rounded border border-line text-xs font-bold"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-gray-500 font-bold uppercase">Min Tariff (₹)</label>
                        <input
                          type="number"
                          required
                          disabled={index === 0}
                          value={slab.min_inr}
                          onChange={(e) => {
                            const updated = [...slabsDraft];
                            updated[index].min_inr = parseInt(e.target.value, 10) || 0;
                            setSlabsDraft(updated);
                          }}
                          className="w-full p-2 bg-white rounded border border-line text-xs font-mono font-bold"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-gray-500 font-bold uppercase">Max Tariff (₹ / null)</label>
                        <input
                          type="text"
                          placeholder="null (infinity)"
                          value={slab.max_inr !== null ? slab.max_inr : ""}
                          onChange={(e) => {
                            const updated = [...slabsDraft];
                            const val = e.target.value.trim();
                            updated[index].max_inr = val === "" || val.toLowerCase() === "null" ? null : parseInt(val, 10) || 0;
                            setSlabsDraft(updated);
                          }}
                          className="w-full p-2 bg-white rounded border border-line text-xs font-mono font-bold"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <label className="text-[10px] text-gray-500 font-bold uppercase">Rate in Basis Points (100 = 1%)</label>
                        <input
                          type="number"
                          required
                          value={slab.rate_bps}
                          onChange={(e) => {
                            const updated = [...slabsDraft];
                            updated[index].rate_bps = parseInt(e.target.value, 10) || 0;
                            setSlabsDraft(updated);
                          }}
                          className="w-full p-2 bg-white rounded border border-line text-xs font-mono font-bold text-emerald-800"
                        />
                      </div>

                      <div className="flex items-center gap-2 pt-4">
                        <input
                          type="checkbox"
                          checked={slab.itc_allowed}
                          onChange={(e) => {
                            const updated = [...slabsDraft];
                            updated[index].itc_allowed = e.target.checked;
                            setSlabsDraft(updated);
                          }}
                          className="w-4 h-4 text-emerald-600 rounded cursor-pointer"
                        />
                        <span className="text-xs font-bold text-brand">Input Tax Credit (ITC) Allowed</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs">
                ⚠️ <span className="font-bold">Important Notice:</span> Publishing a new slab version will
                automatically reset the live gate to <span className="font-bold">UNCONFIRMED</span>, blocking
                live payments (<code className="font-mono">rzp_live_*</code>) until a Super Admin completes step-up MFA
                and records the CA confirmation reference details.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSlabsModal(false)}
                  className="px-4 py-2 border border-gray-300 rounded-xl font-bold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingSlabs}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingSlabs ? "Publishing..." : "Publish New Version"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: CA SIGN-OFF WITH STEP-UP MFA (SUPER ADMIN ONLY) */}
      {/* ========================================================================= */}
      {showCaConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-line">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 className="text-base font-bold text-brand flex items-center gap-2">
                  <KeyIcon className="w-5 h-5 text-amber-500" />
                  Confirm Slabs &amp; Tax Settings as CA
                </h3>
                <p className="text-xs text-brand/60 mt-0.5">
                  Super Admin Step-Up MFA &amp; Chartered Accountant Reference Recording
                </p>
              </div>
              <button
                onClick={() => setShowCaConfirmModal(false)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCaConfirmationSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-brand mb-1">
                  Chartered Accountant / Audit Firm Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Rajesh Sharma & Associates, Chartered Accountants"
                  value={caName}
                  onChange={(e) => setCaName(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-sand border border-line font-medium text-brand"
                />
              </div>

              <div>
                <label className="block font-bold text-brand mb-1">
                  Confirmation / Sign-off Date (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  required
                  value={caDate}
                  onChange={(e) => setCaDate(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-sand border border-line font-mono text-brand"
                />
              </div>

              <div>
                <label className="block font-bold text-brand mb-1">
                  Formal Opinion / Document Reference ID
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. CA-PAYANA-GST-2026-01"
                  value={caDocRef}
                  onChange={(e) => setCaDocRef(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-sand border border-line font-mono font-bold text-brand"
                />
                <span className="text-[10px] text-gray-500">
                  Recorded in database audit log for GST statutory inspection.
                </span>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-800">
                  <KeyIcon className="w-4 h-4 text-emerald-700" />
                  <span>Step-Up MFA Re-authentication</span>
                </div>
                <p className="text-[11px] text-slate-600">
                  Enter the 6-digit TOTP verification code from your authenticator app to grant 5-minute clearance:
                </p>
                <input
                  type="text"
                  maxLength={6}
                  required
                  placeholder="000000"
                  value={stepUpCode}
                  onChange={(e) => setStepUpCode(e.target.value.replace(/\D/g, ""))}
                  className="w-full p-2.5 bg-white border border-line rounded-xl font-mono text-center text-lg tracking-widest font-bold text-emerald-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCaConfirmModal(false)}
                  className="px-4 py-2 border border-gray-300 rounded-xl font-bold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingCa}
                  className="px-5 py-2 bg-brand hover:bg-[#153e35] text-white rounded-xl font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingCa ? "Verifying & Confirming..." : "Sign-off & Unlock Live Gateway"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: CANCELLATION POLICY & TIERS EDITOR (STEP-UP MFA) */}
      {/* ========================================================================= */}
      {showPolicyModal && selectedPolicyDraft && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-line max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 className="text-base font-bold text-brand">
                  Edit Cancellation Policy: {selectedPolicyDraft.display_name}
                </h3>
                <span className="text-xs text-brand/60 font-mono">
                  Internal Identifier: {selectedPolicyDraft.name}
                </span>
              </div>
              <button
                onClick={() => setShowPolicyModal(false)}
                className="p-1 rounded-lg hover:bg-gray-100 text-gray-500 cursor-pointer"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePolicy} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-brand mb-1">Display Name</label>
                  <input
                    type="text"
                    required
                    value={selectedPolicyDraft.display_name}
                    onChange={(e) =>
                      setSelectedPolicyDraft({
                        ...selectedPolicyDraft,
                        display_name: e.target.value,
                      })
                    }
                    className="w-full p-2.5 rounded-xl bg-sand border border-line font-bold text-brand"
                  />
                </div>

                <div className="flex items-center gap-2 pt-6">
                  <input
                    type="checkbox"
                    id="isDefaultPolicyCheck"
                    checked={selectedPolicyDraft.is_default}
                    onChange={(e) =>
                      setSelectedPolicyDraft({
                        ...selectedPolicyDraft,
                        is_default: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-emerald-700 cursor-pointer"
                  />
                  <label htmlFor="isDefaultPolicyCheck" className="font-bold text-brand cursor-pointer">
                    Set as Platform Default Policy
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-bold text-brand mb-1">Policy Description</label>
                <textarea
                  rows={2}
                  required
                  value={selectedPolicyDraft.description}
                  onChange={(e) =>
                    setSelectedPolicyDraft({
                      ...selectedPolicyDraft,
                      description: e.target.value,
                    })
                  }
                  className="w-full p-2.5 rounded-xl bg-sand border border-line font-medium text-brand"
                />
              </div>

              {/* Tiers List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="font-bold text-brand block">Policy Tiers</label>
                    <span className="text-[10px] text-gray-500">
                      Tiers must have strictly descending cutoffs. The last tier MUST be 0 hours (at check-in).
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const current = [...selectedPolicyDraft.tiers];
                      const newTier = {
                        cutoff_hours: current.length > 0 ? Math.max(1, current[0].cutoff_hours + 24) : 24,
                        refund_room_rate_bps: 10000,
                        refund_cleaning_fee: true,
                        refund_platform_fee: false,
                        guest_explanation: "Cancellation refund tier explanation.",
                        tier_order: current.length + 1,
                      };
                      setSelectedPolicyDraft({
                        ...selectedPolicyDraft,
                        tiers: [newTier, ...current],
                      });
                    }}
                    className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-bold text-[11px] cursor-pointer"
                  >
                    + Add Higher Tier
                  </button>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {selectedPolicyDraft.tiers.map((tier, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-sand border border-line rounded-xl space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold font-mono text-[11px] text-emerald-900">
                          Tier #{idx + 1}
                        </span>
                        {selectedPolicyDraft.tiers.length > 1 && tier.cutoff_hours !== 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPolicyDraft({
                                ...selectedPolicyDraft,
                                tiers: selectedPolicyDraft.tiers.filter((_, i) => i !== idx),
                              });
                            }}
                            className="text-[10px] font-bold text-red-600 hover:text-red-800 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-gray-600">
                            Cutoff (Hours Before)
                          </label>
                          <input
                            type="number"
                            min={0}
                            required
                            value={tier.cutoff_hours}
                            onChange={(e) => {
                              const updated = [...selectedPolicyDraft.tiers];
                              updated[idx].cutoff_hours = parseInt(e.target.value, 10) || 0;
                              setSelectedPolicyDraft({ ...selectedPolicyDraft, tiers: updated });
                            }}
                            className="w-full p-1.5 bg-white border border-line rounded-lg font-mono text-center font-bold"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-gray-600">
                            Room Refund (%)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            required
                            value={tier.refund_room_rate_bps / 100}
                            onChange={(e) => {
                              const updated = [...selectedPolicyDraft.tiers];
                              const pct = Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0));
                              updated[idx].refund_room_rate_bps = pct * 100;
                              setSelectedPolicyDraft({ ...selectedPolicyDraft, tiers: updated });
                            }}
                            className="w-full p-1.5 bg-white border border-line rounded-lg font-mono text-center font-bold"
                          />
                        </div>

                        <div className="flex items-center gap-1.5 pt-4">
                          <input
                            type="checkbox"
                            id={`cleanFeeCheck_${idx}`}
                            checked={tier.refund_cleaning_fee}
                            onChange={(e) => {
                              const updated = [...selectedPolicyDraft.tiers];
                              updated[idx].refund_cleaning_fee = e.target.checked;
                              setSelectedPolicyDraft({ ...selectedPolicyDraft, tiers: updated });
                            }}
                            className="w-3.5 h-3.5 accent-emerald-700 cursor-pointer"
                          />
                          <label htmlFor={`cleanFeeCheck_${idx}`} className="text-[11px] font-medium cursor-pointer">
                            Refund Cleaning
                          </label>
                        </div>

                        <div className="flex items-center gap-1.5 pt-4">
                          <input
                            type="checkbox"
                            id={`platFeeCheck_${idx}`}
                            checked={tier.refund_platform_fee}
                            onChange={(e) => {
                              const updated = [...selectedPolicyDraft.tiers];
                              updated[idx].refund_platform_fee = e.target.checked;
                              setSelectedPolicyDraft({ ...selectedPolicyDraft, tiers: updated });
                            }}
                            className="w-3.5 h-3.5 accent-emerald-700 cursor-pointer"
                          />
                          <label htmlFor={`platFeeCheck_${idx}`} className="text-[11px] font-medium cursor-pointer">
                            Refund Fee
                          </label>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 mb-0.5">
                          Guest-Facing Explanation Text
                        </label>
                        <input
                          type="text"
                          required
                          value={tier.guest_explanation}
                          onChange={(e) => {
                            const updated = [...selectedPolicyDraft.tiers];
                            updated[idx].guest_explanation = e.target.value;
                            setSelectedPolicyDraft({ ...selectedPolicyDraft, tiers: updated });
                          }}
                          className="w-full p-1.5 bg-white border border-line rounded-lg text-[11px]"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {policyValidationErr && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 font-medium">
                  {policyValidationErr}
                </div>
              )}

              {/* Step-Up MFA Re-authentication */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-800">
                  <KeyIcon className="w-4 h-4 text-emerald-700" />
                  <span>Step-Up MFA Re-authentication Required</span>
                </div>
                <p className="text-[11px] text-slate-600">
                  Enter your 6-digit TOTP code to authorize cancellation policy configuration changes:
                </p>
                <input
                  type="text"
                  maxLength={6}
                  required
                  placeholder="000000"
                  value={policyStepUpCode}
                  onChange={(e) => setPolicyStepUpCode(e.target.value.replace(/\D/g, ""))}
                  className="w-full p-2.5 bg-white border border-line rounded-xl font-mono text-center text-lg tracking-widest font-bold text-emerald-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPolicyModal(false)}
                  className="px-4 py-2 border border-gray-300 rounded-xl font-bold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPolicy}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingPolicy ? "Saving Policy..." : "Save Policy & Tiers"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
