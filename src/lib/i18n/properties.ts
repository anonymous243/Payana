import { Locale, DEFAULT_LOCALE } from "./config";

export interface PropertyLocalizedContent {
  title?: string;
  description?: string;
  host_story?: string;
  local_secret?: string;
  house_rules_summary?: string;
}

export type PropertyTranslations = Partial<Record<Locale, PropertyLocalizedContent>>;

export interface PropertyWithTranslations {
  id: string;
  title: string;
  description?: string | null;
  host_story?: string | null;
  local_secret?: string | null;
  translations?: PropertyTranslations | null;
}

/**
 * Resolves localized property title and descriptions.
 * Preserves the original content when a localized string is missing.
 */
export function getLocalizedPropertyContent(
  property: PropertyWithTranslations,
  locale: Locale = DEFAULT_LOCALE
): {
  title: string;
  description: string;
  host_story?: string;
  local_secret?: string;
  isLocalized: boolean;
  activeLocale: Locale;
} {
  if (!property) {
    return {
      title: "",
      description: "",
      isLocalized: false,
      activeLocale: DEFAULT_LOCALE,
    };
  }

  // If requesting English or translations are missing, return canonical
  if (locale === "en" || !property.translations) {
    return {
      title: property.title || "",
      description: property.description || "",
      host_story: property.host_story || undefined,
      local_secret: property.local_secret || undefined,
      isLocalized: false,
      activeLocale: "en",
    };
  }

  const localized = property.translations[locale];
  if (!localized) {
    return {
      title: property.title || "",
      description: property.description || "",
      host_story: property.host_story || undefined,
      local_secret: property.local_secret || undefined,
      isLocalized: false,
      activeLocale: "en",
    };
  }

  return {
    title: localized.title?.trim() || property.title || "",
    description: localized.description?.trim() || property.description || "",
    host_story: localized.host_story?.trim() || property.host_story || undefined,
    local_secret: localized.local_secret?.trim() || property.local_secret || undefined,
    isLocalized: Boolean(localized.title || localized.description),
    activeLocale: locale,
  };
}

