"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PayanaLogo, CloseIcon } from "@/components/icons";
import { useDashboard } from "../_lib/context";
import { useDashboardTabItems } from "./DashboardTabs";

async function signOut() {
  // End the session on the server (clearing browser storage alone left it signed in).
  await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
  window.location.href = "/host/login";
}

export function DashboardHeader() {
  const {
    hostName,
    notificationToast,
    setNotificationToast,
    activeTab,
    setActiveTab,
  } = useDashboard();
  const tabs = useDashboardTabItems();
  const [menuOpen, setMenuOpen] = useState(false);

  // An old in-browser notification list (sample WhatsApp/booking alerts, not real data) could
  // still be stored on this device. It is no longer used: remove it.
  useEffect(() => {
    try {
      localStorage.removeItem("payana_app_notifications");
    } catch {}
  }, []);

  // Close the menu with Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <>
    {/* Toast Notification */}
    {notificationToast && (
      <div className="fixed top-5 right-5 z-50 bg-brand text-white px-5 py-3.5 rounded-2xl shadow-xl border border-[#2b6555] flex items-center gap-3 animate-in fade-in slide-in-from-top-4 duration-300 max-w-md">
        <span className="w-2.5 h-2.5 rounded-full bg-accent-soft" />
        <p className="text-xs sm:text-sm font-medium">{notificationToast}</p>
        <button
          type="button"
          onClick={() => setNotificationToast(null)}
          className="ml-auto text-white/70 hover:text-white"
        >
          <CloseIcon className="w-4 h-4" />
        </button>
      </div>
    )}

    {/* Top Host Navigation Bar */}
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line">
      <div className="px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-4 sm:gap-6">
          <Link href="/" className="hover:opacity-90">
            <PayanaLogo className="h-9" />
          </Link>
          <span className="hidden md:inline-flex items-center px-3 py-1 rounded-full bg-sand-deep text-brand text-xs font-bold">
            Host dashboard
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="text-right hidden md:block">
            <div className="text-xs font-bold text-brand">{hostName}</div>
          </div>

          <Link
            href="/host/onboard"
            className="hidden md:flex btn btn-primary btn-sm items-center gap-1.5"
          >
            <span>+ Add Listing</span>
          </Link>

          {/* Menu button: the only navigation between dashboard sections, on every screen size */}
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            className="w-10 h-10 flex items-center justify-center text-brand rounded-xl hover:bg-sand transition-colors"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="host-dashboard-menu"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              {menuOpen ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {/* Menu: full width on phones, a panel under the button on larger screens */}
      {menuOpen && (
        <>
        <button
          type="button"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={() => setMenuOpen(false)}
          className="hidden md:block fixed inset-0 top-[4.5rem] cursor-default"
        />
        <nav
          id="host-dashboard-menu"
          aria-label="Host dashboard"
          className="relative border-t border-line bg-white px-4 py-4 space-y-4 max-h-[calc(100vh-4.5rem)] overflow-y-auto animate-in slide-in-from-top duration-200 md:absolute md:right-4 lg:right-8 md:top-full md:mt-2 md:w-80 md:rounded-2xl md:border md:shadow-xl"
        >
          {hostName && (
            <div className="px-3 text-xs font-bold text-subtle">
              Signed in as <span className="text-brand">{hostName}</span>
            </div>
          )}

          <div className="space-y-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id as any);
                  setMenuOpen(false);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                aria-current={activeTab === tab.id ? "page" : undefined}
                className={`w-full flex items-center justify-between gap-2 px-3 py-3 rounded-xl text-sm font-semibold text-left transition-colors ${
                  activeTab === tab.id ? "bg-sand text-brand" : "text-[#253833] hover:bg-sand"
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className={`px-2 py-0.5 rounded-full text-2xs font-black ${tab.badgeColor}`}>
                    {tab.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="pt-4 border-t border-line space-y-2">
            <Link
              href="/account"
              onClick={() => setMenuOpen(false)}
              className="btn btn-secondary btn-md block w-full text-center"
            >
              Profile &amp; Account
            </Link>
            <Link
              href="/host/onboard"
              onClick={() => setMenuOpen(false)}
              className="btn btn-primary btn-md block w-full text-center"
            >
              + Add Listing
            </Link>
            <Link
              href="/support"
              onClick={() => setMenuOpen(false)}
              className="btn btn-secondary btn-md block w-full text-center"
            >
              Help &amp; support
            </Link>
            <button
              type="button"
              onClick={signOut}
              className="w-full text-sm font-semibold px-3 py-2.5 rounded-xl border border-line text-accent-ink hover:bg-[#fff7f5] transition-colors"
            >
              Sign Out
            </button>
          </div>
        </nav>
        </>
      )}
    </header>
    </>
  );
}
