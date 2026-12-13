"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "payana_pwa_install_dismissed_at";
// These pages have their own bottom bar or are work screens; the banner would cover their buttons.
const HIDDEN_ON = [/^\/stays\/[^/]+/, /^\/checkout/, /^\/admin/, /^\/host/, /^\/messages\//, /^\/login/];
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function PwaInstallBanner() {
  const pathname = usePathname() || "/";
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIos, setIsIos] = useState(false);
  const [showManualSteps, setShowManualSteps] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    try {
      const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || "0");
      if (dismissedAt && Date.now() - dismissedAt < DISMISS_TTL_MS) return;
    } catch {}

    const ua = navigator.userAgent;
    setIsIos(/iPad|iPhone|iPod/.test(ua) && !(window as { MSStream?: unknown }).MSStream);

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setVisible(true);
    };

    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setVisible(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);

    // Show the install banner even if the browser hasn't fired beforeinstallprompt yet.
    const timer = window.setTimeout(() => setVisible(true), 1500);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
  };

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setVisible(false);
      }
      setDeferredPrompt(null);
      return;
    }
    setShowManualSteps(true);
  };

  if (!visible || HIDDEN_ON.some((re) => re.test(pathname.replace(/^\/(en|hi|kn)(?=\/|$)/, "") || "/"))) return null;

  return (
    <div
      role="dialog"
      aria-label="Install Payana App"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-[360px] z-50 rounded-2xl border border-line bg-white p-4 shadow-2xl flex items-center gap-3.5"
    >
      <img
        src="/icon-192.png"
        alt="Payana"
        className="w-11 h-11 rounded-xl shrink-0 border border-line"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-brand leading-tight">Install Payana App</p>
        <p className="text-xs text-muted mt-0.5 leading-snug">
          {showManualSteps
            ? isIos
              ? "Tap Share, then select Add to Home Screen."
              : "Open browser menu (⋮) and tap Install app or Add to Home screen."
            : "Quick access to stays, bookings & trips."}
        </p>
        {!showManualSteps && (
          <button
            type="button"
            onClick={handleInstall}
            className="mt-2 inline-flex items-center justify-center rounded-full bg-brand px-3.5 py-1.5 text-xs font-bold text-white hover:bg-brand-hover transition-colors cursor-pointer"
          >
            Install App
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss install banner"
        className="self-start text-subtle hover:text-brand text-lg leading-none px-1 cursor-pointer"
      >
        ×
      </button>
    </div>
  );
}
