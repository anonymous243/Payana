"use client";

import { useI18n } from "@/lib/i18n";
import { useDashboard } from "../_lib/context";

export type DashboardTabItem = {
  id: string;
  label: string;
  badge?: string;
  badgeColor?: string;
};

/** The dashboard sections, shared by the tab strip and the mobile (hamburger) menu. */
export function useDashboardTabItems(): DashboardTabItem[] {
  const { t } = useI18n();
  const { bookings, hostProfile, blockedDates, checkedInCount, chatUnread } = useDashboard();

  return [
        {
          id: "bookings",
          label: `${t("host.bookingsTab")} (${bookings.length})`,
        },
        {
          id: "messages",
          label: "Messages",
          badge: chatUnread > 0 ? `${chatUnread} unread` : undefined,
          badgeColor: "bg-accent-wash text-accent-ink",
        },
        {
          id: "calendar",
          label: t("host.calendarTab"),
          badge: blockedDates.length > 0 ? `${blockedDates.length} blocked` : undefined,
          badgeColor: "bg-accent-wash text-accent-ink",
        },
        {
          id: "ledger",
          label: t("host.ledgerTab"),
          badge: checkedInCount > 0 ? `${checkedInCount} pending` : undefined,
          badgeColor: "bg-success-wash text-[#166534]",
        },
        {
          id: "properties",
          label: t("host.propertiesTab"),
        },
        {
          id: "kyc",
          label: t("host.kycTab"),
          badge: hostProfile?.adminApproved
            ? "âœ“ Approved"
            : hostProfile?.kycStatus === "REJECTED"
            ? "Changes needed"
            : (hostProfile?.kycDocuments?.length || 0) > 0
            ? "Under Review"
            : "Action Needed",
          badgeColor: hostProfile?.adminApproved
            ? "bg-success-wash text-[#166534]"
            : hostProfile?.kycStatus === "REJECTED"
            ? "bg-danger-wash text-danger"
            : (hostProfile?.kycDocuments?.length || 0) > 0
            ? "bg-accent-wash text-accent-ink"
            : "bg-danger-wash text-danger",
        },
  ];
}

/**
 * Title of the open section. Switching sections happens only in the header's menu button,
 * on every screen size.
 */
export function DashboardTabs() {
  const { activeTab } = useDashboard();
  const tab = useDashboardTabItems().find((t) => t.id === activeTab);
  if (!tab) return null;

  return (
    <div className="flex items-center gap-3 border-b border-line pb-3">
      <h2 className="text-lg sm:text-xl font-bold text-brand">{tab.label}</h2>
      {tab.badge && (
        <span className={`px-2 py-0.5 rounded-full text-2xs font-black ${tab.badgeColor}`}>
          {tab.badge}
        </span>
      )}
    </div>
  );
}
