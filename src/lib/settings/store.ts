import { sql } from "@/lib/db";
import {
  PlatformSettings,
  KycDocRule,
  DEFAULT_KYC_DOC_RULES,
} from "./types";
import { withBuiltInKycFormats } from "@/lib/kyc/docNumbers";

export type { PlatformSettings, KycDocRule };
export { DEFAULT_KYC_DOC_RULES };

let IN_MEMORY_SETTINGS: PlatformSettings = {
  hostFeeRate: 4,
  guestFeeRate: 5,
  gstRate: 18,
  escrowWindowHours: 24,
  minNightlyPriceINR: 500,
  maxNightlyPriceINR: 100000,
  broadcastActive: false,
  broadcastSeverity: "info",
  broadcastMessage: "",
  corporateDebitAccount: "",
  corporateBankIfsc: "",
  supportPhone: "",
  supportEmail: "support@payana.in",
  updatedAt: new Date().toISOString(),
  updatedBy: "system@payana.in",
  phone_login_enabled: false,
  prices_include_gst: false,
  cleaning_fee_in_gst_tariff: false, // Default false: declared room tariff alone decides slab TODO(CA)
  discounts_affect_gst_slab: false, // Default false: tariff before discounts decides slab TODO(CA)
  platform_fee_gst_rate_bps: 1800,
  tds_194o_rate_bps: null, // Unset: "not configured, ask CA" (do not compute until entered & confirmed)
  gst_tcs_rate_bps: null, // Unset: "not configured, ask CA" (do not compute until entered & confirmed)
  tax_settings_confirmed_by_ca: false,
  tax_settings_ca_reference: null,
  kyc_doc_rules: DEFAULT_KYC_DOC_RULES,
  bookings_paused: false,
  bookings_paused_message: null,
  bookings_paused_at: null,
  bookings_paused_by: null,
};

export async function getPlatformSettings(): Promise<PlatformSettings> {
  if (sql) {
    try {
      // Create settings table if not exists
      await sql`
        CREATE TABLE IF NOT EXISTS platform_settings (
          id VARCHAR(32) PRIMARY KEY DEFAULT 'current',
          config JSONB NOT NULL,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `;

      const rows = await sql`
        SELECT config, updated_at FROM platform_settings WHERE id = 'current' LIMIT 1;
      `;

      if (rows.length > 0 && rows[0].config) {
        return {
          ...IN_MEMORY_SETTINGS,
          ...rows[0].config,
          kyc_doc_rules: withBuiltInKycFormats(rows[0].config.kyc_doc_rules, DEFAULT_KYC_DOC_RULES),
          updatedAt: rows[0].updated_at || IN_MEMORY_SETTINGS.updatedAt,
        };
      }
    } catch (err) {
      console.warn("DB platform_settings fallback:", err);
    }
  }

  return IN_MEMORY_SETTINGS;
}

export async function updatePlatformSettings(
  newConfig: Partial<PlatformSettings>,
  updatedBy = "admin@payana.in"
): Promise<PlatformSettings> {
  // If any tax parameters are changed and this is not an explicit CA confirmation,
  // automatically reset tax confirmation to false.
  const isTaxConfigChanged =
    newConfig.prices_include_gst !== undefined ||
    newConfig.cleaning_fee_in_gst_tariff !== undefined ||
    newConfig.discounts_affect_gst_slab !== undefined ||
    newConfig.platform_fee_gst_rate_bps !== undefined ||
    newConfig.tds_194o_rate_bps !== undefined ||
    newConfig.gst_tcs_rate_bps !== undefined;

  let resetTaxConfirmation = false;
  if (isTaxConfigChanged && newConfig.tax_settings_confirmed_by_ca === undefined) {
    resetTaxConfirmation = true;
  }

  // Merge onto the stored settings (not this process's defaults), so a partial update
  // never wipes values saved by another instance or before a restart.
  const current = await getPlatformSettings();
  const merged: PlatformSettings = {
    ...current,
    ...newConfig,
    ...(resetTaxConfirmation
      ? { tax_settings_confirmed_by_ca: false, tax_settings_ca_reference: null }
      : {}),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };

  IN_MEMORY_SETTINGS = merged;

  if (sql) {
    try {
      await sql`
        INSERT INTO platform_settings (id, config, updated_at)
        VALUES ('current', ${JSON.stringify(merged)}, CURRENT_TIMESTAMP)
        ON CONFLICT (id) DO UPDATE
        SET config = ${JSON.stringify(merged)}, updated_at = CURRENT_TIMESTAMP;
      `;
    } catch (err) {
      console.warn("Could not persist platform_settings to DB:", err);
    }
  }

  return merged;
}

/**
 * Retrieves configurable nightly rate bounds from platform settings
 */
export async function getNightlyPriceBounds(): Promise<{ min: number; max: number }> {
  try {
    const settings = await getPlatformSettings();
    return {
      min: typeof settings.minNightlyPriceINR === "number" ? settings.minNightlyPriceINR : 500,
      max: typeof settings.maxNightlyPriceINR === "number" ? settings.maxNightlyPriceINR : 100000,
    };
  } catch {
    return { min: 500, max: 100000 };
  }
}

/**
 * Checks whether phone number OTP authentication is currently enabled.
 * Defaults to false (Piece D1 feature flag).
 */
export async function isPhoneLoginEnabled(): Promise<boolean> {
  const settings = await getPlatformSettings();
  return Boolean(settings.phone_login_enabled);
}

export function setInMemorySettings(settings: Partial<PlatformSettings>) {
  IN_MEMORY_SETTINGS = {
    ...IN_MEMORY_SETTINGS,
    ...settings,
  };
}

export function resetInMemorySettings() {
  IN_MEMORY_SETTINGS = {
    hostFeeRate: 4,
    guestFeeRate: 5,
    gstRate: 18,
    escrowWindowHours: 24,
    minNightlyPriceINR: 500,
    maxNightlyPriceINR: 100000,
    broadcastActive: false,
    broadcastSeverity: "info",
    broadcastMessage: "",
    corporateDebitAccount: "",
    corporateBankIfsc: "",
    supportPhone: "",
    supportEmail: "support@payana.in",
    updatedAt: new Date().toISOString(),
    updatedBy: "system@payana.in",
    phone_login_enabled: false,
    prices_include_gst: false,
    cleaning_fee_in_gst_tariff: false,
    discounts_affect_gst_slab: false,
    platform_fee_gst_rate_bps: 1800,
    tds_194o_rate_bps: null,
    gst_tcs_rate_bps: null,
    tax_settings_confirmed_by_ca: false,
    tax_settings_ca_reference: null,
    bookings_paused: false,
    bookings_paused_message: null,
    bookings_paused_at: null,
    bookings_paused_by: null,
  };
}


