"use client";

import { useState, useEffect } from "react";
import {
  ShieldCheckIcon,
  SearchIcon,
  DownloadIcon,
  CheckCircle2Icon,
  CloseIcon,
  FileTextIcon,
} from "@/components/icons";
import { AuditLogEntry } from "@/app/api/admin/logs/route";

export default function AdminLogsPage() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState({ total: 0, financial: 0, property: 0, security: 0, dispute: 0, settings: 0 });
  const [selectedLog, setSelectedLog] = useState<AuditLogEntry | null>(null);
  const [toast, setToast] = useState<{ message: string; type: "success" | "info" } | null>(null);

  const showToast = (message: string, type: "success" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  };

  const loadLogs = async () => {
    try {
      const res = await fetch("/api/admin/logs");
      const data = await res.json();
      if (data.logs) {
        setLogs(data.logs);
        setCounts(data.counts);
      }
    } catch (err) {
      console.error("Failed to load audit logs:", err);
    }
  };

  useEffect(() => {
    loadLogs();
  }, []);

  const handleExportCsv = () => {
    const headers = ["Log ID", "Timestamp IST", "Category", "Event Type", "Actor", "Reference ID", "Description", "IP Address"];
    const rows = filteredLogs.map((l) => [
      l.id,
      `"${l.timestamp}"`,
      l.category.toUpperCase(),
      l.eventType,
      l.actor,
      `"${l.referenceId}"`,
      `"${l.description.replace(/"/g, '""')}"`,
      l.ipAddress,
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `payana_audit_security_logs_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast("✓ Audit log CSV successfully exported for compliance verification!");
  };

  const filteredLogs = logs.filter((l) => {
    const matchCat = categoryFilter === "all" || l.category === categoryFilter;
    const matchSearch =
      l.eventType.toLowerCase().includes(search.toLowerCase()) ||
      l.actor.toLowerCase().includes(search.toLowerCase()) ||
      l.referenceId.toLowerCase().includes(search.toLowerCase()) ||
      l.description.toLowerCase().includes(search.toLowerCase()) ||
      l.ipAddress.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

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
            <ShieldCheckIcon className="w-6 h-6 text-emerald-700" />
            Activity History &amp; Security Logs
          </h1>
          <p className="text-xs text-brand/60 mt-1">
            Complete record of staff actions, host payouts, property approvals, and settings updates.
          </p>
        </div>

        <button
          onClick={handleExportCsv}
          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-2 cursor-pointer"
        >
          <DownloadIcon className="w-4 h-4" />
          <span>Export Activity Log (CSV)</span>
        </button>
      </div>

      {/* 4 SUMMARY STAT CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Total Actions</div>
          <div className="text-xl font-bold font-serif text-brand mt-1">{counts.total}</div>
          <div className="text-[10px] text-brand/50 mt-0.5">Recorded in activity log</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Financial &amp; Payouts</div>
          <div className="text-xl font-bold font-serif text-blue-700 mt-1">{counts.financial}</div>
          <div className="text-[10px] text-blue-600 font-semibold mt-0.5">Disbursements &amp; holds</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Disputes &amp; Refunds</div>
          <div className="text-xl font-bold font-serif text-rose-700 mt-1">{counts.dispute}</div>
          <div className="text-[10px] text-rose-600 font-semibold mt-0.5">Refunds &amp; complaint actions</div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-line shadow-xs">
          <div className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">Log Security</div>
          <div className="text-xl font-bold font-serif text-emerald-700 mt-1 flex items-center gap-1">
            <span>100%</span>
            <CheckCircle2Icon className="w-4 h-4" />
          </div>
          <div className="text-[10px] text-emerald-600 font-semibold mt-0.5">Protected from editing</div>
        </div>
      </div>

      {/* SEARCH & FILTERS BAR */}
      <div className="bg-white p-4 rounded-2xl border border-line shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-96">
            <SearchIcon className="w-4 h-4 text-brand/40 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by event type, actor email, reference ID, or IP..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-sand border border-line text-xs text-brand focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "all", label: "All Logs" },
              { id: "financial", label: "Financial / Escrow" },
              { id: "property", label: "Property Approvals" },
              { id: "dispute", label: "Disputes" },
              { id: "security", label: "Security & Auth" },
              { id: "settings", label: "Settings & Banner" },
            ].map((cat) => (
              <button
                key={cat.id}
                onClick={() => setCategoryFilter(cat.id)}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  categoryFilter === cat.id
                    ? "bg-brand text-white shadow-xs"
                    : "bg-sand text-brand/70 hover:bg-line"
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* AUDIT LOG TABLE */}
      <div className="bg-white rounded-2xl border border-line shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-canvas text-brand/70 font-bold border-b border-line">
                <th className="py-3 px-4">Event ID / Time</th>
                <th className="py-3 px-4">Event Category</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Entity Reference</th>
                <th className="py-3 px-4">Audit Description</th>
                <th className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-sand/70 transition-colors">
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className="font-mono font-bold text-brand block">{log.id}</span>
                    <span className="text-[10px] text-brand/50">{log.timestamp}</span>
                  </td>

                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                        log.category === "financial"
                          ? "bg-blue-100 text-blue-800 border border-blue-300"
                          : log.category === "dispute"
                          ? "bg-rose-100 text-rose-800 border border-rose-300"
                          : log.category === "property"
                          ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                          : log.category === "settings"
                          ? "bg-amber-100 text-amber-800 border border-amber-300"
                          : "bg-purple-100 text-purple-800 border border-purple-300"
                      }`}
                    >
                      {log.eventType.replace(/_/g, " ")}
                    </span>
                  </td>

                  <td className="py-3 px-4">
                    <span className="font-bold text-brand block truncate max-w-xs">{log.actor}</span>
                    <span className="text-[10px] text-brand/50 font-mono">{log.ipAddress}</span>
                  </td>

                  <td className="py-3 px-4">
                    <span className="font-mono font-bold text-brand block truncate max-w-xs">
                      {log.referenceId}
                    </span>
                  </td>

                  <td className="py-3 px-4">
                    <p className="text-xs text-brand/80 line-clamp-2 max-w-md">
                      {log.description}
                    </p>
                  </td>

                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      onClick={() => setSelectedLog(log)}
                      className="px-2.5 py-1 bg-sand hover:bg-line text-brand rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>JSON</span>
                      <FileTextIcon className="w-3 h-3 text-emerald-700" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* JSON METADATA INSPECTION MODAL */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 border border-line shadow-2xl space-y-4 animate-scaleUp">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-brand flex items-center gap-2">
                  <ShieldCheckIcon className="w-4 h-4 text-emerald-700" />
                  <span>Audit Event Payload · {selectedLog.id}</span>
                </h3>
                <span className="text-[11px] text-brand/50 font-mono">{selectedLog.eventType}</span>
              </div>
              <button
                onClick={() => setSelectedLog(null)}
                className="p-1 rounded-lg hover:bg-gray-100 text-gray-500 cursor-pointer"
              >
                <CloseIcon className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-sand rounded-xl text-xs space-y-1">
              <div><strong>Timestamp:</strong> {selectedLog.timestamp}</div>
              <div><strong>Actor:</strong> {selectedLog.actor}</div>
              <div><strong>IP Address:</strong> {selectedLog.ipAddress}</div>
              <div><strong>Entity Ref:</strong> {selectedLog.referenceId}</div>
              <div><strong>Description:</strong> {selectedLog.description}</div>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-bold text-brand/60 uppercase tracking-wider">
                Cryptographic Metadata (JSONB):
              </span>
              <pre className="p-3 bg-brand text-emerald-300 font-mono text-[11px] rounded-xl overflow-x-auto max-h-48">
                {JSON.stringify(selectedLog.metadata, null, 2)}
              </pre>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setSelectedLog(null)}
                className="px-4 py-1.5 bg-brand text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

