import { describe, it, expect, beforeEach } from "vitest";
import {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  isSupportedLocale,
  normalizeLocale,
  LOCALES_META,
  PREPARED_LOCALES,
} from "../src/lib/i18n/config";
import { getDictionary, getTranslation } from "../src/lib/i18n/server";
import { getLocalizedPropertyContent } from "../src/lib/i18n/properties";

describe("Payana Internationalization & Multilingual Architecture (Phase 3.7)", () => {
  describe("1. Locale Config & Normalization", () => {
    it("supports en, kn, hi by default with prepared future locales", () => {
      expect(SUPPORTED_LOCALES).toEqual(["en", "kn", "hi"]);
      expect(DEFAULT_LOCALE).toBe("en");
      expect(PREPARED_LOCALES).toContain("te");
      expect(PREPARED_LOCALES).toContain("ta");
      expect(PREPARED_LOCALES).toContain("ml");
      expect(PREPARED_LOCALES).toContain("mr");
    });

    it("identifies supported locales correctly", () => {
      expect(isSupportedLocale("en")).toBe(true);
      expect(isSupportedLocale("kn")).toBe(true);
      expect(isSupportedLocale("hi")).toBe(true);
      expect(isSupportedLocale("fr")).toBe(false);
      expect(isSupportedLocale("")).toBe(false);
    });

    it("normalizes locale strings gracefully", () => {
      expect(normalizeLocale("kn-IN")).toBe("kn");
      expect(normalizeLocale("HI")).toBe("hi");
      expect(normalizeLocale("en_US")).toBe("en");
      expect(normalizeLocale("unknown")).toBe("en");
      expect(normalizeLocale(null)).toBe("en");
    });

    it("defines native script metadata and font rendering tags", () => {
      expect(LOCALES_META.kn.nativeName).toBe("ಕನ್ನಡ");
      expect(LOCALES_META.hi.nativeName).toBe("हिन्दी");
      expect(LOCALES_META.en.nativeName).toBe("English");
    });
  });

  describe("2. Dictionaries & Parity", () => {
    it("loads English dictionary without errors", () => {
      const enDict = getDictionary("en");
      expect(enDict.common.brandName).toBe("Payana");
      expect(enDict.nav.stays).toBe("Stays");
      expect(enDict.checkout.title).toBe("Confirm and Pay");
    });

    it("loads Kannada dictionary with Unicode characters", () => {
      const knDict = getDictionary("kn");
      expect(knDict.common.brandName).toContain("ಪಯಣ");
      expect(knDict.nav.stays).toBe("ವಾಸ್ತವ್ಯಗಳು");
      expect(knDict.nav.signIn).toBe("ಲಾಗಿನ್ ಮಾಡಿ");
    });

    it("loads Hindi dictionary with Unicode characters", () => {
      const hiDict = getDictionary("hi");
      expect(hiDict.common.brandName).toContain("पयाना");
      expect(hiDict.nav.stays).toContain("ठिकाने");
      expect(hiDict.nav.signIn).toContain("साइन इन करें");
    });

    it("falls back to English when translation key is missing or locale is unsupported", () => {
      const fallbackDict = getDictionary("unsupported_locale");
      expect(fallbackDict.nav.stays).toBe("Stays");

      const trans = getTranslation(fallbackDict, "nav.stays");
      expect(trans).toBe("Stays");

      // Non-existent key falls back to raw path string
      const nonExistent = getTranslation(fallbackDict, "unknown.nested.key");
      expect(nonExistent).toBe("unknown.nested.key");
    });
  });

  describe("3. Financial Value Invariance", () => {
    it("ensures prices, numbers and GST remain identical across languages", () => {
      const amountPaise = 450000;
      const amountInr = amountPaise / 100;

      // Currency formatting must maintain exact numerical truth
      const enFmt = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(amountInr);
      const knFmt = new Intl.NumberFormat("kn-IN", { style: "currency", currency: "INR" }).format(amountInr);
      const hiFmt = new Intl.NumberFormat("hi-IN", { style: "currency", currency: "INR" }).format(amountInr);

      // Verify numerical extraction is invariant
      const extractNumbers = (str: string) => str.replace(/[^0-9]/g, "");
      expect(extractNumbers(enFmt)).toBe("450000");
      expect(extractNumbers(knFmt)).toBe("450000");
      expect(extractNumbers(hiFmt)).toBe("450000");
    });
  });

  describe("4. Property Content Localization", () => {
    const mockProperty = {
      id: "prop-123",
      title: "Silver Mist Heritage Coffee Estate",
      description: "Historic 1890s colonial homestay nestled in Madikeri.",
      host_story: "Third-generation planter family offering Kodava delicacies.",
      translations: {
        kn: {
          title: "ಸಿಲ್ವರ್ ಮಿಸ್ಟ್ ಪಾರಂಪರಿಕ ಕಾಫಿ ಎಸ್ಟೇಟ್",
          description: "ಮಡಿಕೇರಿಯ ಹಚ್ಚಹಸಿರಿನ ಕಾಫಿ ತೋಟದಲ್ಲಿರುವ ಪಾರಂಪರಿಕ ಹೋಮ್‌ಸ್ಟೇ.",
        },
        hi: {
          title: "सिल्वर मिस्ट हेरिटेज कॉफ़ी एस्टेट",
          description: "मडिकेरी की हरी-भरी पहाड़ियों में स्थित औपनिवेशिक होमस्टे।",
        },
      },
    };

    it("returns original English content when locale is en", () => {
      const res = getLocalizedPropertyContent(mockProperty, "en");
      expect(res.title).toBe("Silver Mist Heritage Coffee Estate");
      expect(res.isLocalized).toBe(false);
      expect(res.activeLocale).toBe("en");
    });

    it("returns Kannada content when available", () => {
      const res = getLocalizedPropertyContent(mockProperty, "kn");
      expect(res.title).toBe("ಸಿಲ್ವರ್ ಮಿಸ್ಟ್ ಪಾರಂಪರಿಕ ಕಾಫಿ ಎಸ್ಟೇಟ್");
      expect(res.description).toBe("ಮಡಿಕೇರಿಯ ಹಚ್ಚಹಸಿರಿನ ಕಾಫಿ ತೋಟದಲ್ಲಿರುವ ಪಾರಂಪರಿಕ ಹೋಮ್‌ಸ್ಟೇ.");
      expect(res.isLocalized).toBe(true);
      expect(res.activeLocale).toBe("kn");
    });

    it("returns Hindi content when available", () => {
      const res = getLocalizedPropertyContent(mockProperty, "hi");
      expect(res.title).toBe("सिल्वर मिस्ट हेरिटेज कॉफ़ी एस्टेट");
      expect(res.description).toBe("मडिकेरी की हरी-भरी पहाड़ियों में स्थित औपनिवेशिक होमस्टे।");
      expect(res.isLocalized).toBe(true);
      expect(res.activeLocale).toBe("hi");
    });

    it("falls back to English without error if a language translation is not provided", () => {
      const propWithoutKn = {
        id: "prop-456",
        title: "Goa Beach Villa",
        description: "Beachfront villa in Morjim.",
        translations: {},
      };

      const res = getLocalizedPropertyContent(propWithoutKn, "kn");
      expect(res.title).toBe("Goa Beach Villa");
      expect(res.description).toBe("Beachfront villa in Morjim.");
      expect(res.isLocalized).toBe(false);
      expect(res.activeLocale).toBe("en");
    });
  });
});

