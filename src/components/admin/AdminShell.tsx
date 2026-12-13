"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { isAdminRole } from "@/lib/permissions";
import { usePathname, useRouter } from "next/navigation";
import {
  PayanaLogo,
  BarChartIcon,
  BuildingIcon,
  CalendarIcon,
  WalletIcon,
  AlertTriangleIcon,
  UsersIcon,
  SettingsIcon,
  SearchIcon,
  ShieldCheckIcon,
  LogOutIcon,
  TicketIcon,
  StarIcon,
  ActivityIcon,
  FileTextIcon,
  CloseIcon,
  KeyIcon,
  SlidersIcon,
  MailIcon,
  TrendingUpIcon,
} from "@/components/icons";

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  badgeType?: "gold" | "emerald" | "brick";
}

interface NavSection {
  title: string;
  items: NavItem[];
}

const DEMO_ROUTES: string[] = [];

const NAV_SECTIONS: NavSection[] = [
  {
    title: "OPERATIONS",
    items: [
      {
        name: "Overview",
        href: "/admin",
        icon: BarChartIcon,
      },
      {
        name: "Calendar & Rates",
        href: "/admin/calendar",
        icon: SlidersIcon,
      },
      {
        name: "Properties",
        href: "/admin/stays",
        icon: BuildingIcon,
      },
      {
        name: "Reservations",
        href: "/admin/bookings",
        icon: CalendarIcon,
        badge: "Live",
        badgeType: "emerald",
      },
      {
        name: "Reviews",
        href: "/admin/reviews",
        icon: StarIcon,
      },
      {
        name: "Communications",
        href: "/admin/messages",
        icon: MailIcon,
      },
      {
        name: "Support Inbox",
        href: "/admin/support",
        icon: MailIcon,
      },
      {
        name: "Reported Chats",
        href: "/admin/chats",
        icon: AlertTriangleIcon,
      },
    ],
  },
  {
    title: "FINANCE & PAYMENTS",
    items: [
      {
        name: "Payouts",
        href: "/admin/finance",
        icon: WalletIcon,
      },
      {
        name: "Payment Problems",
        href: "/admin/finance/payment-problems",
        icon: AlertTriangleIcon,
      },
      {
        name: "Settlement Check",
        href: "/admin/finance/settlements",
        icon: FileTextIcon,
      },
      {
        name: "Analytics",
        href: "/admin/analytics",
        icon: TrendingUpIcon,
      },
      {
        name: "Tax & Invoicing",
        href: "/admin/tax",
        icon: FileTextIcon,
        badge: "GST",
        badgeType: "emerald",
      },
      {
        name: "Promotions",
        href: "/admin/coupons",
        icon: TicketIcon,
        badge: "Active",
        badgeType: "emerald",
      },
    ],
  },
  {
    title: "SETTINGS & ACCESS",
    items: [
      {
        name: "Disputes & Refunds",
        href: "/admin/disputes",
        icon: AlertTriangleIcon,
      },
      {
        name: "KYC Review",
        href: "/admin/kyc",
        icon: ShieldCheckIcon,
      },
      {
        name: "Users & Verification",
        href: "/admin/users",
        icon: UsersIcon,
      },
      {
        name: "Team & Permissions",
        href: "/admin/team",
        icon: KeyIcon,
      },
      {
        name: "System Health",
        href: "/admin/health",
        icon: ActivityIcon,
        badge: "Online",
        badgeType: "emerald",
      },
      {
        name: "Activity History",
        href: "/admin/logs",
        icon: ShieldCheckIcon,
        badge: "Live",
        badgeType: "emerald",
      },
      {
        name: "Settings",
        href: "/admin/settings",
        icon: SettingsIcon,
      },
      {
        name: "My Password",
        href: "/admin/password",
        icon: KeyIcon,
      },
    ],
  },
];

const ROUTE_CONTEXT_MAP: Record<string, { title: string; section: string }> = {
  "/admin": { title: "Overview", section: "Operations" },
  "/admin/calendar": { title: "Calendar & Rates", section: "Operations" },
  "/admin/stays": { title: "Properties", section: "Operations" },
  "/admin/bookings": { title: "Reservations", section: "Operations" },
  "/admin/reviews": { title: "Reviews", section: "Operations" },
  "/admin/messages": { title: "Communications", section: "Operations" },
  "/admin/chats": { title: "Reported Chats", section: "Operations" },
  "/admin/support": { title: "Support Inbox", section: "Operations" },
  "/admin/finance": { title: "Payouts", section: "Finance" },
  "/admin/finance/payment-problems": { title: "Payment Problems", section: "Finance" },
  "/admin/finance/settlements": { title: "Settlement Check", section: "Finance" },
  "/admin/analytics": { title: "Analytics", section: "Finance" },
  "/admin/tax": { title: "Tax & Invoicing", section: "Finance" },
  "/admin/coupons": { title: "Promotions", section: "Finance" },
  "/admin/disputes": { title: "Disputes & Refunds", section: "Settings & Access" },
  "/admin/kyc": { title: "KYC Review", section: "Settings & Access" },
  "/admin/users": { title: "Users & Verification", section: "Settings & Access" },
  "/admin/team": { title: "Team & Permissions", section: "Settings & Access" },
  "/admin/health": { title: "System Health", section: "Settings & Access" },
  "/admin/logs": { title: "Activity History", section: "Settings & Access" },
  "/admin/settings": { title: "Settings", section: "Settings & Access" },
  "/admin/password": { title: "My Password", section: "Settings & Access" },
};

