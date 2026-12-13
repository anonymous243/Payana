"use client";

import { ShieldCheckIcon, CloseIcon } from "@/components/icons";
import { useDashboard } from "../_lib/context";

export function GuestDetailsModal() {
  const {
    inspectingGuest,
    setInspectingGuest,
  } = useDashboard();
  if (!inspectingGuest) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-xl border border-line space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-[#eee]">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon className="w-5 h-5 text-success" />
            <h3 className="font-serif font-bold text-lg text-brand">
              Guest details
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setInspectingGuest(null)}
            className="p-1 rounded-full hover:bg-sand-deep"
          >
            <CloseIcon className="w-5 h-5 text-subtle" />
          </button>
        </div>

        <div className="flex items-center gap-4 p-4 rounded-2xl bg-sand border border-line">
          {inspectingGuest.guestAvatar ? (
            <img loading="lazy" decoding="async" src={inspectingGuest.guestAvatar} alt={inspectingGuest.guestName} className="w-16 h-16 rounded-full object-cover border-2 border-brand" />
          ) : (
            <span className="w-16 h-16 rounded-full border-2 border-brand bg-sand-deep flex items-center justify-center font-serif font-bold text-xl text-brand">
              {String(inspectingGuest.guestName || "G").trim().charAt(0).toUpperCase()}
            </span>
          )}
          <div>
            <h4 className="font-bold text-base text-brand">{inspectingGuest.guestName}</h4>
            <div className="text-xs text-subtle mt-0.5">Booking #{inspectingGuest.id}</div>
            <div className="text-xs text-[#2b6555] font-semibold mt-1">
              📞 {inspectingGuest.guestPhone}
            </div>
          </div>
        </div>

        <p className="text-xs text-subtle">
          Check the guest’s original photo ID at check-in. Payana does not verify guest IDs and does not share ID numbers with hosts.
        </p>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setInspectingGuest(null)}
            className="btn btn-primary btn-md"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
