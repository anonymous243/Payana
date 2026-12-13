"use client";

import { useState, useRef, useEffect } from "react";
import { useI18n, LOCALES_META } from "@/lib/i18n";
import { GlobeIcon, CheckIcon } from "./icons";

interface LanguageSelectorProps {
  className?: string;
  /** Kept for existing callers; every variant now renders the same compact globe button. */
  variant?: "pill" | "dropdown" | "minimal";
}

/** Compact language switch: a small globe + code (EN / ಕ / हि) that opens a short list. */
export function LanguageSelector({ className = "" }: LanguageSelectorProps) {
  const { locale, setLocale, supportedLocales, t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setIsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  return (
    <div className={`relative inline-block ${className}`} ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-1.5 min-h-10 px-3 rounded-full text-sm font-semibold text-brand hover:bg-sand transition-colors"
        aria-label={`${t("common.language")}: ${LOCALES_META[locale].nativeName}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <GlobeIcon className="w-4 h-4" />
        <span className="uppercase text-xs tracking-wide">{locale}</span>
      </button>

      {isOpen && (
        <div
          className="absolute right-0 mt-2 w-56 bg-white rounded-2xl border border-line shadow-xl p-2 z-50"
          role="listbox"
          aria-label={t("common.language")}
        >
          <div className="px-3 pt-1 pb-2 text-2xs font-bold uppercase tracking-wider text-subtle">
            {t("common.language")}
          </div>
          {supportedLocales.map((code) => {
            const meta = LOCALES_META[code];
            const isSelected = code === locale;
            return (
              <button
                key={code}
                type="button"
                onClick={() => {
                  setLocale(code);
                  setIsOpen(false);
                }}
                role="option"
                aria-selected={isSelected}
                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between transition-colors ${
                  isSelected ? "bg-sand text-brand" : "text-ink hover:bg-sand"
                }`}
              >
                <span className="flex flex-col">
                  <span className="text-sm font-semibold">{meta.nativeName}</span>
                  {meta.name !== meta.nativeName && <span className="text-xs text-subtle">{meta.name}</span>}
                </span>
                {isSelected && <CheckIcon className="w-4 h-4 text-success" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
