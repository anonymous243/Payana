"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import {
  Locale,
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  LOCALES_META,
  LocaleMeta,
  LOCALE_STORAGE_KEY,
  LOCALE_COOKIE_NAME,
  isSupportedLocale,
} from "./config";
import { TranslationDict } from "./dictionaries/en";
import { getDictionary, getTranslation, DictionaryPath } from "./server";

interface I18nContextType {
  locale: Locale;
  setLocale: (newLocale: Locale) => Promise<void>;
  t: (path: DictionaryPath | string, params?: Record<string, string | number>) => string;
  dict: TranslationDict;
  localesMeta: Record<Locale, LocaleMeta>;
  supportedLocales: typeof SUPPORTED_LOCALES;
}

const I18nContext = createContext<I18nContextType | null>(null);

function getInitialLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;

  // 1. Check URL search param (?lang=kn)
  try {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get("lang") || params.get("locale");
    if (urlLang && isSupportedLocale(urlLang)) {
      return urlLang;
    }
  } catch {}

  // 2. Check localStorage
  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored && isSupportedLocale(stored)) {
      return stored;
    }
  } catch {}

  // 3. Check cookie
  try {
    const cookies = document.cookie.split(";").map((c) => c.trim());
    const match = cookies.find((c) => c.startsWith(`${LOCALE_COOKIE_NAME}=`));
    if (match) {
      const val = decodeURIComponent(match.split("=")[1]);
      if (isSupportedLocale(val)) return val;
    }
  } catch {}

  // 4. Check navigator language
  try {
    if (navigator.language) {
      const navLang = navigator.language.split("-")[0].toLowerCase();
      if (isSupportedLocale(navLang)) return navLang;
    }
  } catch {}

  return DEFAULT_LOCALE;
}

export function I18nProvider({
  children,
  initialLocale,
}: {
  children: React.ReactNode;
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale || DEFAULT_LOCALE);

  useEffect(() => {
    const detected = getInitialLocale();
    if (detected !== locale) {
      setLocaleState(detected);
    }
    // Update HTML lang attribute
    document.documentElement.lang = detected;
    // Runs once on mount to pick up the saved / browser language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLocale = useCallback(async (newLocale: Locale) => {
    if (!isSupportedLocale(newLocale)) return;
    setLocaleState(newLocale);
    document.documentElement.lang = newLocale;

    // 1. Persist to localStorage
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, newLocale);
    } catch {}

    // 2. Persist to Cookie (1 year)
    try {
      const oneYear = 60 * 60 * 24 * 365;
      document.cookie = `${LOCALE_COOKIE_NAME}=${encodeURIComponent(
        newLocale
      )}; path=/; max-age=${oneYear}; SameSite=Lax`;
    } catch {}

    // 3. Persist to user account if authenticated
    try {
      await fetch("/api/account/preferences/language", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: newLocale }),
      });
    } catch {}

    // 4. Dispatch event so other components can sync
    window.dispatchEvent(new CustomEvent("payana_locale_changed", { detail: { locale: newLocale } }));
  }, []);

  const dict = useMemo(() => getDictionary(locale), [locale]);

  const t = useCallback(
    (path: DictionaryPath | string, params?: Record<string, string | number>) => {
      return getTranslation(dict, path, params);
    },
    [dict]
  );

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      t,
      dict,
      localesMeta: LOCALES_META,
      supportedLocales: SUPPORTED_LOCALES,
    }),
    [locale, setLocale, t, dict]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    // Provide a safe fallback if used outside provider
    const fallbackDict = getDictionary(DEFAULT_LOCALE);
    return {
      locale: DEFAULT_LOCALE,
      setLocale: async () => {},
      t: (path: string, params?: Record<string, string | number>) =>
        getTranslation(fallbackDict, path, params),
      dict: fallbackDict,
      localesMeta: LOCALES_META,
      supportedLocales: SUPPORTED_LOCALES,
    };
  }
  return context;
}

