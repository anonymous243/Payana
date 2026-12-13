"use client";

import { useHostDashboard } from "./_lib/useHostDashboard";
import { HostDashboardContext } from "./_lib/context";
import { DashboardHeader } from "./_components/DashboardHeader";
import { DashboardSummary } from "./_components/DashboardSummary";
import { DashboardTabs } from "./_components/DashboardTabs";
import { BookingsTab } from "./_components/BookingsTab";
import { MessagesTab } from "./_components/MessagesTab";
import { CalendarTab } from "./_components/CalendarTab";
import { PayoutsTab } from "./_components/PayoutsTab";
import { PropertiesTab } from "./_components/PropertiesTab";
import { KycTab } from "./_components/KycTab";
import { GuestDetailsModal } from "./_components/GuestDetailsModal";
import { DateEditorModal } from "./_components/DateEditorModal";
import { EditBankModal } from "./_components/EditBankModal";

export default function HostDashboardPage() {
  const dashboard = useHostDashboard();
  const { activeTab } = dashboard;

  return (
    <HostDashboardContext.Provider value={dashboard}>
      <div className="min-h-screen bg-canvas text-brand flex flex-col font-sans animate-in fade-in duration-300">
        <DashboardHeader />
        <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 space-y-8">
          <DashboardSummary />
          <DashboardTabs />
          {activeTab === "bookings" && <BookingsTab />}
          {activeTab === "messages" && <MessagesTab />}
          {activeTab === "calendar" && <CalendarTab />}
          {activeTab === "ledger" && <PayoutsTab />}
          {activeTab === "properties" && <PropertiesTab />}
          {activeTab === "kyc" && <KycTab />}
        </main>
        <GuestDetailsModal />
        <DateEditorModal />
        <EditBankModal />
      </div>
    </HostDashboardContext.Provider>
  );
}
