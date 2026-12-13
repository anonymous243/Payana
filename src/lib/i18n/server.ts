import { Locale, DEFAULT_LOCALE, isSupportedLocale } from "./config";
import { en, TranslationDict, PartialTranslationDict } from "./dictionaries/en";
import { kn } from "./dictionaries/kn";
import { hi } from "./dictionaries/hi";

/** Each translation is laid over English, so a line not translated yet shows in English. */
function withEnglishFallback(t: PartialTranslationDict): TranslationDict {
  const out: any = {};
  for (const section of Object.keys(en) as (keyof TranslationDict)[]) {
    out[section] = { ...en[section], ...(t[section] || {}) };
  }
  return out as TranslationDict;
}

const dictionaries: Record<Locale, TranslationDict> = {
  en,
  kn: withEnglishFallback(kn),
  hi: withEnglishFallback(hi),
};

export type TranslationKey = keyof TranslationDict;
export type NestedKey<T> = {
  [K in keyof T & string]: T[K] extends object
    ? `${K}.${NestedKey<T[K]>}`
    : K;
}[keyof T & string];

export type DictionaryPath = NestedKey<TranslationDict>;

/**
 * Server-safe dictionary loader.
 * Returns the dictionary for the requested locale, strictly falling back to English.
 */
export function getDictionary(locale?: string | null): TranslationDict {
  if (locale && isSupportedLocale(locale)) {
    return dictionaries[locale] || dictionaries[DEFAULT_LOCALE];
  }
  return dictionaries[DEFAULT_LOCALE];
}

/**
 * Safe nested key retriever with guaranteed English fallback.
 */
export function getTranslation(
  dict: TranslationDict,
  path: string,
  params?: Record<string, string | number>
): string {
  const parts = path.split(".");
  let current: any = dict;

  for (const part of parts) {
    if (current && typeof current === "object" && part in current) {
      current = current[part];
    } else {
      // Fallback to English dictionary
      current = undefined;
      break;
    }
  }

  if (typeof current !== "string") {
    // Traverse English fallback dictionary
    let fallback: any = dictionaries[DEFAULT_LOCALE];
    for (const part of parts) {
      if (fallback && typeof fallback === "object" && part in fallback) {
        fallback = fallback[part];
      } else {
        return path; // Return raw key if even fallback fails
      }
    }
    current = typeof fallback === "string" ? fallback : path;
  }

  if (params && typeof current === "string") {
    return Object.entries(params).reduce(
      (acc, [key, val]) => acc.replace(new RegExp(`{${key}}`, "g"), String(val)),
      current
    );
  }

  return current;
}

