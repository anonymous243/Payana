"use client";

import React, { useCallback, useState } from "react";
import {
  WalletIcon,
  ShieldCheckIcon,
  CheckCircle2Icon,
  CloseIcon,
  ZapIcon,
  RefreshCwIcon,
} from "@/components/icons";
import { PayoutQueue } from "@/components/admin/PayoutQueue";

export default function AdminFinancePage() {
  const [toast, setToast] = useState<{ message: string; type: "success" | "info" } | null>(null);

  // Webhooks Reconciliation Tab State
  const [activeFinanceTab, setActiveFinanceTab] = useState<"payouts" | "webhooks">("payouts");
  const [webhookEvents, setWebhookEvents] = useState<any[]>([]);
  const [loadingWebhooks, setLoadingWebhooks] = useState(false);
  const [replayingEventId, setReplayingEventId] = useState<string | null>(null);
  const [selectedWebhookPayload, setSelectedWebhookPayload] = useState<any | null>(null);

  const showToast = useCallback((message: string, type: "success" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 6000);
  }, []);

  const fetchWebhooks = async () => {
    setLoadingWebhooks(true);
    try {
      const res = await fetch("/api/admin/finance/webhooks");
      const data = await res.json();
      if (data.events) setWebhookEvents(data.events);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingWebhooks(false);
    }
  };

  const handleReplayWebhook = async (eventId: string) => {
    setReplayingEventId(eventId);
    try {
      const res = await fetch("/api/admin/finance/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_id: eventId }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        fetchWebhooks();
      } else {
        showToast(data.error || "Replay failed", "info");
      }
    } catch (err: any) {
      showToast(err.message, "info");
    } finally {
      setReplayingEventId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          className={`fixed top-14 right-6 z-50 max-w-md px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2 text-xs font-semibold border ${
            toast.type === "success"
              ? "bg-brand border-emerald-500 text-white"
              : "bg-white border-rose-300 text-rose-800"
          }`}
        >
          <CheckCircle2Icon className="w-4 h-4 shrink-0" />
          <span>{toast.message}</span>
        </div>
      )}

      {/* HEADER */}
      <div className="bg-white p-6 rounded-2xl border border-line shadow-xs">
        <h1 className="text-2xl font-serif font-bold text-brand flex items-center gap-2.5">
          <WalletIcon className="w-6 h-6 text-emerald-700" />
          Host Payouts
        </h1>
        <p className="text-xs text-brand/60 mt-1 flex items-center gap-1.5">
          <ShieldCheckIcon className="w-4 h-4 text-emerald-600" />
          Payouts are created after a stay is completed. Batch them, have a second admin approve and download the bank
          file, then record each UTR.
        </p>
      </div>

      {/* TAB NAVIGATION */}
      <div className="flex items-center gap-2 border-b border-line pb-2">
        <button
          onClick={() => setActiveFinanceTab("payouts")}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeFinanceTab === "payouts"
              ? "bg-brand text-white shadow-xs"
              : "bg-white text-brand border border-line hover:bg-sand"
          }`}
        >
          Host Payouts
        </button>
        <button
          onClick={() => {
            setActiveFinanceTab("webhooks");
            fetchWebhooks();
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
            activeFinanceTab === "webhooks"
              ? "bg-brand text-white shadow-xs"
              : "bg-white text-brand border border-line hover:bg-sand"
          }`}
        >
          <ZapIcon className="w-3.5 h-3.5 text-accent" />
          <span>Payment Gateway Updates</span>
        </button>
      </div>

      {activeFinanceTab === "payouts" ? (
      <PayoutQueue onToast={showToast} />
      ) : (
      /* RAZORPAY WEBHOOKS & SETTLEMENT RECONCILIATION STREAM */
      <div className="bg-white rounded-2xl border border-line shadow-xs overflow-hidden space-y-4">
        <div className="p-5 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-brand flex items-center gap-2">
              <ZapIcon className="w-4 h-4 text-accent" />
              <span>Razorpay Webhooks & Concurrency Ledger</span>
              <span className="text-[11px] font-mono text-brand/50 bg-sand px-2 py-0.5 rounded border border-line">
                HMAC-SHA256 Guarded
              </span>
            </h2>
            <p className="text-xs text-brand/60 mt-0.5">
              Live ingest of Razorpay asynchronous events. Replay missed webhooks to recover orphan holds or late captures.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={fetchWebhooks}
              disabled={loadingWebhooks}
              className="px-3.5 py-1.5 bg-sand hover:bg-line text-brand rounded-xl text-xs font-bold transition-colors border border-line flex items-center gap-1.5"
            >
              <RefreshCwIcon className={`w-3.5 h-3.5 ${loadingWebhooks ? "animate-spin" : ""}`} />
              <span>Refresh Events</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-canvas text-brand/70 font-bold border-b border-line">
                <th className="py-3 px-4">Event ID & Timestamp</th>
                <th className="py-3 px-4">Event Type</th>
                <th className="py-3 px-4">Payment & Order ID</th>
                <th className="py-3 px-4">Amount</th>
                <th className="py-3 px-4">Signature & Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loadingWebhooks ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-subtle">
                    <RefreshCwIcon className="w-5 h-5 animate-spin mx-auto text-brand" />
                    <p className="mt-2 text-xs">Loading webhook stream...</p>
                  </td>
                </tr>
              ) : webhookEvents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-subtle">
                    No webhook events recorded yet. Trigger a checkout test to view live events.
                  </td>
                </tr>
              ) : (
                webhookEvents.map((evt) => (
                  <tr key={evt.id} className="hover:bg-sand/60 transition-colors">
                    <td className="py-3.5 px-4 font-mono font-bold text-brand">
                      {evt.event_id}
                      <div className="text-[10px] text-subtle font-sans">
                        {new Date(evt.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          evt.event_type.includes("captured") || evt.event_type.includes("paid")
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : evt.event_type.includes("failed")
                            ? "bg-rose-50 text-rose-800 border border-rose-200"
                            : "bg-blue-50 text-blue-800 border border-blue-200"
                        }`}
                      >
                        {evt.event_type}
                      </span>
                    </td>

                    <td className="py-3.5 px-4 font-mono text-brand">
                      <div>{evt.payment_id || "—"}</div>
                      <div className="text-[10px] text-subtle">{evt.order_id || "—"}</div>
                    </td>

                    <td className="py-3.5 px-4 font-bold text-emerald-800 font-mono">
                      ₹{Number(evt.amount_inr || 0).toLocaleString("en-IN")}
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <ShieldCheckIcon className="w-3 h-3 text-emerald-600" />
                          Valid HMAC
                        </span>
                        <span className="font-mono text-[10px] text-subtle">
                          {evt.status}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right space-x-2">
                      <button
                        onClick={() => setSelectedWebhookPayload(evt.payload)}
                        className="px-2.5 py-1 bg-white hover:bg-sand text-brand border border-line rounded-lg text-xs font-bold"
                      >
                        Payload
                      </button>
                      <button
                        disabled={replayingEventId === evt.event_id}
                        onClick={() => handleReplayWebhook(evt.event_id)}
                        className="px-2.5 py-1 bg-brand hover:bg-brand-hover text-white rounded-lg text-xs font-bold transition-all disabled:opacity-50"
                      >
                        {replayingEventId === evt.event_id ? "Replaying..." : "Replay"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* ========================================================================= */}
      {/* WEBHOOK RAW PAYLOAD MODAL */}
      {/* ========================================================================= */}
      {selectedWebhookPayload && (
        <div className="fixed inset-0 z-50 overflow-hidden bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-line space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-line">
              <div className="flex items-center gap-2">
                <ZapIcon className="w-4 h-4 text-accent" />
                <h3 className="text-sm font-bold text-brand">Raw Razorpay Webhook Ingest</h3>
              </div>
              <button
                onClick={() => setSelectedWebhookPayload(null)}
                className="p-1 rounded-lg text-subtle hover:bg-sand"
              >
                <CloseIcon className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-4 rounded-xl bg-brand text-accent-soft text-xs font-mono overflow-x-auto max-h-96">
              {typeof selectedWebhookPayload === "string"
                ? selectedWebhookPayload
                : JSON.stringify(selectedWebhookPayload, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
