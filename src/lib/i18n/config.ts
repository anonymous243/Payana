export const SUPPORTED_LOCALES = ["en", "kn", "hi"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export interface LocaleMeta {
  code: Locale;
  name: string;
  nativeName: string;
  flag: string;
  dir: "ltr" | "rtl";
}

export const LOCALES_META: Record<Locale, LocaleMeta> = {
  en: {
    code: "en",
    name: "English",
    nativeName: "English",
    flag: "🇬🇧",
    dir: "ltr",
  },
  kn: {
    code: "kn",
    name: "Kannada",
    nativeName: "ಕನ್ನಡ",
    flag: "🇮🇳",
    dir: "ltr",
  },
  hi: {
    code: "hi",
    name: "Hindi",
    nativeName: "हिन्दी",
    flag: "🇮🇳",
    dir: "ltr",
  },
};

export const PREPARED_LOCALES = [
  "te", // Telugu
  "ta", // Tamil
  "ml", // Malayalam
  "mr", // Marathi
] as const;
export type PreparedLocale = (typeof PREPARED_LOCALES)[number];

export function isSupportedLocale(locale: string): locale is Locale {
  return SUPPORTED_LOCALES.includes(locale as Locale);
}

export function normalizeLocale(locale?: string | null): Locale {
  if (!locale) return DEFAULT_LOCALE;
  const clean = locale.toLowerCase().split(/[-_]/)[0];
  if (isSupportedLocale(clean)) return clean;
  return DEFAULT_LOCALE;
}

export const LOCALE_COOKIE_NAME = "payana_locale";
export const LOCALE_STORAGE_KEY = "payana_preferred_locale";

