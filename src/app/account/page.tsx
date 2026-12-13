"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { PayanaLogo } from "@/components/icons";
import { useI18n } from "@/lib/i18n";
import { LanguageSelector } from "@/components/LanguageSelector";

export default function AccountPage() {
  const { t } = useI18n();
  // Filled only from the signed-in session (/api/auth/me); never from browser storage or samples.
  const [profile, setProfile] = useState({ name: "", phone: "", email: "", avatarUrl: "" });
  const [userRole, setUserRole] = useState<string>("guest");
  const [status, setStatus] = useState<"loading" | "signedIn" | "signedOut">("loading");
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [isExportingData, setIsExportingData] = useState(false);
  const [erasureModalOpen, setErasureModalOpen] = useState(false);
  const [erasureReason, setErasureReason] = useState("");
  const [isSubmittingErasure, setIsSubmittingErasure] = useState(false);
  const [erasureError, setErasureError] = useState<string | null>(null);
  const [erasureSuccess, setErasureSuccess] = useState<string | null>(null);

  const handleExportData = async () => {
    setIsExportingData(true);
    try {
      const res = await fetch("/api/account/dpdp/export");
      if (!res.ok) throw new Error("Failed to export archive");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "payana_my_data.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      alert("Could not download your data. Please make sure you are signed in.");
    } finally {
      setIsExportingData(false);
    }
  };

  const handleConfirmErasure = async () => {
    setIsSubmittingErasure(true);
    setErasureError(null);
    try {
      const res = await fetch("/api/account/dpdp/erasure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: erasureReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to process erasure request.");
      }
      setErasureSuccess(data.message);
      setTimeout(() => {
        window.location.href = "/";
      }, 3000);
    } catch (err: any) {
      setErasureError(err.message || "Failed to submit erasure request.");
    } finally {
      setIsSubmittingErasure(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "include" });
        const data = res.ok ? await res.json() : null;
        if (data?.authenticated && data.user) {
          const nextName = String(data.user.full_name || "").trim();
          const nextPhone = data.user.phone || "";
          setProfile({
            name: nextName,
            email: data.user.email || "",
            phone: nextPhone,
            avatarUrl: data.user.avatar_url || "",
          });
          setEditName(nextName);
          setEditPhone(nextPhone);
          setUserRole(data.user.role || "guest");
          setStatus("signedIn");
          return;
        }
      } catch {}
      setStatus("signedOut");
    })();
  }, []);

  const notifyAuthUpdated = () => {
    window.dispatchEvent(new Event("payana_guest_auth_changed"));
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setProfileError(null);
    setProfileSuccess(null);

    if (file.size > 5 * 1024 * 1024) {
      setProfileError("Profile photo must be under 5MB.");
      return;
    }

    setIsUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append("avatar", file);
      const res = await fetch("/api/account/profile", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not upload profile photo.");
      }
      setProfile((prev) => ({ ...prev, avatarUrl: data.avatar_url || "" }));
      setProfileSuccess("Profile photo updated.");
      notifyAuthUpdated();
    } catch (err: any) {
      setProfileError(err.message || "Could not upload profile photo.");
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setProfileError(null);
    setProfileSuccess(null);
    setIsUploadingAvatar(true);
    try {
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ removeAvatar: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not remove profile photo.");
      }
      setProfile((prev) => ({ ...prev, avatarUrl: "" }));
      setProfileSuccess("Profile photo removed.");
      notifyAuthUpdated();
    } catch (err: any) {
      setProfileError(err.message || "Could not remove profile photo.");
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);
    setIsSavingProfile(true);
    try {
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: editName,
          phone: editPhone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not save profile details.");
      }
      const savedName = String(data.user?.full_name || editName).trim();
      const savedPhone = data.user?.phone || "";
      setProfile((prev) => ({
        ...prev,
        name: savedName,
        phone: savedPhone,
      }));
      setEditName(savedName);
      setEditPhone(savedPhone);
      setIsEditingProfile(false);
      setProfileSuccess("Profile updated.");
      notifyAuthUpdated();
    } catch (err: any) {
      setProfileError(err.message || "Could not save profile details.");
    } finally {
      setIsSavingProfile(false);
    }
  };

  const isHost = userRole === "host";
  const isAdmin = ["super_admin", "finance", "ops_inspector", "support", "read_only"].includes(userRole);

  if (status !== "signedIn") {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center gap-3 px-4 text-center">
        <Link href="/" className="hover:opacity-90">
          <PayanaLogo className="h-9" />
        </Link>
        {status === "loading" ? (
          <p className="text-sm text-muted">Loading your account…</p>
        ) : (
          <>
            <h1 className="text-2xl font-serif font-bold text-brand">Sign in to see your account</h1>
            <Link href="/" className="btn btn-primary btn-md">
              Go to sign in
            </Link>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-brand flex flex-col justify-between">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <Link href="/" className="hover:opacity-90">
          <PayanaLogo className="h-9" />
        </Link>
        <div className="flex items-center gap-3">
          {/* No links to the admin area from public pages; staff open it directly. */}
          {isAdmin ? null : isHost ? (
            <Link href="/host/dashboard" className="btn btn-primary btn-sm">
              Host Dashboard
            </Link>
          ) : (
            <>
              <Link href="/trips" className="btn btn-secondary btn-sm">
                My Trips
              </Link>
              <Link href="/stays" className="btn btn-primary btn-sm">
                Explore Stays
              </Link>
            </>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Profile */}
        <div className="card p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative shrink-0">
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.name || "Profile photo"}
                  className="w-16 h-16 rounded-full object-cover border border-line"
                />
              ) : (
                <div className="w-16 h-16 rounded-full font-serif font-bold text-2xl flex items-center justify-center bg-brand text-accent-soft">
                  {(profile.name || profile.email || "?").charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-serif font-bold text-brand truncate">
                {profile.name || "Your account"}
              </h1>
              <p className="text-xs text-subtle mt-0.5 break-all">
                {[profile.email, profile.phone].filter(Boolean).join(" · ")}
              </p>
              <div className="flex flex-wrap items-center gap-2 mt-2.5">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  onChange={handleAvatarChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={isUploadingAvatar}
                  className="text-xs font-semibold px-3 py-1 rounded-full border border-line bg-sand hover:bg-sand-deep text-brand transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isUploadingAvatar ? "Uploading..." : profile.avatarUrl ? "Change photo" : "Upload photo"}
                </button>
                {profile.avatarUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    disabled={isUploadingAvatar}
                    className="text-xs font-semibold px-3 py-1 rounded-full text-muted hover:text-danger transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>
          <span className="px-3.5 py-1.5 rounded-full bg-sand-deep text-brand text-xs font-bold shrink-0">
            {isAdmin ? "Administrator" : isHost ? "Host" : "Traveller"}
          </span>
        </div>

        {profileError && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
            {profileError}
          </div>
        )}
        {profileSuccess && (
          <div className="p-3.5 rounded-2xl bg-success-wash border border-[#a7f3d0] text-success text-xs font-medium">
            {profileSuccess}
          </div>
        )}

        {/* Quick links */}
        {isAdmin ? null : isHost ? (
          <Link href="/host/dashboard" className="card p-5 hover:border-brand transition-all group flex items-center justify-between">
            <div>
              <div className="font-bold text-sm text-brand group-hover:underline">Host dashboard</div>
              <div className="text-xs text-muted mt-0.5">Your listings, bookings, calendar and payouts</div>
            </div>
            <span className="text-xl text-brand group-hover:translate-x-1 transition-transform">→</span>
          </Link>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Link href="/trips" className="card p-5 hover:border-brand transition-all group flex items-center justify-between">
              <div>
                <div className="font-bold text-sm text-brand group-hover:underline">My Trips</div>
                <div className="text-xs text-muted mt-0.5">Bookings, cancellations, vouchers and invoices</div>
              </div>
              <span className="text-xl text-brand group-hover:translate-x-1 transition-transform">→</span>
            </Link>
            <Link href="/stays" className="card p-5 hover:border-brand transition-all group flex items-center justify-between">
              <div>
                <div className="font-bold text-sm text-brand group-hover:underline">Find a stay</div>
                <div className="text-xs text-muted mt-0.5">Homestays, heritage homes and plantation stays</div>
              </div>
              <span className="text-xl text-brand group-hover:translate-x-1 transition-transform">→</span>
            </Link>
          </div>
        )}

        {/* Account details + language */}
        <div className="card p-6 sm:p-8 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-serif font-bold text-brand">Account details</h2>
              <p className="text-xs text-muted mt-0.5">
                Update your display name or mobile number. Verified email cannot be changed here.
              </p>
            </div>
            {!isEditingProfile && (
              <button
                type="button"
                onClick={() => {
                  setEditName(profile.name);
                  setEditPhone(profile.phone);
                  setProfileError(null);
                  setProfileSuccess(null);
                  setIsEditingProfile(true);
                }}
                className="btn btn-secondary btn-sm shrink-0"
              >
                Edit
              </button>
            )}
          </div>

          {isEditingProfile ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                <div>
                  <label htmlFor="account-full-name" className="block text-xs font-bold text-muted mb-1">
                    {t("checkout.fullName")}
                  </label>
                  <input
                    id="account-full-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-line bg-white text-brand text-sm focus:outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-muted mb-1">Email</label>
                  <input
                    type="text"
                    disabled
                    value={profile.email || "Not added"}
                    className="w-full px-3 py-2 rounded-xl border border-line bg-sand text-muted text-sm cursor-not-allowed"
                  />
                </div>
                <div>
                  <label htmlFor="account-phone" className="block text-xs font-bold text-muted mb-1">
                    {t("account.mobileNumber")}
                  </label>
                  <input
                    id="account-phone"
                    type="tel"
                    placeholder="+919876543210"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-line bg-white text-brand text-sm focus:outline-none focus:border-brand"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="btn btn-primary btn-sm"
                >
                  {isSavingProfile ? "Saving..." : "Save changes"}
                </button>
                <button
                  type="button"
                  disabled={isSavingProfile}
                  onClick={() => {
                    setIsEditingProfile(false);
                    setProfileError(null);
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <dt className="text-xs font-bold text-muted">{t("checkout.fullName")}</dt>
                <dd className="text-brand mt-1">{profile.name || "Not added"}</dd>
              </div>
              <div>
                <dt className="text-xs font-bold text-muted">Email</dt>
                <dd className="text-brand mt-1 break-all">{profile.email || "Not added"}</dd>
              </div>
              <div>
                <dt className="text-xs font-bold text-muted">{t("account.mobileNumber")}</dt>
                <dd className="text-brand mt-1">{profile.phone || "Not added"}</dd>
              </div>
            </dl>
          )}
          <div className="flex items-center justify-between gap-4 p-4 bg-sand rounded-2xl border border-line">
            <div>
              <div className="text-xs font-bold text-brand">{t("account.languagePreference")}</div>
              <p className="text-2xs text-muted">{t("account.languageDescription")}</p>
            </div>
            <LanguageSelector variant="pill" />
          </div>
        </div>

        {/* DPDP Act (2023) Privacy & Data Principal Rights Card */}
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-line shadow-xs space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-brand text-accent-soft flex items-center justify-center font-bold text-sm shadow-xs">
                
              </div>
              <div>
                <h3 className="font-serif font-bold text-base text-brand">
                  Privacy &amp; Data Principal Rights
                </h3>
                <p className="text-xs text-[#5f736d]">
                  Download a copy of your data, manage consents, or ask us to delete your account
                </p>
              </div>
            </div>
            
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            {/* 1. Export Data Archive */}
            <div className="p-4 rounded-2xl bg-[#f9faf9] border border-[#e5efe9] flex flex-col justify-between space-y-3">
              <div>
                <div className="text-xs font-bold text-brand">Export Personal Data Archive</div>
                <p className="text-2xs text-subtle mt-1">
                  Download a complete, machine-readable JSON archive of your profile, booking ledger, saved stays, and reviews.
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportData}
                disabled={isExportingData}
                className="btn btn-secondary btn-sm w-full"
              >
                {isExportingData ? "Packaging Archive..." : "Download Data Archive (JSON)"}
              </button>
            </div>

            {/* 2. Request Erasure & Anonymization */}
            <div className="p-4 rounded-2xl bg-[#fef9f8] border border-[#fae5e3] flex flex-col justify-between space-y-3">
              <div>
                <div className="text-xs font-bold text-rose-900">Request Account Erasure</div>
                <p className="text-2xs text-rose-700/80 mt-1">
                  Scrub personal PII and anonymize identity. Financial booking rows are retained for statutory tax compliance (7-year hold).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setErasureModalOpen(true)}
                className="w-full py-2 px-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-700 hover:bg-rose-600 hover:text-white transition-all text-xs font-bold cursor-pointer"
              >
                Request Account Erasure
              </button>
            </div>
          </div>
        </div>

        {/* DPDP Erasure Confirmation Modal */}
        {erasureModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
            <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full border border-gray-200 shadow-xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-lg">
                  
                </div>
                <div>
                  <h4 className="font-serif font-bold text-base text-brand">
                    Confirm Account Erasure &amp; Anonymization
                  </h4>
                  <p className="text-xs text-gray-500">
                    Statutory Data Principal Request (DPDP Act 2023)
                  </p>
                </div>
              </div>

              {erasureError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {erasureError}
                </div>
              )}

              {erasureSuccess ? (
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300 text-xs text-emerald-800 space-y-1">
                  <div className="font-bold">✓ Request Processed Successfully</div>
                  <div>{erasureSuccess}</div>
                  <div className="text-2xs text-emerald-600">Redirecting to homepage...</div>
                </div>
              ) : (
                <>
                  <div className="text-xs text-gray-600 space-y-2 bg-gray-50 p-3.5 rounded-2xl border border-gray-200">
                    <p className="font-semibold text-gray-800">
                      What happens when you confirm:
                    </p>
                    <ul className="list-disc pl-4 space-y-1 text-2xs">
                      <li>Your name, email, phone number, and MFA credentials will be scrubbed and anonymized immediately.</li>
                      <li>Active sessions will be invalidated and you will be signed out.</li>
                      <li>
                        <strong>Statutory Tax Hold:</strong> Completed booking transaction numbers and tax invoice references are preserved for 7 years as mandated under Section 36 of the CGST Act and Section 44AA of the Income Tax Act.
                      </li>
                      <li>Requests cannot be processed if you have upcoming or active trips.</li>
                    </ul>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-brand mb-1">
                      Reason for deletion (Optional):
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Closing travel account or privacy preference"
                      value={erasureReason}
                      onChange={(e) => setErasureReason(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 focus:outline-none focus:border-brand"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setErasureModalOpen(false)}
                      disabled={isSubmittingErasure}
                      className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-semibold text-gray-700 hover:bg-gray-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmErasure}
                      disabled={isSubmittingErasure}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50"
                    >
                      {isSubmittingErasure ? "Processing..." : "Confirm & Anonymize My Account"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

      </main>

      <footer className="w-full border-t border-line py-4 text-center text-xs text-[#71827e] mt-12">
        © {new Date().getFullYear()} ZORVAK Studios LLP · Payana
      </footer>
    </div>
  );
}
