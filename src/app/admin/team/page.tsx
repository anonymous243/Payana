"use client";

import React, { useState, useEffect } from "react";
import {
  UsersIcon,
  ShieldCheckIcon,
  KeyIcon,
  CheckCircle2Icon,
  CloseIcon,
  RefreshCwIcon,
  SearchIcon,
  RupeeIcon,
  BuildingIcon,
  AlertTriangleIcon,
  EyeIcon,
} from "@/components/icons";

interface AdminMember {
  id: string;
  name: string;
  email: string;
  phone?: string;
  admin_role: string;
  status: string;
  department: string;
  created_at: string;
  last_active_at?: string;
}

const ROLES_INFO: Record<string, { label: string; desc: string; badgeClass: string; icon: any }> = {
  SUPER_ADMIN: {
    label: "Super Admin",
    desc: "Full unrestricted platform control, DB migrations, payout authorization, and setting overrides.",
    badgeClass: "bg-brand text-accent-soft border border-accent-soft/30",
    icon: ShieldCheckIcon,
  },
  FINANCE_CONTROLLER: {
    label: "Finance Controller",
    desc: "Disburse 24h escrow payouts, issue batch netbanking CSVs, manage GST Section 9(5) tax ledgers.",
    badgeClass: "bg-emerald-50 text-emerald-800 border border-emerald-300",
    icon: RupeeIcon,
  },
  OPS_INSPECTOR: {
    label: "Operations Inspector",
    desc: "Audit RTC land deeds, BESCOM power bills, inspect safety infrastructure & approve listings.",
    badgeClass: "bg-[#F4F1EA] text-brand border border-line",
    icon: BuildingIcon,
  },
  SUPPORT_AGENT: {
    label: "Support Desk Agent",
    desc: "Manage 30-Min Disruption Desk, mediate host/guest disputes, and authorize verified refunds.",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-300",
    icon: AlertTriangleIcon,
  },
  READ_ONLY_AUDITOR: {
    label: "Read-Only Auditor",
    desc: "Auditing access for Chartered Accountants and legal counsel without mutation capabilities.",
    badgeClass: "bg-slate-100 text-slate-700 border border-slate-300",
    icon: EyeIcon,
  },
};