interface SearchItem {
  id: string;
  title: string;
  category: "PAGES" | "RESERVATIONS" | "PROPERTIES" | "TREASURY & TAX";
  href: string;
  subtext?: string;
  icon: any;
}

const GLOBAL_SEARCH_ITEMS: SearchItem[] = [
  // 1. Navigation Pages
  { id: "p-overview", title: "Overview", category: "PAGES", href: "/admin", subtext: "Main dashboard, earnings, and bookings summary", icon: BarChartIcon },
  { id: "p-calendar", title: "Calendar & Rates", category: "PAGES", href: "/admin/calendar", subtext: "Set holiday prices and block dates across stays", icon: SlidersIcon },
  { id: "p-properties", title: "Properties & Listings", category: "PAGES", href: "/admin/stays", subtext: "Review and approve new stay listings and documents", icon: BuildingIcon },
  { id: "p-reservations", title: "Bookings & Reservations", category: "PAGES", href: "/admin/bookings", subtext: "View all guest bookings, dates, and stay details", icon: CalendarIcon },
  { id: "p-reviews", title: "Guest Reviews", category: "PAGES", href: "/admin/reviews", subtext: "Review moderation & guest ratings", icon: StarIcon },
  { id: "p-messages", title: "Messages & Notifications", category: "PAGES", href: "/admin/messages", subtext: "Emails sent to guests and hosts", icon: MailIcon },
  { id: "p-support", title: "Support Inbox", category: "PAGES", href: "/admin/support", subtext: "Requests from guests and hosts: reply, assign, resolve", icon: MailIcon },
  { id: "p-chats", title: "Reported Chats", category: "PAGES", href: "/admin/chats", subtext: "Guest-host conversations that were reported or are disputed", icon: AlertTriangleIcon },
  { id: "p-payouts", title: "Payouts & Host Payments", category: "PAGES", href: "/admin/finance", subtext: "Send payments to hosts and download bank transfer files", icon: WalletIcon },
  { id: "p-payment-problems", title: "Payment Problems", category: "PAGES", href: "/admin/finance/payment-problems", subtext: "Underpaid, overpaid, late and failed-refund bookings", icon: AlertTriangleIcon },
  { id: "p-settlements", title: "Settlement Check", category: "PAGES", href: "/admin/finance/settlements", subtext: "Match what Razorpay paid into the bank against bookings and refunds", icon: FileTextIcon },
  { id: "p-analytics", title: "Performance & Analytics", category: "PAGES", href: "/admin/analytics", subtext: "Track room prices, revenue, and booking patterns", icon: TrendingUpIcon },
  { id: "p-tax", title: "Tax & Invoicing", category: "PAGES", href: "/admin/tax", subtext: "GST tax reports and customer invoices", icon: FileTextIcon },
  { id: "p-coupons", title: "Discounts & Promo Codes", category: "PAGES", href: "/admin/coupons", subtext: "Create discount codes and coupons", icon: TicketIcon },
  { id: "p-disputes", title: "Disputes & Refunds", category: "PAGES", href: "/admin/disputes", subtext: "Handle guest complaints and calculate refunds", icon: AlertTriangleIcon },
  { id: "p-kyc", title: "KYC Review", category: "PAGES", href: "/admin/kyc", subtext: "Review host identity and property documents", icon: ShieldCheckIcon },
  { id: "p-users", title: "Users & Host Verification", category: "PAGES", href: "/admin/users", subtext: "Verify guest and host accounts and bank details", icon: UsersIcon },
  { id: "p-team", title: "Team & Permissions", category: "PAGES", href: "/admin/team", subtext: "Admin permissions, role assignments & invites", icon: KeyIcon },
  { id: "p-health", title: "System Health", category: "PAGES", href: "/admin/health", subtext: "Check if database and photo storage are online", icon: ActivityIcon },
  { id: "p-logs", title: "Activity History", category: "PAGES", href: "/admin/logs", subtext: "Complete log of staff actions and updates", icon: ShieldCheckIcon },
  { id: "p-settings", title: "Platform Settings", category: "PAGES", href: "/admin/settings", subtext: "Set fees, payout rules, and website banners", icon: SettingsIcon },

  // 4. Treasury & Compliance
  { id: "t-gstr1", title: "Download GST Tax Report (CSV)", category: "TREASURY & TAX", href: "/admin/tax", subtext: "Complete GST tax report for bookings", icon: FileTextIcon },
  { id: "t-webhooks", title: "Payment Updates & Status", category: "TREASURY & TAX", href: "/admin/finance", subtext: "View Razorpay payment alerts and history", icon: WalletIcon },
];

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [, setCurrentTime] = useState("");
  const [isAuthorized, setIsAuthorized] = useState<boolean | null>(null);
  const [adminUser, setAdminUser] = useState({
    name: "",
    email: "",
    role: "ADMIN",
  });
  const [sessionTelemetry, setSessionTelemetry] = useState<{
    clientIp: string;
    country: string;
    userAgent: string;
    sessionExpiresAt?: string;
    sessionDuration?: string;
    idleTimeout?: string;
  }>({
    clientIp: "Resolving IP...",
    country: "IN",
    userAgent: "Browser Client",
    sessionDuration: "8 Hours (Absolute)",
    idleTimeout: "30 Minutes Idle",
  });

  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isAuthPage = pathname === "/admin/login" || pathname.startsWith("/admin/auth");

  // Determine current active page context
  const currentContext = ROUTE_CONTEXT_MAP[pathname] || {
    title: pathname.replace("/admin/", "").replace("-", " ").toUpperCase(),
    section: "Admin",
  };

  // Pre-filter search results
  const searchResults = searchQuery.trim()
    ? GLOBAL_SEARCH_ITEMS.filter((item) => {
        const q = searchQuery.toLowerCase().trim();
        return (
          item.title.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          (item.subtext && item.subtext.toLowerCase().includes(q))
        );
      }).slice(0, 8)
    : [];

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchResults.length > 0) {
      router.push(searchResults[0].href);
      setSearchFocused(false);
      setSearchQuery("");
      searchInputRef.current?.blur();
    } else if (searchQuery.trim()) {
      router.push(`/admin/bookings?search=${encodeURIComponent(searchQuery.trim())}`);
      setSearchFocused(false);
      setSearchQuery("");
      searchInputRef.current?.blur();
    }
  };

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleDateString("en-IN", {
          weekday: "short",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Kolkata",
        })
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 30000);
    return () => clearInterval(interval);
  }, []);

  // Keyboard Shortcuts: Ctrl+K / Cmd+K, ?, and Escape
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchFocused(true);
      } else if (
        e.key === "?" &&
        !["INPUT", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName)
      ) {
        e.preventDefault();
        setShortcutsModalOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setSearchFocused(false);
        setProfileDropdownOpen(false);
        setShortcutsModalOpen(false);
        setSecurityModalOpen(false);
        searchInputRef.current?.blur();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Close dropdowns when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setProfileDropdownOpen(false);
      }
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setSearchFocused(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Route Guard: Protect /admin routes from unauthorized access
  useEffect(() => {
    if (isAuthPage) {
      setIsAuthorized(true);
      return;
    }

    const verifyAdmin = async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          const userRole = data.user?.role ? String(data.user.role).toLowerCase() : "";
          if (data.authenticated && isAdminRole(userRole)) {
            setAdminUser({
              name: data.user.full_name || "Admin",
              email: data.user.email || "",
              role: (data.user.role || "ADMIN").toUpperCase(),
            });
            if (data.telemetry) {
              setSessionTelemetry(data.telemetry);
            }
            setIsAuthorized(true);
            return;
          }
        }
      } catch (err) {
        console.error("Admin verification error:", err);
      }

      setIsAuthorized(false);
      window.location.href = "/admin/login";
    };

    verifyAdmin();
  }, [pathname, isAuthPage]);

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    } catch {}
    window.location.href = "/admin/login";
  };

  if (isAuthPage) {
    return <>{children}</>;
  }

  if (isAuthorized === null) {
    return (
      <div className="min-h-screen bg-[#FAF9F5] flex flex-col items-center justify-center p-6 relative overflow-hidden select-none">
        {/* Soft Warm Ambient Horizon Glow */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(212,163,89,0.14)_0%,rgba(12,43,36,0.03)_40%,transparent_70%)] pointer-events-none" />

        <div className="flex flex-col items-center z-10 animate-in fade-in zoom-in-95 duration-500">
          {/* Orbital Halo with Floating Payana Crest */}
          <div className="relative flex items-center justify-center w-28 h-28 mb-5">
            {/* Ambient Soft Gold Breath */}
            <div className="absolute inset-0 rounded-full bg-accent-soft/20 blur-xl animate-pulse" />

            {/* Elegant Rotating Orbital Track */}
            <svg
              className="absolute inset-0 w-full h-full animate-spin [animation-duration:2.5s]"
              viewBox="0 0 100 100"
            >
              <circle
                cx="50"
                cy="50"
                r="44"
                fill="none"
                stroke="#EAE4D6"
                strokeWidth="2.5"
              />
              <circle
                cx="50"
                cy="50"
                r="44"
                fill="none"
                stroke="url(#payana-gold-gradient)"
                strokeWidth="2.5"
                strokeDasharray="70 200"
                strokeLinecap="round"
              />
              <defs>
                <linearGradient id="payana-gold-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#0C2B24" />
                  <stop offset="50%" stopColor="#D4A359" />
                  <stop offset="100%" stopColor="#E5B869" />
                </linearGradient>
              </defs>
            </svg>

            {/* Central Luxury Squircle Crest */}
            <div className="relative w-16 h-16 rounded-2xl overflow-hidden shadow-lg border border-accent-soft/40 bg-brand p-0.5">
              <img
                src="/images/payana-icon.png"
                alt="Payana"
                className="w-full h-full object-cover rounded-xl"
              />
            </div>
          </div>

          {/* Minimalist Brand Wordmark */}
          <div className="flex items-center gap-2 mb-2">
            <span className="font-serif text-xl font-bold tracking-tight text-brand">
              Payana
            </span>
            <span className="text-[10px] font-mono font-bold tracking-wider uppercase text-accent-soft bg-brand px-2 py-0.5 rounded-md">
              Desk
            </span>
          </div>

          {/* Whisper-Quiet Subtle Pulse */}
          <div className="flex items-center gap-1.5 mt-2">
            <span className="w-1.5 h-1.5 rounded-full bg-accent-soft animate-bounce [animation-delay:-0.3s]" />
            <span className="w-1.5 h-1.5 rounded-full bg-accent-soft animate-bounce [animation-delay:-0.15s]" />
            <span className="w-1.5 h-1.5 rounded-full bg-accent-soft animate-bounce" />
          </div>
        </div>
      </div>
    );
  }

  const getBadgeStyle = (type?: "gold" | "emerald" | "brick", isActive?: boolean) => {
    if (isActive) {
      return "bg-accent-soft text-brand border-accent-soft";
    }
    if (type === "gold") {
      return "bg-accent/20 text-[#FFD58A] border-accent/40";
    }
    if (type === "brick") {
      return "bg-danger/30 text-[#FECACA] border-danger/40";
    }
    return "bg-[#10B981]/20 text-[#A7F3D0] border-[#10B981]/40";
  };

  return (
    <div className="h-screen h-[100dvh] w-full bg-sand text-brand flex font-sans overflow-hidden">
      {/* ========================================================================= */}
      {/* 1. LUXURY FLOATING INSET SIDEBAR WITH CURVED RADIUS FOR ALL 4 CORNERS */}
      {/* ========================================================================= */}
      <aside className="hidden lg:flex w-72 bg-brand border border-brand-hover rounded-3xl flex-col shrink-0 my-3 ml-3.5 h-[calc(100dvh-1.5rem)] shadow-2xl z-30 overflow-hidden select-none">
        {/* BRAND EMBLEM HEADER */}
        <div className="px-5 py-4 border-b border-brand-hover/80 bg-brand/60 flex items-center justify-between shrink-0">
          <Link href="/admin" className="flex items-center gap-2.5 group">
            <img
              src="/images/payana-icon.png"
              alt="Payana"
              className="w-8 h-8 rounded-xl object-cover shadow-xs border border-accent-soft/40 group-hover:scale-105 transition-transform"
            />
            <div className="flex items-center gap-2">
              <span className="text-base font-bold text-white tracking-wide">Payana</span>
              <span className="text-[10px] font-mono font-extrabold bg-accent-soft/20 text-[#FFD58A] border border-accent-soft/40 px-2 py-0.5 rounded-md tracking-wider">
                ADMIN
              </span>
            </div>
          </Link>

          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" title="System Live" />
        </div>

        {/* CATEGORIZED NAVIGATION SECTIONS (CLEAN & CURVED) */}
        <div className="p-3 flex-1 space-y-3.5 overflow-y-auto overscroll-contain admin-scrollbar">
          {NAV_SECTIONS.map((section) => (
            <div key={section.title} className="space-y-1">
              <div className="px-3 py-0.5 text-[11px] font-mono font-bold tracking-wider uppercase text-accent-soft">
                {section.title}
              </div>
              {section.items.map((item) => {
                // Most specific nav entry wins (Payment Problems lives under /admin/finance).
                const isActive =
                  item.href === "/admin"
                    ? pathname === "/admin"
                    : pathname.startsWith(item.href) &&
                      !NAV_SECTIONS.some((sec) =>
                        sec.items.some((o) => o.href.length > item.href.length && pathname.startsWith(o.href))
                      );
                const Icon = item.icon;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs sm:text-sm transition-all ${
                      isActive
                        ? "bg-brand-hover text-white shadow-sm font-bold ring-1 ring-accent-soft/40"
                        : "text-[#C8D6D0] hover:bg-brand-hover/50 hover:text-white font-medium"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isActive ? (
                        <span className="w-1.5 h-3.5 rounded-full bg-accent-soft shrink-0" />
                      ) : null}
                      <Icon
                        className={`w-4 h-4 shrink-0 transition-colors ${
                          isActive ? "text-[#FFD58A]" : "text-[#A3B8B0]"
                        }`}
                      />
                      <span className="truncate whitespace-nowrap">{item.name}</span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isActive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-accent-soft animate-pulse" />
                      )}
                      {item.badge && (
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full font-bold border transition-colors ${getBadgeStyle(
                            item.badgeType,
                            isActive
                          )}`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>

        {/* SLIM FOOTER STATUS */}
        <div className="p-3 border-t border-brand-hover/80 bg-brand/80 flex items-center justify-between text-xs text-[#A3B8B0] shrink-0">
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>Payana Admin</span>
          </span>
          <span className="font-mono text-accent-soft text-xs">v2.4</span>
        </div>
      </aside>

      {/* ========================================================================= */}
      {/* 2. MOBILE DRAWER */}
      {/* ========================================================================= */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 bg-brand flex flex-col h-full shadow-2xl z-10 border-r border-brand-hover">
            <div className="p-4 border-b border-brand-hover flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img
                  src="/images/payana-icon.png"
                  alt="Payana"
                  className="w-8 h-8 rounded-xl object-cover shadow-xs border border-accent-soft/40"
                />
                <span className="text-sm font-bold text-white tracking-wide">Payana Admin</span>
              </div>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 rounded-lg text-[#A3B8B0] hover:text-white hover:bg-brand-hover"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 flex-1 space-y-4 overflow-y-auto overscroll-contain admin-scrollbar">
              {NAV_SECTIONS.map((section) => (
                <div key={section.title} className="space-y-1.5">
                  <div className="px-3 py-1 text-xs font-mono font-bold tracking-wider uppercase text-accent-soft">
                    {section.title}
                  </div>
                  {section.items.map((item) => {
                    const isActive =
                      item.href === "/admin"
                        ? pathname === "/admin"
                        : pathname.startsWith(item.href);
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm transition-all ${
                          isActive
                            ? "bg-brand-hover text-white border-l-4 border-accent-soft pl-3 font-bold"
                            : "text-[#C8D6D0] hover:bg-brand-hover/50 font-medium"
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <Icon className="w-4.5 h-4.5 text-[#FFD58A]" />
                          <span>{item.name}</span>
                        </div>
                        {item.badge && (
                          <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-accent-soft/20 text-[#FFD58A] border border-accent-soft/40">
                            {item.badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="p-4 border-t border-brand-hover bg-brand">
              <button
                onClick={handleLogout}
                className="w-full py-2 bg-rose-950/60 text-[#FECACA] font-bold text-xs rounded-xl border border-rose-800/60"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. MAIN WORKSPACE WITH CONTEXT BREADCRUMB IN TOP BAR */}
      {/* ========================================================================= */}
      <div className="flex-1 flex flex-col h-full min-w-0 bg-sand overflow-hidden">
        {/* TOP HEADER WRAPPER (PINNED FIRMLY AT TOP OF WORKSPACE) */}
        <div className="shrink-0 z-20 bg-sand pt-3 pb-2 px-3.5 lg:pl-2 lg:pr-3.5">
          <header className="bg-white/95 backdrop-blur-md border border-line rounded-2xl lg:rounded-3xl px-6 py-3 flex items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-4 flex-1 max-w-xl">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl text-brand hover:bg-sand border border-line"
            >
              <PayanaLogo className="h-5 w-auto" />
            </button>

            {/* CLEAN CURRENT PAGE LABEL (NO REDUNDANT CATEGORY TEXT) */}
            <div className="hidden sm:flex items-center gap-2 shrink-0">
              <span className="text-sm font-bold text-brand tracking-tight">
                {currentContext.title}
              </span>
            </div>

            {/* SEARCH INPUT & COMMAND PALETTE */}
            <div className="relative flex-1" ref={searchContainerRef}>
              <form onSubmit={handleSearchSubmit}>
                <SearchIcon className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 z-10" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Search bookings, stays or accounts... (Ctrl+K)"
                  value={searchQuery}
                  onFocus={() => setSearchFocused(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchFocused(true);
                  }}
                  className="w-full pl-10 pr-14 py-2.5 text-sm rounded-xl bg-sand border border-line text-brand placeholder-[#9CA3AF] focus:outline-hidden focus:bg-white focus:border-brand transition-all"
                />
                <button
                  type="button"
                  onClick={() => {
                    searchInputRef.current?.focus();
                    setSearchFocused(true);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#9CA3AF] bg-white px-2 py-0.5 rounded border border-line hover:text-brand"
                >
                  ⌘K
                </button>
              </form>

              {/* LIVE COMMAND PALETTE RESULTS DROPDOWN */}
              {searchFocused && searchQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 mt-2 bg-white rounded-2xl shadow-2xl border border-line py-2 z-50 animate-in fade-in duration-150 max-h-96 overflow-y-auto">
                  <div className="px-3.5 py-1.5 text-xs font-bold text-[#9CA3AF] uppercase tracking-wider flex items-center justify-between border-b border-sand">
                    <span>Results for "{searchQuery}"</span>
                    <span className="text-xs font-mono text-subtle">Press Enter to jump</span>
                  </div>

                  {searchResults.length > 0 ? (
                    <div className="py-1">
                      {searchResults.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.id}
                            href={item.href}
                            onClick={() => {
                              setSearchFocused(false);
                              setSearchQuery("");
                            }}
                            className="flex items-center justify-between px-3.5 py-2.5 hover:bg-sand transition-colors group"
                          >
                            <div className="flex items-center gap-2.5">
                              <div className="p-1.5 rounded-lg bg-[#EAF1EE] text-brand group-hover:bg-brand group-hover:text-white transition-colors">
                                <Icon className="w-4 h-4" />
                              </div>
                              <div>
                                <div className="text-sm font-bold text-brand">
                                  {item.title}
                                </div>
                                {item.subtext && (
                                  <div className="text-xs text-subtle">
                                    {item.subtext}
                                  </div>
                                )}
                              </div>
                            </div>
                            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-gray-100 text-subtle group-hover:bg-[#EAF1EE] group-hover:text-brand transition-colors">
                              {item.category}
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 text-center">
                      <div className="text-sm text-subtle">
                        No exact match for "<span className="font-semibold text-brand">{searchQuery}</span>"
                      </div>
                      <Link
                        href={`/admin/bookings?search=${encodeURIComponent(searchQuery)}`}
                        onClick={() => {
                          setSearchFocused(false);
                          setSearchQuery("");
                        }}
                        className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-bold hover:bg-brand-hover"
                      >
                        <SearchIcon className="w-3.5 h-3.5" />
                        <span>Search in Reservations Ledger →</span>
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* TOP RIGHT: EXECUTIVE ACTIONS & PROFILE PILL */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* PROFILE DROPDOWN TRIGGER (COMPACT SK AVATAR) */}
            <div className="relative" ref={dropdownRef}>
              <button
                onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                title={`${adminUser.name} (${adminUser.role}) - Click for options`}
                className="w-9 h-9 rounded-full bg-brand hover:bg-brand-hover text-accent-soft border-2 border-accent-soft/60 font-bold text-xs flex items-center justify-center shadow-md hover:scale-105 active:scale-95 transition-all cursor-pointer ring-2 ring-emerald-950/20"
              >
                SK
              </button>

              {/* DROPDOWN MENU - CLEAN PERSONAL SECURITY PROFILE */}
              {profileDropdownOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white rounded-2xl shadow-2xl border border-line py-2 z-50 animate-scale-in text-xs">
                  {/* Operator Identity Header */}
                  <div className="px-4 py-3 border-b border-line bg-gradient-to-br from-brand/5 to-transparent">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-brand text-sm">{adminUser.name}</div>
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    </div>
                    <div className="text-xs text-subtle font-mono mt-0.5">{adminUser.email}</div>
                    <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-mono font-bold bg-brand text-accent-soft px-2 py-0.5 rounded-full border border-accent-soft/30">
                        SUPER_ADMIN • L4
                      </span>
                      <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-bold border border-emerald-200">
                        Bangalore Gateway
                      </span>
                    </div>
                  </div>

                  {/* Personal Admin Utilities (Replaces duplicate sidebar tabs) */}
                  <div className="py-1.5 text-xs text-gray-700 space-y-0.5">
                    {/* 1. Switch to Traveler View */}
                    <Link
                      href="/?view=traveler"
                      target="_blank"
                      onClick={() => setProfileDropdownOpen(false)}
                      className="flex items-center justify-between px-4 py-2.5 hover:bg-[#F9FAFB] font-medium transition-colors group"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="p-1 rounded-md bg-brand/5 group-hover:bg-brand/10 text-brand">
                          <span className="text-sm">👁️</span>
                        </div>
                        <div>
                          <div className="text-brand font-semibold">Switch to Traveler View</div>
                          <div className="text-[11px] text-subtle">Preview live payana.in storefront</div>
                        </div>
                      </div>
                      <span className="text-gray-400 group-hover:text-brand text-xs">↗</span>
                    </Link>

                    {/* 2. Session IP & Security Clearance */}
                    <button
                      type="button"
                      onClick={() => {
                        setProfileDropdownOpen(false);
                        setSecurityModalOpen(true);
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-[#F9FAFB] font-medium transition-colors text-left group cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="p-1.5 rounded-md bg-emerald-50 group-hover:bg-emerald-100 text-emerald-700">
                          <ShieldCheckIcon className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-brand font-semibold">Session IP & Security Clearance</div>
                          <div className="text-[11px] text-subtle">TLS 1.3 • Bangalore Node • 2FA Active</div>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                        L4 Active
                      </span>
                    </button>

                    {/* 3. Keyboard Shortcuts Cheat Sheet */}
                    <button
                      type="button"
                      onClick={() => {
                        setProfileDropdownOpen(false);
                        setShortcutsModalOpen(true);
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-[#F9FAFB] font-medium transition-colors text-left group cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="p-1.5 rounded-md bg-accent-soft/10 group-hover:bg-accent-soft/20 text-[#8C6226]">
                          <KeyIcon className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-brand font-semibold">Keyboard Shortcuts Cheat Sheet</div>
                          <div className="text-[11px] text-subtle">Command Palette & quick jumps</div>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200 text-gray-600">
                        ?
                      </span>
                    </button>
                  </div>

                  {/* 4. Sign Out */}
                  <div className="border-t border-line pt-1">
                    <button
                      onClick={handleLogout}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-rose-700 hover:bg-rose-50 font-bold transition-colors text-xs cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <LogOutIcon className="w-4 h-4" />
                        <span>Sign Out of Admin Console</span>
                      </div>
                      <span className="text-[10px] font-mono uppercase text-rose-500 font-semibold">End Session</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        </div>

        {/* MAIN PAGE VIEW CANVAS SCROLL WRAPPER */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain scroll-smooth admin-content-scrollbar px-3.5 lg:pl-2 lg:pr-3.5">
          <main className="py-4 max-w-7xl w-full mx-auto pb-24">
            {DEMO_ROUTES.some((r) => pathname?.startsWith(r)) && (
              <div className="mb-4 rounded-xl border border-[#fca5a5] bg-danger-wash px-4 py-3 text-xs font-semibold text-danger">
                Demo screen: the data here is sample data and changes are not saved. Do not use it for real decisions.
              </div>
            )}
            {children}
          </main>
        </div>

        {/* SECURITY CLEARANCE & SESSION IP MODAL */}
        {securityModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="relative w-full max-w-lg bg-white rounded-3xl p-6 sm:p-7 shadow-2xl border border-line">
              <div className="flex items-center justify-between pb-4 border-b border-sand">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-2xl bg-brand text-accent-soft shadow-inner">
                    <ShieldCheckIcon className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-brand">Session IP & Security Clearance</h3>
                    <p className="text-xs text-subtle">Payana Hospitality Cloud • Bangalore Edge Node</p>
                  </div>
                </div>
                <button
                  onClick={() => setSecurityModalOpen(false)}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 cursor-pointer"
                >
                  <CloseIcon className="w-5 h-5" />
                </button>
              </div>

              <div className="mt-5 space-y-4 text-xs">
                <div className="bg-[#F8FAF9] p-4 rounded-2xl border border-[#E5EFE9] space-y-2.5">
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Operator Identity:</span>
                    <span className="font-bold text-brand">{adminUser.name} ({adminUser.email})</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Security Clearance:</span>
                    <span className="font-mono font-bold text-[#8C6226] bg-accent-soft/15 px-2 py-0.5 rounded border border-accent-soft/30">
                      {adminUser.role === "SUPER_ADMIN" ? "SUPER ADMIN" : `ROLE: ${adminUser.role}`}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Client Session IP:</span>
                    <span className="font-mono font-bold text-brand">{sessionTelemetry.clientIp} ({sessionTelemetry.country})</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">User Agent Telemetry:</span>
                    <span className="font-mono text-gray-700 text-[11px] truncate max-w-[240px]" title={sessionTelemetry.userAgent}>
                      {sessionTelemetry.userAgent}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Session Security Policy:</span>
                    <span className="text-brand font-mono text-[11px] font-semibold">
                      {sessionTelemetry.sessionDuration} • {sessionTelemetry.idleTimeout}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Authentication Authority:</span>
                    <span className="font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      HttpOnly HMAC Cookie + DB Session
                    </span>
                  </div>
                </div>

                <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl text-amber-900 leading-relaxed">
                  <div className="font-bold flex items-center gap-1.5 text-xs text-amber-950">
                    <AlertTriangleIcon className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Audit Trail & Governance Policy</span>
                  </div>
                  <p className="text-[11px] mt-1 text-amber-800">
                    All price overrides, bulk calendar changes, escrow disbursements, and dispute settlements are recorded with your account and IP address in the append-only audit log.
                  </p>
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button
                  onClick={() => setSecurityModalOpen(false)}
                  className="px-5 py-2.5 bg-brand hover:bg-brand-hover text-accent-soft text-xs font-bold rounded-xl transition shadow-md cursor-pointer"
                >
                  Close Clearance Inspector
                </button>
              </div>
            </div>
          </div>
        )}

        {/* KEYBOARD SHORTCUTS CHEAT SHEET MODAL */}
        {shortcutsModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="relative w-full max-w-lg bg-white rounded-3xl p-6 sm:p-7 shadow-2xl border border-line">
              <div className="flex items-center justify-between pb-4 border-b border-sand">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-2xl bg-brand text-accent-soft shadow-inner">
                    <KeyIcon className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-brand">Keyboard Shortcuts Cheat Sheet</h3>
                    <p className="text-xs text-subtle">Fast navigation & control inside Payana Admin Desk</p>
                  </div>
                </div>
                <button
                  onClick={() => setShortcutsModalOpen(false)}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 cursor-pointer"
                >
                  <CloseIcon className="w-5 h-5" />
                </button>
              </div>

              <div className="mt-5 space-y-4 text-xs">
                <div>
                  <div className="font-bold text-brand text-[11px] uppercase tracking-wider mb-2 text-gray-400">
                    Global System Hotkeys
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between p-2 rounded-xl bg-gray-50 border border-gray-100">
                      <span className="text-gray-700 font-medium">Open Global Search & Command Palette</span>
                      <span className="font-mono text-xs bg-white px-2 py-0.5 rounded border border-gray-200 text-brand font-bold">Ctrl + K / ⌘K</span>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-xl bg-gray-50 border border-gray-100">
                      <span className="text-gray-700 font-medium">Toggle Shortcuts Cheat Sheet</span>
                      <span className="font-mono text-xs bg-white px-2 py-0.5 rounded border border-gray-200 text-brand font-bold">?</span>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-xl bg-gray-50 border border-gray-100">
                      <span className="text-gray-700 font-medium">Close Active Modal / Dropdown</span>
                      <span className="font-mono text-xs bg-white px-2 py-0.5 rounded border border-gray-200 text-brand font-bold">Esc</span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-bold text-brand text-[11px] uppercase tracking-wider mb-2 text-gray-400">
                    Quick Desk Navigation
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Link
                      href="/admin"
                      onClick={() => setShortcutsModalOpen(false)}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8FAF9] border border-[#E5EFE9] hover:bg-[#EAF1EE] transition"
                    >
                      <span className="text-brand font-semibold">Overview Desk</span>
                      <span className="font-mono text-[10px] text-gray-500 font-bold bg-white px-1.5 py-0.5 rounded border border-gray-200">/admin</span>
                    </Link>
                    <Link
                      href="/admin/calendar"
                      onClick={() => setShortcutsModalOpen(false)}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8FAF9] border border-[#E5EFE9] hover:bg-[#EAF1EE] transition"
                    >
                      <span className="text-brand font-semibold">Multi-Calendar</span>
                      <span className="font-mono text-[10px] text-gray-500 font-bold bg-white px-1.5 py-0.5 rounded border border-gray-200">/calendar</span>
                    </Link>
                    <Link
                      href="/admin/bookings"
                      onClick={() => setShortcutsModalOpen(false)}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8FAF9] border border-[#E5EFE9] hover:bg-[#EAF1EE] transition"
                    >
                      <span className="text-brand font-semibold">Reservations</span>
                      <span className="font-mono text-[10px] text-gray-500 font-bold bg-white px-1.5 py-0.5 rounded border border-gray-200">/bookings</span>
                    </Link>
                    <Link
                      href="/admin/finance"
                      onClick={() => setShortcutsModalOpen(false)}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[#F8FAF9] border border-[#E5EFE9] hover:bg-[#EAF1EE] transition"
                    >
                      <span className="text-brand font-semibold">Escrow & Payouts</span>
                      <span className="font-mono text-[10px] text-gray-500 font-bold bg-white px-1.5 py-0.5 rounded border border-gray-200">/finance</span>
                    </Link>
                  </div>
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button
                  onClick={() => setShortcutsModalOpen(false)}
                  className="px-5 py-2.5 bg-brand hover:bg-brand-hover text-accent-soft text-xs font-bold rounded-xl transition shadow-md cursor-pointer"
                >
                  Got It
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
