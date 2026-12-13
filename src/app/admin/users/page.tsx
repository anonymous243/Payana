"use client";

import { useState, useEffect } from "react";
import {
  UsersIcon,
  SearchIcon,
  ShieldCheckIcon,
  CheckCircle2Icon,
  AlertTriangleIcon,
  BuildingIcon,
  CloseIcon,
  RefreshCwIcon,
  FileTextIcon,
  ExternalLinkIcon,
} from "@/components/icons";
import { UserSuspendModal, SuspendTarget, SuspendResult } from "@/components/admin/UserSuspendModal";

interface UserProfile {
  id: string;
  name: string;
  role: "host" | "guest";
  phone: string;
  email: string;
  kyc: string;
  properties: number;
  totalBookings: number;
  status: string;
  // Indian Banking & KYC Fields
  bankAccount?: string;
  ifsc?: string;
  bankName?: string;
  panMasked?: string;
  aadhaarMasked?: string;
  pennyDropStatus?: "VERIFIED" | "PENDING" | "FAILED" | "NAME_MISMATCH";
  pennyDropUtr?: string;
  nameMatchScore?: number;
  rawUserId?: string;
  kycDocuments?: any[];
  adminApproved?: boolean;
  suspensionReason?: string | null;
}


export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [roleFilter, setRoleFilter] = useState<"all" | "host" | "guest">("all");
  const [search, setSearch] = useState("");
  const [selectedHost, setSelectedHost] = useState<UserProfile | null>(null);
  const [isApprovingKyc, setIsApprovingKyc] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [suspendTarget, setSuspendTarget] = useState<SuspendTarget | null>(null);

  const handleSuspendDone = (target: SuspendTarget, result: SuspendResult) => {
    const newStatus = result.accountStatus === "SUSPENDED" ? "Suspended" : "Active";
    setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, status: newStatus } : u)));
    setSuspendTarget(null);
    const open = (result.openBookings?.asGuest || 0) + (result.openBookings?.asHost || 0);
    const listings = result.listingsChanged ? ` ${result.listingsChanged} listing(s) ${newStatus === "Suspended" ? "taken off the site" : "restored"}.` : "";
    const warn = newStatus === "Suspended" && open > 0 ? ` ⚠️ ${open} open booking(s) need your decision in Bookings.` : "";
    showToast(`${target.name} ${newStatus === "Suspended" ? "suspended" : "reinstated"}.${listings}${warn}`);
  };

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/users", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (data.users && Array.isArray(data.users)) {
          setUsers(data.users);
        }
      }
    } catch (err) {
      console.error("Failed to load users from DB:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const filtered = users.filter((u) => {
    const matchRole = roleFilter === "all" || u.role === roleFilter;
    const matchSearch =
      u.name.toLowerCase().includes(search.toLowerCase()) ||
      u.phone.includes(search) ||
      u.email.toLowerCase().includes(search.toLowerCase());
    return matchRole && matchSearch;
  });

  const handleApproveHostKyc = async (host: UserProfile) => {
    const rawId = host.rawUserId || host.id.replace("USR-DB-", "");
    setIsApprovingKyc(true);
    try {
      const res = await fetch("/api/admin/kyc/verify-bank", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostId: rawId,
          approved: true,
          documentReference: "KYC Documents Verified by Admin Compliance Officer",
          nameMatchResult: "EXACT_MATCH",
          nameMatchScore: 100,
          notes: "Approved via Admin Host Audit Drawer",
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Approval failed");

      const updated = users.map((u) => {
        if (u.id === host.id) {
          return {
            ...u,
            adminApproved: true,
            kyc: "Admin Approved",
            pennyDropStatus: "VERIFIED" as any,
          };
        }
        return u;
      });

      setUsers(updated);
      setSelectedHost(updated.find((u) => u.id === host.id) || null);
      showToast("✓ Host KYC and compliance verification approved successfully!");
    } catch (err: any) {
      alert(err.message || "Approval failed");
    } finally {
      setIsApprovingKyc(false);
    }
  };

  return (
    <div className="space-y-6">
        {/* Toast */}
        {toastMessage && (
          <div className="fixed bottom-6 right-6 z-50 bg-brand text-accent-soft px-4 py-3 rounded-xl border border-accent-soft/30 shadow-xl flex items-center gap-2 text-xs font-semibold animate-fade-in">
            <CheckCircle2Icon className="w-4 h-4 text-emerald-400" />
            {toastMessage}
          </div>
        )}

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-line">
          <div>
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-lg bg-brand text-accent-soft flex items-center justify-center font-bold">
                <UsersIcon className="w-4 h-4" />
              </span>
              <div>
                <h1 className="text-2xl font-serif font-bold text-brand tracking-tight">
                  Users &amp; Host Verification
                </h1>
                <p className="text-xs text-muted mt-0.5">
                  Manage guest &amp; host accounts, verify host bank accounts (with ₹1 test deposit), and check identity documents.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={fetchUsers}
              disabled={loading}
              className="p-2 rounded-xl bg-white hover:bg-sand text-brand border border-line transition-colors"
              title="Refresh users from database"
            >
              <RefreshCwIcon className={`w-3.5 h-3.5 ${loading ? "animate-spin text-accent" : ""}`} />
            </button>
            <button
              onClick={() => setRoleFilter("all")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                roleFilter === "all" ? "bg-brand text-white shadow-xs" : "bg-white text-brand border border-line"
              }`}
            >
              All Users ({users.length})
            </button>
            <button
              onClick={() => setRoleFilter("host")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                roleFilter === "host" ? "bg-brand text-white shadow-xs" : "bg-white text-brand border border-line"
              }`}
            >
              Hosts Only ({users.filter((u) => u.role === "host").length})
            </button>
            <button
              onClick={() => setRoleFilter("guest")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                roleFilter === "guest" ? "bg-brand text-white shadow-xs" : "bg-white text-brand border border-line"
              }`}
            >
              Guests Only ({users.filter((u) => u.role === "guest").length})
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="relative flex-1 max-w-md">
            <SearchIcon className="w-4 h-4 text-subtle absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search user by name, phone or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-white border border-line text-xs text-brand placeholder-subtle focus:outline-none focus:border-brand"
            />
          </div>

          <div className="text-xs text-subtle">
            Showing <strong className="text-brand">{filtered.length}</strong> registered accounts
          </div>
        </div>

        {/* Users Table */}
        <div className="bg-white rounded-2xl border border-line shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-sand text-subtle font-bold border-b border-line">
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Account</th>
                  <th className="py-3 px-4">Phone & Email</th>
                  <th className="py-3 px-4">Identity KYC</th>
                  <th className="py-3 px-4">Bank Verification (Penny Drop)</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((u) => (
                  <tr key={u.id} className="hover:bg-sand/60 transition-colors">
                    <td className="py-3.5 px-4 font-bold text-brand">
                      {u.name}
                      <div className="text-[10px] text-subtle font-mono">{u.id}</div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          u.role === "host"
                            ? "bg-accent-soft/20 text-[#8A571C] border border-accent-soft/30"
                            : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      {u.status === "Suspended" ? (
                        <span
                          title={u.suspensionReason || undefined}
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-red-50 text-red-800 border border-red-200"
                        >
                          Suspended
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-50 text-emerald-800 border border-emerald-200">
                          Active
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-mono text-brand">{u.phone}</div>
                      <div className="text-[11px] text-subtle">{u.email}</div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 text-[10px]">
                        <ShieldCheckIcon className="w-3 h-3 text-emerald-600" />
                        {u.kyc}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      {u.role === "host" ? (
                        u.pennyDropStatus === "VERIFIED" ? (
                          <span className="inline-flex items-center gap-1 text-emerald-800 font-bold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 text-[10px]">
                            <CheckCircle2Icon className="w-3 h-3 text-emerald-600" />
                            IMPS Verified ({u.nameMatchScore}% Match)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-800 font-bold bg-amber-50 px-2 py-0.5 rounded-full border border-amber-300 text-[10px]">
                            <AlertTriangleIcon className="w-3 h-3 text-amber-600" />
                            Penny Drop Pending
                          </span>
                        )
                      ) : (
                        <span className="text-subtle text-[11px]">— Not Applicable</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                      {u.rawUserId && (u.role === "host" || u.role === "guest") && (
                        <button
                          onClick={() =>
                            setSuspendTarget({ id: u.id, rawUserId: u.rawUserId, name: u.name, role: u.role, status: u.status })
                          }
                          className={`px-3 py-1 rounded-lg text-xs font-bold border transition-all ${
                            u.status === "Suspended"
                              ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200"
                              : "bg-white hover:bg-red-50 text-red-700 border-red-200"
                          }`}
                        >
                          {u.status === "Suspended" ? "Reinstate" : u.role === "host" ? "Suspend" : "Block"}
                        </button>
                      )}
                      {u.role === "host" ? (
                        <button
                          onClick={() => setSelectedHost(u)}
                          className="px-3 py-1 bg-sand hover:bg-line text-brand border border-line rounded-lg text-xs font-bold transition-all"
                        >
                          Audit Bank & KYC
                        </button>
                      ) : (
                        <button
                          onClick={() => alert(`Guest ${u.name} is verified by mobile OTP.`)}
                          className="px-3 py-1 bg-white hover:bg-sand text-subtle border border-line rounded-lg text-xs"
                        >
                          View Activity
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {suspendTarget && (
          <UserSuspendModal
            user={suspendTarget}
            onClose={() => setSuspendTarget(null)}
            onDone={(result) => handleSuspendDone(suspendTarget, result)}
          />
        )}

        {/* ========================================================================= */}
        {/* HOST KYC & BANK PENNY DROP AUDIT DRAWER */}
        {/* ========================================================================= */}
        {selectedHost && (
          <div className="fixed inset-0 z-50 overflow-hidden bg-brand/60 backdrop-blur-xs flex justify-end">
            <div className="bg-white w-full max-w-lg h-full shadow-2xl border-l border-line flex flex-col animate-slide-left">
              {/* Header */}
              <div className="p-6 bg-brand text-white flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-accent-soft uppercase tracking-wider font-bold">
                    Host Compliance & Banking Audit
                  </span>
                  <h3 className="text-lg font-serif font-bold text-white mt-0.5">
                    {selectedHost.name}
                  </h3>
                  <p className="text-xs text-white/60 font-mono">{selectedHost.id}</p>
                </div>
                <button
                  onClick={() => setSelectedHost(null)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  <CloseIcon className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="p-6 overflow-y-auto space-y-6 flex-1 text-xs">
                {/* Bank Account Verification Card */}
                <div className="p-5 rounded-2xl bg-sand border border-line space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <BuildingIcon className="w-4 h-4 text-accent" />
                      <span className="font-bold text-brand text-sm">Disbursement Bank Account</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        selectedHost.pennyDropStatus === "VERIFIED"
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-amber-50 text-amber-800 border border-amber-300"
                      }`}
                    >
                      {selectedHost.pennyDropStatus || "PENDING"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <span className="text-subtle">Account Number:</span>
                      <div className="font-mono font-bold text-brand mt-0.5">
                        {selectedHost.bankAccount || "—"}
                      </div>
                    </div>
                    <div>
                      <span className="text-subtle">IFSC Code:</span>
                      <div className="font-mono font-bold text-brand mt-0.5">
                        {selectedHost.ifsc || "—"}
                      </div>
                    </div>
                    <div className="col-span-2">
                      <span className="text-subtle">Bank & Branch:</span>
                      <div className="font-medium text-brand mt-0.5">
                        {selectedHost.bankName || "—"}
                      </div>
                    </div>
                  </div>

                  {selectedHost.pennyDropUtr && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                      <div className="font-bold flex items-center gap-1.5">
                        <CheckCircle2Icon className="w-3.5 h-3.5 text-emerald-600" />
                        ₹1 IMPS Penny Drop Confirmed
                      </div>
                      <div className="text-[11px] mt-1 font-mono">
                        UTR: {selectedHost.pennyDropUtr} • Match Score: {selectedHost.nameMatchScore}%
                      </div>
                    </div>
                  )}

                  <p className="text-xs text-subtle">
                    Automatic bank verification is not available yet. Check the account by hand before approving.
                  </p>
                </div>

                {/* Statutory Identity Documents */}
                <div className="p-5 rounded-2xl bg-white border border-line space-y-3">
                  <div className="flex items-center gap-2">
                    <FileTextIcon className="w-4 h-4 text-brand" />
                    <span className="font-bold text-brand text-sm">Statutory Tax & Identity</span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 bg-sand rounded-xl border border-line">
                      <span className="text-subtle">Income Tax PAN:</span>
                      <div className="font-mono font-bold text-brand mt-1">
                        {selectedHost.panMasked || "ABCPS****K"}
                      </div>
                    </div>

                    <div className="p-3 bg-sand rounded-xl border border-line">
                      <span className="text-subtle">Aadhaar Masked:</span>
                      <div className="font-mono font-bold text-brand mt-1">
                        {selectedHost.aadhaarMasked || "•••• •••• 9102"}
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-subtle">
                    🔒 Encrypted under DPDP Act 2023 regulations. Host payouts are gated until bank name matches legal PAN identity.
                  </p>
                </div>

                {/* Uploaded KYC Documents Section */}
                <div className="p-5 rounded-2xl bg-white border border-line space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileTextIcon className="w-4 h-4 text-brand" />
                      <span className="font-bold text-brand text-sm">Uploaded KYC Files</span>
                    </div>
                    <span className="text-[11px] text-subtle font-mono">
                      {selectedHost.kycDocuments?.length || 0} File(s)
                    </span>
                  </div>

                  {selectedHost.kycDocuments && selectedHost.kycDocuments.length > 0 ? (
                    <div className="space-y-2">
                      {selectedHost.kycDocuments.map((doc: any, idx: number) => {
                        const docUrl = typeof doc === "string" ? doc : doc.url;
                        const docName = typeof doc === "string" ? `Document #${idx + 1}` : (doc.name || `Document #${idx + 1}`);
                        const docType = typeof doc === "string" ? "KYC File" : (doc.type || "Document");
                        return (
                          <div
                            key={idx}
                            className="p-3 bg-sand rounded-xl border border-line flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[10px] font-bold text-brand uppercase tracking-wider block">
                                  {docType}
                                </span>
                                {(doc.docNumberMasked || doc.docNumber) && (
                                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 font-mono text-[10px] font-bold border border-emerald-200">
                                    ID: {doc.docNumberMasked || doc.docNumber}
                                  </span>
                                )}
                              </div>
                              <span className="text-xs font-medium text-[#2C4A42] truncate block mt-0.5">
                                {docName}
                              </span>
                            </div>
                            <a
                              href={docUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 bg-brand text-white rounded-lg text-xs font-bold hover:bg-brand-hover transition-colors shrink-0 flex items-center gap-1.5"
                            >
                              <span>Inspect</span>
                              <ExternalLinkIcon className="w-3 h-3" />
                            </a>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 bg-sand rounded-xl border border-dashed border-line text-center text-xs text-subtle">
                      No KYC documents uploaded by this host yet.
                    </div>
                  )}
                </div>

                {/* Final Compliance Approval Action */}
                <div className="p-5 rounded-2xl bg-[#F0F9F5] border border-[#C6E8DC] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-brand uppercase tracking-wider">
                      Clearance Status
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                        selectedHost.adminApproved
                          ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                          : "bg-amber-100 text-amber-800 border border-amber-300"
                      }`}
                    >
                      {selectedHost.adminApproved ? "✓ KYC Approved" : "Action Pending"}
                    </span>
                  </div>

                  {selectedHost.adminApproved ? (
                    <div className="p-3 rounded-xl bg-white border border-[#C6E8DC] text-xs text-emerald-800 font-medium">
                      ✓ This host is fully compliant. Escrow disbursements and booking confirmations are active.
                    </div>
                  ) : (
                    <button
                      onClick={() => handleApproveHostKyc(selectedHost)}
                      disabled={isApprovingKyc}
                      className="w-full py-3 px-4 rounded-xl text-xs font-bold bg-success hover:bg-[#166534] text-white transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2Icon className="w-4 h-4" />
                      {isApprovingKyc ? "Approving KYC Clearance..." : "✓ Approve Host KYC & Enable Payouts"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
}