export default function AdminTeamPage() {
  const [members, setMembers] = useState<AdminMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showMatrix, setShowMatrix] = useState(false);

  // Invite Form State
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState("OPS_INSPECTOR");
  const [department, setDepartment] = useState("Operations");
  const [inviting, setInviting] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  // Changes on this page need a fresh authenticator code; the pending change is retried after it.
  const [stepUpRetry, setStepUpRetry] = useState<null | (() => Promise<void>)>(null);
  const [totpCode, setTotpCode] = useState("");
  const [stepUpError, setStepUpError] = useState<string | null>(null);
  // Signed-in admin's email (from the server session), to mark and lock their own row.
  const [myEmail, setMyEmail] = useState("");

  const fetchMembers = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/team");
      const data = await res.json();
      if (data.members) setMembers(data.members);
    } catch (err) {
      console.error("Failed to fetch team:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMembers();
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setMyEmail(String(d?.user?.email || "").toLowerCase()))
      .catch(() => {});
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email) return;
    setInviting(true);
    const send = async () => {
      const res = await fetch("/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, phone, admin_role: role, department }),
      });
      const data = await res.json().catch(() => ({}));
      // Inviting needs a fresh authenticator code: ask for it, then send again.
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setStepUpError(null);
        setStepUpRetry(() => async () => {
          await send();
        });
        return;
      }
      if (data.success) {
        showToast(`Successfully added ${name} (${role})`);
        setShowInviteModal(false);
        setName("");
        setEmail("");
        setPhone("");
        fetchMembers();
      } else {
        alert(data.error || "Failed to invite member");
      }
    };
    try {
      await send();
    } catch (err) {
      console.error(err);
      alert("Failed to invite member");
    } finally {
      setInviting(false);
    }
  };

  /** PATCH /api/admin/team; asks for the authenticator code when the server needs it, then retries. */
  const patchTeam = async (body: Record<string, unknown>, onSuccess: (data: any) => void) => {
    const run = async () => {
      try {
        const res = await fetch("/api/admin/team", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
          setStepUpError(null);
          setStepUpRetry(() => run);
          return;
        }
        if (!res.ok || !data.success) {
          alert(data.error || "Update failed.");
          fetchMembers();
          return;
        }
        onSuccess(data);
      } catch (err) {
        console.error(err);
        alert("Update failed.");
      }
    };
    await run();
  };

  const submitStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const retry = stepUpRetry;
    try {
      const res = await fetch("/api/admin/auth/step-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Verification failed.");
      setStepUpRetry(null);
      setTotpCode("");
      if (retry) await retry();
    } catch (err: any) {
      setStepUpError(err.message || "Verification failed.");
    }
  };

  const handleRoleChange = async (memberId: string, newRole: string) => {
    await patchTeam({ id: memberId, admin_role: newRole }, () => {
      showToast("Role updated successfully.");
      fetchMembers();
    });
  };

  const handleResetMfa = async (member: AdminMember) => {
    const ok = window.confirm(
      `Reset 2FA for ${member.name} (${member.email})?\n\n` +
        "Their authenticator stops working and they are signed out everywhere. Next login they set up a new " +
        "authenticator. Only do this after confirming it is really them (e.g. a phone call)."
    );
    if (!ok) return;
    await patchTeam({ id: member.id, email: member.email, action: "RESET_MFA" }, () => {
      showToast(`2FA reset for ${member.name}. They set it up again at next login.`);
      fetchMembers();
    });
  };

  const filteredMembers = members.filter(
    (m) =>
      m.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.department.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.admin_role.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-6">
        {/* Toast Notification */}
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
                  Team Members &amp; Permissions
                </h1>
                <p className="text-xs text-muted mt-0.5">
                  Manage staff accounts, assign what each team member can view or change (payouts, stays, support).
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowMatrix(!showMatrix)}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-brand bg-[#FFFFFF] hover:bg-sand transition-all border border-line"
            >
              {showMatrix ? "Hide Permissions" : "View Permissions List"}
            </button>
            <button
              onClick={() => setShowInviteModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-canvas hover:bg-brand-hover transition-all shadow-sm active:scale-95"
            >
              <KeyIcon className="w-3.5 h-3.5 text-accent-soft" />
              + Invite Admin Member
            </button>
          </div>
        </div>

        {/* Permissions Matrix Accordion */}
        {showMatrix && (
          <div className="p-6 bg-[#FFFFFF] rounded-2xl border border-line shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-brand">
              Platform Role Permissions Matrix
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-subtle">
                    <th className="py-2.5 font-semibold">Role Name</th>
                    <th className="py-2.5 font-semibold">Escrow Payouts</th>
                    <th className="py-2.5 font-semibold">Property Approvals</th>
                    <th className="py-2.5 font-semibold">Dispute Refunds</th>
                    <th className="py-2.5 font-semibold">Tax Ledgers</th>
                    <th className="py-2.5 font-semibold">Team & Settings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  <tr>
                    <td className="py-2.5 font-bold text-brand">SUPER_ADMIN</td>
                    <td className="py-2.5 text-emerald-700">✓ Full Access</td>
                    <td className="py-2.5 text-emerald-700">✓ Full Access</td>
                    <td className="py-2.5 text-emerald-700">✓ Full Access</td>
                    <td className="py-2.5 text-emerald-700">✓ Full Access</td>
                    <td className="py-2.5 text-emerald-700">✓ Full Access</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-bold text-emerald-800">FINANCE_CONTROLLER</td>
                    <td className="py-2.5 text-emerald-700">✓ Authorized</td>
                    <td className="py-2.5 text-slate-400">✗ Read Only</td>
                    <td className="py-2.5 text-emerald-700">✓ Refund Dispatch</td>
                    <td className="py-2.5 text-emerald-700">✓ Full Access</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-bold text-brand">OPS_INSPECTOR</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                    <td className="py-2.5 text-emerald-700">✓ Approve / Reject</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-bold text-amber-800">SUPPORT_AGENT</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                    <td className="py-2.5 text-slate-400">✗ Read Only</td>
                    <td className="py-2.5 text-emerald-700">✓ 30-Min Resolution</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                    <td className="py-2.5 text-slate-400">✗ Restricted</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-bold text-slate-700">READ_ONLY_AUDITOR</td>
                    <td className="py-2.5 text-slate-500">View Only</td>
                    <td className="py-2.5 text-slate-500">View Only</td>
                    <td className="py-2.5 text-slate-500">View Only</td>
                    <td className="py-2.5 text-slate-500">View Only</td>
                    <td className="py-2.5 text-slate-500">View Only</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Search Bar & Stats */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="relative flex-1 max-w-md">
            <SearchIcon className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
            <input
              type="text"
              placeholder="Search by name, email, department or role..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-[#FFFFFF] rounded-xl border border-line text-xs text-brand placeholder-subtle focus:outline-none focus:border-brand"
            />
          </div>

          <div className="text-xs text-subtle">
            Active Team Seats: <strong className="text-brand">{members.length}</strong> operators
          </div>
        </div>

        {/* Team Members Table */}
        <div className="bg-[#FFFFFF] rounded-2xl border border-line overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-sand border-b border-line text-subtle">
                  <th className="py-3 px-4 font-semibold">Team Member</th>
                  <th className="py-3 px-4 font-semibold">Assigned Role</th>
                  <th className="py-3 px-4 font-semibold">Department</th>
                  <th className="py-3 px-4 font-semibold">Contact</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-subtle">
                      <RefreshCwIcon className="w-5 h-5 animate-spin mx-auto text-brand" />
                      <p className="mt-2 text-xs">Loading admin team seats...</p>
                    </td>
                  </tr>
                ) : filteredMembers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-subtle">
                      No admin members matched your search.
                    </td>
                  </tr>
                ) : (
                  filteredMembers.map((member) => {
                    const roleMeta = ROLES_INFO[member.admin_role] || ROLES_INFO.OPS_INSPECTOR;
                    const isMe = !!myEmail && member.email.toLowerCase() === myEmail;

                    return (
                      <tr key={member.id} className="hover:bg-sand/60 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-brand text-accent-soft font-bold flex items-center justify-center uppercase text-xs shrink-0">
                              {member.name.charAt(0)}
                            </div>
                            <div>
                              <div className="font-bold text-brand flex items-center gap-1.5">
                                {member.name}
                                {isMe && (
                                  <span className="text-[10px] bg-accent-soft/20 text-[#8A571C] font-semibold px-1.5 py-0.2 rounded">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="text-subtle font-mono text-[11px]">{member.email}</div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <select
                            disabled={isMe}
                            title={isMe ? "Another super admin must change your role." : undefined}
                            value={member.admin_role}
                            onChange={(e) => handleRoleChange(member.id, e.target.value)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer border ${roleMeta.badgeClass} focus:outline-none`}
                          >
                            <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                            <option value="FINANCE_CONTROLLER">FINANCE_CONTROLLER</option>
                            <option value="OPS_INSPECTOR">OPS_INSPECTOR</option>
                            <option value="SUPPORT_AGENT">SUPPORT_AGENT</option>
                            <option value="READ_ONLY_AUDITOR">READ_ONLY_AUDITOR</option>
                          </select>
                        </td>

                        <td className="py-3.5 px-4 text-muted font-medium">
                          {member.department}
                        </td>

                        <td className="py-3.5 px-4 text-muted">
                          <div>{member.phone || "—"}</div>
                        </td>

                        <td className="py-3.5 px-4">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            {member.status}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                          <span className="text-xs text-subtle font-mono">
                            {member.last_active_at ? "Active" : "Invited"}
                          </span>
                          {!isMe && (<button
                            onClick={() => handleResetMfa(member)}
                            className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 text-amber-800 text-[11px] font-bold"
                          >
                            Reset 2FA
                          </button>)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {stepUpRetry && (
          <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
            <form
              onSubmit={submitStepUp}
              className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-line space-y-4"
            >
              <h3 className="text-sm font-bold text-brand">Confirm with your authenticator</h3>
              <p className="text-xs text-brand/70">This change needs a fresh 6-digit code (valid for 5 minutes).</p>
              <input
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="w-full px-3 py-2 rounded-xl border border-line bg-white text-xs text-brand font-mono tracking-widest text-center"
                placeholder="000000"
              />
              {stepUpError && <p className="text-xs text-red-700">{stepUpError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className="px-4 py-2 rounded-xl border border-line text-xs font-semibold text-brand"
                  onClick={() => {
                    setStepUpRetry(null);
                    setTotpCode("");
                    fetchMembers();
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={totpCode.length !== 6}
                  className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  Verify
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Invite Member Modal */}
        {showInviteModal && (
          <div className="fixed inset-0 z-50 bg-brand/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-[#FFFFFF] rounded-2xl border border-line shadow-2xl max-w-md w-full p-6 space-y-4 animate-scale-in">
              <div className="flex items-center justify-between pb-3 border-b border-line">
                <div className="flex items-center gap-2">
                  <KeyIcon className="w-4 h-4 text-accent" />
                  <h3 className="text-base font-serif font-bold text-brand">
                    Invite Administrator
                  </h3>
                </div>
                <button
                  onClick={() => setShowInviteModal(false)}
                  className="p-1 rounded-lg text-subtle hover:bg-[#F4F1EA]"
                >
                  <CloseIcon className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleInvite} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-brand mb-1">Full Legal Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Anand Murthy"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-line focus:outline-none focus:border-brand"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-brand mb-1">Corporate Email Address</label>
                  <input
                    type="email"
                    required
                    placeholder="name@payana.in"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-line focus:outline-none focus:border-brand"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-brand mb-1">Official Mobile Phone (+91)</label>
                  <input
                    type="tel"
                    placeholder="+91 98765 00000"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-line focus:outline-none focus:border-brand"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-brand mb-1">Administrative Role</label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-line bg-[#FFFFFF] focus:outline-none focus:border-brand"
                    >
                      <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                      <option value="FINANCE_CONTROLLER">FINANCE_CONTROLLER</option>
                      <option value="OPS_INSPECTOR">OPS_INSPECTOR</option>
                      <option value="SUPPORT_AGENT">SUPPORT_AGENT</option>
                      <option value="READ_ONLY_AUDITOR">READ_ONLY_AUDITOR</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-brand mb-1">Department</label>
                    <select
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-line bg-[#FFFFFF] focus:outline-none focus:border-brand"
                    >
                      <option value="Operations">Operations</option>
                      <option value="Treasury & Taxation">Treasury & Taxation</option>
                      <option value="Guest Support">Guest Support</option>
                      <option value="Executive">Executive</option>
                      <option value="Compliance">Compliance</option>
                    </select>
                  </div>
                </div>

                <div className="p-3 bg-sand rounded-xl border border-line text-[11px] text-muted">
                  🔒 A secure passwordless invite will be recorded. The recipient authenticates using their verified email OTP.
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(false)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold text-subtle hover:bg-[#F4F1EA]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={inviting}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-canvas hover:bg-brand-hover disabled:opacity-50"
                  >
                    {inviting ? "Inviting..." : "Confirm & Grant Access"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
}

