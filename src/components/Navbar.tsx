"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  PayanaLogo,
  UserIcon,
  ChevronDownIcon,
  ShieldCheckIcon,
  SparklesIcon,
  LogOutIcon,
  HomestayIcon,
} from "./icons";
import { LanguageSelector } from "./LanguageSelector";
import { useI18n } from "@/lib/i18n";

interface NavbarProps {
  onOpenSignIn: () => void;
  onOpenListProperty: () => void;
  activeNav?: string;
  onNavClick?: (nav: string) => void;
}

const menuItem = "flex items-center gap-2.5 w-full text-left px-4 py-2.5 rounded-xl text-sm text-ink hover:bg-sand transition-colors";

export function Navbar({ onOpenSignIn, activeNav = "Stays" }: NavbarProps) {
  const { t } = useI18n();
  const [staysDropdownOpen, setStaysDropdownOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState<{ name: string; role: string; phoneOrEmail?: string; avatarUrl?: string | null } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const cleanName = (user?.name || "User").replace(/\s*\(Admin\)/gi, "").trim();
  const isAdmin = ["super_admin", "finance", "ops_inspector", "support", "read_only"].includes(user?.role || "");
  const isHost = user?.role === "host";

  useEffect(() => {
    const sync = async () => {
      // Signed-in state comes only from the server session, never from browser storage.
      try {
        const res = await fetch("/api/auth/me", { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.user) {
            setUser({
              name: data.user.full_name,
              role: data.user.role,
              phoneOrEmail: data.user.email || data.user.phone,
              avatarUrl: data.user.avatar_url || null,
            });
            return;
          }
        }
      } catch {}
      setUser(null);
    };
    sync();
    window.addEventListener("payana_guest_auth_changed", sync);
    return () => window.removeEventListener("payana_guest_auth_changed", sync);
  }, []);

  // Close the account menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const handleSignOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {}
    localStorage.removeItem("payana_guest_user");
    setUser(null);
    setMenuOpen(false);
    window.dispatchEvent(new Event("payana_guest_auth_changed"));
  };

  const close = () => setMenuOpen(false);

  const navLinks = [
    { name: t("nav.stays"), hasDropdown: true, href: "/stays" },
    { name: t("nav.whyPayana"), hasDropdown: false, href: "/why-choose-payana" },
  ];

  return (
    <>
      {isAdmin && (
        <aside aria-label="Admin Status" className="w-full bg-brand text-accent-soft text-xs font-medium py-2 px-4 border-b border-accent-soft/30 relative z-50">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span className="text-white/90">
                You are currently in <strong className="text-accent-soft">Traveler Preview</strong> as Administrator (<span className="text-white font-semibold">{cleanName}</span>)
              </span>
            </div>
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 px-3.5 py-1 bg-accent-soft text-brand hover:bg-[#c99547] rounded-full text-xs font-bold transition shadow-xs"
            >
              <span>Return to Dedicated Admin Dashboard</span>
              <span>→</span>
            </Link>
          </div>
        </aside>
      )}
      <header className="sticky top-0 z-40 w-full bg-white/90 backdrop-blur-md transition-all shadow-[0_1px_4px_rgba(0,0,0,0.03)] border-b border-[#e5efe9]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          {/* Brand Logo */}
          <div className="flex items-center gap-8">
            <Link href="/" className="flex items-center focus:outline-none transition-transform hover:scale-[1.02]">
              <PayanaLogo className="h-8 sm:h-10" />
            </Link>
          </div>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-1 xl:gap-2">
            {navLinks.map((link) => (
              <div key={link.name} className="relative">
                {link.hasDropdown ? (
                  <button
                    type="button"
                    onClick={() => setStaysDropdownOpen(!staysDropdownOpen)}
                    className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full text-sm font-medium transition-colors ${
                      activeNav === link.name ? "text-brand font-semibold" : "text-[#4a5854] hover:text-brand hover:bg-[#f6f4ee]"
                    }`}
                  >
                    <span>{link.name}</span>
                    <ChevronDownIcon
                      className={`w-3.5 h-3.5 transition-transform duration-200 text-[#6a7874] ${staysDropdownOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                ) : (
                  <Link
                    href={link.href || "/stays"}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-full text-sm font-medium text-[#4a5854] hover:text-brand hover:bg-[#f6f4ee] transition-colors"
                  >
                    {link.name}
                  </Link>
                )}

                {link.hasDropdown && staysDropdownOpen && (
                  <div
                    className="absolute left-0 mt-2 w-56 bg-white rounded-2xl shadow-xl border border-[#eeeae0] py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150"
                    onMouseLeave={() => setStaysDropdownOpen(false)}
                  >
                    <Link href="/stays" onClick={() => setStaysDropdownOpen(false)} className="block px-4 py-2.5 text-sm font-semibold text-brand hover:bg-sand transition-colors border-b border-[#f4efe4]">
                      {t("nav.allStays")} →
                    </Link>
                    <Link href="/stays?category=homestays" onClick={() => setStaysDropdownOpen(false)} className="block px-4 py-2 text-sm text-[#1e2d29] hover:bg-sand transition-colors">
                      {t("nav.homestays")}
                    </Link>
                    <Link href="/stays?category=heritage" onClick={() => setStaysDropdownOpen(false)} className="block px-4 py-2 text-sm text-[#1e2d29] hover:bg-sand transition-colors">
                      {t("nav.heritageHavelis")}
                    </Link>
                    <Link href="/stays?category=nature" onClick={() => setStaysDropdownOpen(false)} className="block px-4 py-2 text-sm text-[#1e2d29] hover:bg-sand transition-colors">
                      {t("nav.natureRetreats")}
                    </Link>
                    <Link href="/stays?category=villas" onClick={() => setStaysDropdownOpen(false)} className="block px-4 py-2 text-sm text-[#1e2d29] hover:bg-sand transition-colors">
                      {t("nav.privatePoolVillas")}
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </nav>

          {/* Right side: host link, language, account menu */}
          <div className="flex items-center gap-1 sm:gap-2">
            <Link
              href={isHost ? "/host/dashboard" : "/host/login"}
              prefetch={true}
              className="hidden lg:flex items-center gap-2 px-3.5 min-h-10 rounded-full text-sm font-semibold text-brand hover:bg-sand transition-colors"
            >
              <HomestayIcon className="w-4 h-4" />
              {isHost ? t("nav.hostDashboard") : t("nav.listProperty")}
            </Link>

            <LanguageSelector />

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen(!menuOpen)}
                className={`flex items-center gap-2.5 pl-3.5 pr-1.5 h-10 rounded-full border bg-white transition-all hover:shadow-md ${
                  menuOpen ? "shadow-md border-[#d6cfc0]" : "border-line"
                }`}
                aria-label={user ? `${t("nav.menu")}: ${cleanName}` : t("nav.menu")}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
              >
                <svg className="w-4 h-4 text-brand" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7h16M4 12h16M4 17h16" />
                </svg>
                {user ? (
                  user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={cleanName}
                      className="w-7 h-7 rounded-full object-cover border border-line"
                    />
                  ) : (
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white ${
                        isHost ? "bg-accent" : "bg-brand"
                      }`}
                    >
                      {cleanName.charAt(0).toUpperCase()}
                    </span>
                  )
                ) : (
                  <span className="w-7 h-7 rounded-full bg-brand text-white flex items-center justify-center">
                    <UserIcon className="w-3.5 h-3.5" />
                  </span>
                )}
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-line shadow-xl p-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150"
                >
                  {/* Small screens: the main site links live here */}
                  <div className="lg:hidden pb-2 mb-2 border-b border-[#f2ede4]">
                    <Link href="/stays" onClick={close} className={menuItem} role="menuitem">
                      {t("nav.allStays")}
                    </Link>
                    <Link href="/why-choose-payana" onClick={close} className={menuItem} role="menuitem">
                      {t("nav.whyPayana")}
                    </Link>
                  </div>

                  {!user ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          close();
                          onOpenSignIn();
                        }}
                        className={`${menuItem} font-bold text-brand`}
                      >
                        {t("nav.signIn")}
                      </button>

                      <div className="my-2 border-t border-[#f2ede4]" />
                      <Link href="/host/login" onClick={close} className={`${menuItem} font-bold text-brand`} role="menuitem">
                        <HomestayIcon className="w-4 h-4 text-brand shrink-0" />
                        <span className="flex flex-col">
                          <span className="font-bold text-brand">{t("nav.listProperty")}</span>
                          <span className="text-xs font-medium text-brand/75">{t("nav.hostSignIn")}</span>
                        </span>
                      </Link>
                      <Link href="/help" onClick={close} className={menuItem} role="menuitem">
                        {t("nav.helpSupport")}
                      </Link>
                    </>
                  ) : (
                    <>
                      <div className="px-4 py-3 mb-1 rounded-xl bg-sand">
                        <span
                          className={`inline-flex items-center gap-1 text-2xs uppercase font-extrabold tracking-wider ${
                            isAdmin ? "text-brand" : isHost ? "text-accent" : "text-accent-ink"
                          }`}
                        >
                          <ShieldCheckIcon className="w-3 h-3" />
                          {isAdmin ? "Administrator" : isHost ? "Host" : "Traveller"}
                        </span>
                        <div className="text-sm font-bold text-brand mt-1 truncate">{cleanName}</div>
                        {user.phoneOrEmail && <div className="text-xs text-muted truncate">{user.phoneOrEmail}</div>}
                      </div>

                      {isAdmin && (
                        <Link href="/admin" onClick={close} className={`${menuItem} font-bold text-brand`} role="menuitem">
                          <SparklesIcon className="w-4 h-4 text-accent" />
                          {t("nav.adminDashboard")}
                        </Link>
                      )}
                      {isHost && (
                        <Link href="/host/dashboard" onClick={close} className={`${menuItem} font-bold text-brand`} role="menuitem">
                          <HomestayIcon className="w-4 h-4 text-accent" />
                          {t("nav.hostDashboard")}
                        </Link>
                      )}
                      {!isHost && !isAdmin && (
                        <>
                          <Link href="/trips" onClick={close} className={menuItem} role="menuitem">
                            {t("nav.myTrips")}
                          </Link>
                          <Link href="/wishlist" onClick={close} className={menuItem} role="menuitem">
                            {t("nav.wishlist")}
                          </Link>
                        </>
                      )}
                      <Link href="/account" onClick={close} className={menuItem} role="menuitem">
                        {t("nav.account")}
                      </Link>
                      {!isHost && !isAdmin && (
                        <Link href="/host/login" onClick={close} className={menuItem} role="menuitem">
                          <HomestayIcon className="w-4 h-4 text-muted" />
                          {t("nav.listProperty")}
                        </Link>
                      )}
                      <Link href="/help" onClick={close} className={menuItem} role="menuitem">
                        {t("nav.helpSupport")}
                      </Link>
                      <div className="my-2 border-t border-[#f2ede4]" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleSignOut}
                        className="flex items-center gap-2.5 w-full text-left px-4 py-2.5 rounded-xl text-sm font-semibold text-rose-700 hover:bg-rose-50 transition-colors"
                      >
                        <LogOutIcon className="w-4 h-4" />
                        {t("nav.signOut")}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
    </>
  );
}
