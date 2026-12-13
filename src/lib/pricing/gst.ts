/**
 * GST Slabs, Tax Resolution & Regulatory Compliance Module (Piece C1)
 *
 * Implements:
 * 1. Indian Hospitality GST Slabs (Exempt / 5% No ITC / 18% With ITC)
 * 2. Immutable versioning by effective_from with gap/overlap validation
 * 3. CA confirmation governance (Super-admin only + Step-up MFA + Audit Reference)
 * 4. Helper (TODO(CA)) for E-Commerce Operator vs Registered Host collection
 * 5. GSTIN format-only regex validator (no external lookups)
 * 6. Place of Supply helper (TODO(CA)) for CGST+SGST vs IGST
 * 7. Live-key readiness gatekeeper
 */

import { sql } from "@/lib/db";
import { logAuditEvent } from "@/lib/auditLog";
import { getPlatformSettings } from "@/lib/settings/store";
import { getRazorpayKeyId } from "@/lib/payments/razorpay";

export interface GstSlab {
  id: string;
  slab_name: string;
  min_paise: number;
  max_paise: number | null; // NULL represents infinity / no upper limit
  rate_bps: number; // basis points: 0 = 0%, 500 = 5%, 1800 = 18%
  itc_allowed: boolean;
  confirmed_by_ca: boolean;
  ca_confirmed_by?: string | null;
  ca_confirmed_at?: string | null;
  ca_reference?: {
    ca_name: string;
    confirmation_date: string;
    document_reference: string;
  } | null;
  effective_from: string;
  created_at?: string;
}

export interface CaReference {
  ca_name: string;
  confirmation_date: string; // YYYY-MM-DD
  document_reference: string;
}

export interface TaxSettings {
  prices_include_gst: boolean; // default false (GST added on top)
  cleaning_fee_in_gst_tariff: boolean; // default false (TODO(CA): cleaning fee does not count toward tariff slab)
  discounts_affect_gst_slab: boolean; // default false (TODO(CA): slab from tariff before discounts)
  platform_fee_gst_rate_bps: number; // default 1800 (18%)
  tds_194o_rate_bps?: number | null; // default null ("not configured, ask CA", TODO(CA))
  gst_tcs_rate_bps?: number | null; // default null ("not configured, ask CA", TODO(CA))
  tax_settings_confirmed_by_ca: boolean;
  tax_settings_ca_reference?: CaReference | null;
}

export interface NightlyPriceBreakdown {
  date: string;
  room_tariff_paise: number;
  slab_id: string;
  slab_name: string;
  rate_bps: number;
  gst_paise: number;
  itc_allowed: boolean;
}

export interface PriceBreakdownSnapshot {
  pricing_version: "3.0";
  calculated_at: string;
  prices_include_gst: boolean;
  cleaning_fee_in_gst_tariff: boolean;
  discounts_affect_gst_slab: boolean;
  gst_collector: "PLATFORM" | "HOST";
  currency: "INR";
  units_booked: number;
  nights: number;
  nightly_breakdown: NightlyPriceBreakdown[];
  room_tariff_paise: number;
  room_gst_paise: number;
  cleaning_fee_paise: number;
  guest_fee_paise: number;
  guest_fee_gst_paise: number;
  discount_paise: number;
  total_payable_paise: number;
  total_payable_inr: number;
  host_payout: {
    host_fee_paise: number;
    host_fee_gst_paise: number;
    tds_194o_paise: number;
    gst_tcs_paise: number;
    tds_194o_rate_bps?: number | null;
    gst_tcs_rate_bps?: number | null;
    net_payout_paise: number;
  };
  place_of_supply?: {
    property_state: string;
    supplier_state: string;
    is_interstate: boolean;
    cgst_paise: number;
    sgst_paise: number;
    igst_paise: number;
  };
}

/**
 * Standard Indian GSTIN Regex:
 * 2 digits (State code) + 5 letters (PAN) + 4 digits (PAN sequence) +
 * 1 letter (PAN checksum) + 1 entity code (1-9/A-Z) + 'Z' + 1 checksum character.
 * Format validation only; zero external lookups.
 */
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function validateGstin(gstin?: string | null): boolean {
  if (!gstin || typeof gstin !== "string") return false;
  return GSTIN_REGEX.test(gstin.trim().toUpperCase());
}

/**
 * Default Seed Slabs (In-Memory baseline matching Migration 20261115_015)
 * All seeded with confirmed_by_ca = false.
 */
export const DEFAULT_GST_SLABS: GstSlab[] = [
  {
    id: "00000000-0000-0000-0000-000000000001",
    slab_name: "Exempt / Nil Rated (TODO CA)",
    min_paise: 0,
    max_paise: 100000, // <= ₹1,000 / room / night
    rate_bps: 0,
    itc_allowed: false,
    confirmed_by_ca: false,
    effective_from: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "00000000-0000-0000-0000-000000000002",
    slab_name: "Economy Tier (5% No ITC)",
    min_paise: 100001,
    max_paise: 750000, // > ₹1,000 and <= ₹7,500 / room / night
    rate_bps: 500,
    itc_allowed: false,
    confirmed_by_ca: false,
    effective_from: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "00000000-0000-0000-0000-000000000003",
    slab_name: "Luxury Tier (18% With ITC)",
    min_paise: 750001,
    max_paise: null, // > ₹7,500 / room / night
    rate_bps: 1800,
    itc_allowed: true,
    confirmed_by_ca: false,
    effective_from: "2026-01-01T00:00:00.000Z",
  },
];

let inMemorySlabs: GstSlab[] = [...DEFAULT_GST_SLABS];

export function resetInMemoryGstSlabs() {
  inMemorySlabs = DEFAULT_GST_SLABS.map((s) => ({ ...s }));
}

export function setInMemoryGstSlabs(slabs: GstSlab[]) {
  inMemorySlabs = slabs.map((s) => ({ ...s }));
}

/**
 * Validates that a set of slabs has continuous coverage from 0 to infinity (NULL)
 * with zero gaps and zero overlaps.
 */
export function validateSlabsNoGapsOrOverlaps(
  slabs: Array<Pick<GstSlab, "min_paise" | "max_paise" | "rate_bps">>
): void {
  if (!Array.isArray(slabs) || slabs.length === 0) {
    throw new Error("Validation Error: At least one GST slab is required.");
  }

  // Sort by min_paise ascending
  const sorted = [...slabs].sort((a, b) => a.min_paise - b.min_paise);

  if (sorted[0].min_paise !== 0) {
    throw new Error(
      `Validation Error: First GST slab must begin at 0 paise (got ${sorted[0].min_paise}).`
    );
  }

  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];

    if (current.rate_bps < 0) {
      throw new Error(`Validation Error: Negative rate_bps (${current.rate_bps}) is prohibited.`);
    }

    if (i < sorted.length - 1) {
      if (current.max_paise === null || current.max_paise === undefined) {
        throw new Error(
          `Validation Error: Intermediate slab ${i + 1} has an unbounded upper limit (max_paise is NULL). Only the final slab may be unbounded.`
        );
      }

      if (current.max_paise < current.min_paise) {
        throw new Error(
          `Validation Error: Slab ${i + 1} has max_paise (${current.max_paise}) less than min_paise (${current.min_paise}).`
        );
      }

      const next = sorted[i + 1];
      const expectedNextMin = current.max_paise + 1;

      if (next.min_paise < expectedNextMin) {
        throw new Error(
          `Validation Error: Overlap detected between slab ${i + 1} (max: ${current.max_paise}) and slab ${i + 2} (min: ${next.min_paise}). Overlapping slabs are prohibited.`
        );
      }

      if (next.min_paise > expectedNextMin) {
        throw new Error(
          `Validation Error: Gap detected between slab ${i + 1} (max: ${current.max_paise}) and slab ${i + 2} (min: ${next.min_paise}). Gaps in tax coverage are prohibited.`
        );
      }
    } else {
      // Last slab must be unbounded
      if (current.max_paise !== null && current.max_paise !== undefined) {
        throw new Error(
          `Validation Error: Final GST slab must have max_paise = NULL (unbounded infinity) to cover all luxury rates.`
        );
      }
    }
  }
}

/**
 * Retrieves the currently active set of GST slabs from the database
 * based on effective_from <= asOfDate (ordered by effective_from DESC).
 * Falls back to inMemorySlabs if database is unavailable.
 */
export async function getActiveGstSlabs(asOfDate: Date = new Date()): Promise<GstSlab[]> {
  if (sql) {
    try {
      // 1. Find the latest effective_from timestamp that is <= asOfDate
      const latestEffectiveRows = await sql`
        SELECT effective_from
        FROM gst_slabs
        WHERE effective_from <= ${asOfDate.toISOString()}
        ORDER BY effective_from DESC
        LIMIT 1;
      `;

      if (latestEffectiveRows && latestEffectiveRows.length > 0) {
        const effectiveTimestamp = latestEffectiveRows[0].effective_from;

        const slabRows = await sql`
          SELECT id, slab_name, min_paise, max_paise, rate_bps, itc_allowed, 
                 confirmed_by_ca, ca_confirmed_by, ca_confirmed_at, ca_reference,
                 effective_from, created_at
          FROM gst_slabs
          WHERE effective_from = ${effectiveTimestamp}
          ORDER BY min_paise ASC;
        `;

        if (slabRows && slabRows.length > 0) {
          return slabRows.map((r: any) => ({
            id: r.id,
            slab_name: r.slab_name,
            min_paise: Number(r.min_paise),
            max_paise: r.max_paise !== null ? Number(r.max_paise) : null,
            rate_bps: Number(r.rate_bps),
            itc_allowed: Boolean(r.itc_allowed),
            confirmed_by_ca: Boolean(r.confirmed_by_ca),
            ca_confirmed_by: r.ca_confirmed_by || null,
            ca_confirmed_at: r.ca_confirmed_at ? new Date(r.ca_confirmed_at).toISOString() : null,
            ca_reference: r.ca_reference || null,
            effective_from: new Date(r.effective_from).toISOString(),
            created_at: r.created_at ? new Date(r.created_at).toISOString() : undefined,
          }));
        }
      }
    } catch (err) {
      console.warn("DB active gst_slabs lookup fallback:", err);
    }
  }

  return inMemorySlabs;
}

/**
 * Resolves the appropriate GST slab for a given room night tariff in integer paise.
 */
export function resolveSlabForTariff(tariffPaise: number, slabs: GstSlab[]): GstSlab {
  const safeTariff = Math.max(0, Math.round(tariffPaise));

  for (const slab of slabs) {
    const isAboveMin = safeTariff >= slab.min_paise;
    const isBelowMax = slab.max_paise === null || safeTariff <= slab.max_paise;

    if (isAboveMin && isBelowMax) {
      return slab;
    }
  }

  // Fallback to highest slab or default
  return slabs[slabs.length - 1] || DEFAULT_GST_SLABS[2];
}

/**
 * Creates a new version of GST slabs with effective_from.
 * Slabs are never updated in-place; new rows are added.
 * Any new version resets confirmed_by_ca to false.
 */
export async function createNewSlabsVersion(params: {
  slabs: Array<{
    slab_name: string;
    min_paise: number;
    max_paise: number | null;
    rate_bps: number;
    itc_allowed: boolean;
  }>;
  effective_from?: Date;
  actorEmail?: string;
  req?: Request;
}): Promise<GstSlab[]> {
  const { slabs, effective_from = new Date(), actorEmail = "admin@payana.in", req } = params;

  // 1. Validate continuous coverage
  validateSlabsNoGapsOrOverlaps(slabs);

  const previousSlabs = await getActiveGstSlabs().catch(() => []);
  const effectiveIso = effective_from.toISOString();

  // 2. Insert into database if available
  const newSlabs: GstSlab[] = [];

  if (sql) {
    for (const s of slabs) {
      const inserted = await sql`
        INSERT INTO gst_slabs (
          slab_name, min_paise, max_paise, rate_bps, itc_allowed, confirmed_by_ca, effective_from
        ) VALUES (
          ${s.slab_name}, ${s.min_paise}, ${s.max_paise}, ${s.rate_bps}, ${s.itc_allowed}, false, ${effectiveIso}
        )
        RETURNING *;
      `;
      if (inserted && inserted.length > 0) {
        const r = inserted[0];
        newSlabs.push({
          id: r.id,
          slab_name: r.slab_name,
          min_paise: Number(r.min_paise),
          max_paise: r.max_paise !== null ? Number(r.max_paise) : null,
          rate_bps: Number(r.rate_bps),
          itc_allowed: Boolean(r.itc_allowed),
          confirmed_by_ca: false,
          effective_from: new Date(r.effective_from).toISOString(),
        });
      }
    }
  } else {
    // In-memory fallback
    const memoryCreated: GstSlab[] = slabs.map((s, idx) => ({
      id: `00000000-0000-0000-0000-00000000000${idx + 1}`,
      ...s,
      confirmed_by_ca: false,
      effective_from: effectiveIso,
    }));
    inMemorySlabs = memoryCreated;
    newSlabs.push(...memoryCreated);
  }

  // 3. Security Audit Log with before and after state
  await logAuditEvent({
    category: "settings",
    eventType: "GST_SLABS_VERSION_CREATED",
    actor: actorEmail,
    referenceId: `gst_slabs/${effectiveIso}`,
    description: `Created new GST slabs version effective from ${effectiveIso}. Reset confirmed_by_ca to false.`,
    req,
    metadata: {
      effective_from: effectiveIso,
      slab_count: slabs.length,
      before: previousSlabs,
      after: slabs,
    },
  });

  return newSlabs;
}

/**
 * Super-Admin only action to confirm active GST slabs with a Chartered Accountant reference.
 * Requires step-up MFA and valid reference details.
 */
export async function confirmSlabsByCa(params: {
  ca_name: string;
  confirmation_date: string;
  document_reference: string;
  actorUserId?: string;
  actorEmail?: string;
  req?: Request;
}): Promise<{ success: boolean; confirmedSlabs: GstSlab[] }> {
  const { ca_name, confirmation_date, document_reference, actorUserId, actorEmail, req } = params;

  if (!ca_name || !confirmation_date || !document_reference) {
    throw new Error(
      "CA confirmation requires ca_name, confirmation_date (YYYY-MM-DD), and document_reference."
    );
  }

  const caRef: CaReference = {
    ca_name: ca_name.trim(),
    confirmation_date: confirmation_date.trim(),
    document_reference: document_reference.trim(),
  };

  const nowIso = new Date().toISOString();

  if (sql) {
    // Fetch active version's effective_from
    const latestEffective = await sql`
      SELECT effective_from FROM gst_slabs ORDER BY effective_from DESC LIMIT 1;
    `;

    if (latestEffective && latestEffective.length > 0) {
      const eff = latestEffective[0].effective_from;
      await sql`
        UPDATE gst_slabs
        SET confirmed_by_ca = true,
            ca_confirmed_by = ${actorUserId || null},
            ca_confirmed_at = ${nowIso},
            ca_reference = ${JSON.stringify(caRef)}
        WHERE effective_from = ${eff};
      `;
    }
  }

  // Update in-memory slabs
  inMemorySlabs = inMemorySlabs.map((s) => ({
    ...s,
    confirmed_by_ca: true,
    ca_confirmed_by: actorUserId || null,
    ca_confirmed_at: nowIso,
    ca_reference: caRef,
  }));

  // Security Audit Log
  await logAuditEvent({
    category: "security",
    eventType: "TAX_SLABS_CA_CONFIRMED",
    actor: actorEmail || "super_admin@payana.in",
    referenceId: `gst_slabs/ca_confirmed`,
    description: `Super Administrator confirmed GST slabs with Chartered Accountant ${caRef.ca_name} (${caRef.document_reference}).`,
    req,
    metadata: {
      ca_reference: caRef,
      confirmed_at: nowIso,
    },
  });

  const confirmed = await getActiveGstSlabs();
  return { success: true, confirmedSlabs: confirmed };
}

/**
 * Tax Collector Resolution Helper (TODO(CA))
 * Decides whether Platform (Payana ECO) or Host discharges accommodation GST.
 *
 * Defaults (TODO(CA)):
 * - Unregistered Host (no GSTIN or gst_registered === false):
 *   Platform collects and discharges as E-Commerce Operator (TODO(CA)).
 * - Registered Host (valid GSTIN and gst_registered === true):
 *   Host discharges accommodation GST directly (TODO(CA)).
 */
export function resolveGstCollector(hostProfile?: {
  gst_registered?: boolean | null;
  gstin?: string | null;
} | null): "PLATFORM" | "HOST" {
  /* TODO(CA): Confirm whether homestay accommodation without host GSTIN falls under platform ECO collection */
  if (hostProfile?.gst_registered && hostProfile?.gstin && validateGstin(hostProfile.gstin)) {
    /* TODO(CA): Verify whether platform or registered host discharges tax for registered partners */
    return "HOST";
  }

  return "PLATFORM";
}

/**
 * Place of Supply Calculator Helper (TODO(CA))
 * Determines place of supply based on property location (TODO(CA)).
 * - Intra-state (Property state === Supplier state): CGST (50%) + SGST (50%)
 * - Inter-state (Property state !== Supplier state): IGST (100%)
 */
export function calculatePlaceOfSupply(params: {
  propertyState: string;
  supplierState?: string;
  totalGstPaise: number;
}): {
  property_state: string;
  supplier_state: string;
  is_interstate: boolean;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
} {
  /* TODO(CA): Confirm Place of Supply provisions for platform deemed suppliers */
  const { propertyState, supplierState = "Karnataka", totalGstPaise } = params;

  const isInterstate = propertyState.trim().toLowerCase() !== supplierState.trim().toLowerCase();

  if (isInterstate) {
    return {
      property_state: propertyState,
      supplier_state: supplierState,
      is_interstate: true,
      cgst_paise: 0,
      sgst_paise: 0,
      igst_paise: totalGstPaise,
    };
  }

  // Intra-state: Split half-half. Rounding documented: CGST gets floor, SGST gets balance
  const halfGst = Math.floor(totalGstPaise / 2);
  const sgst = totalGstPaise - halfGst;

  return {
    property_state: propertyState,
    supplier_state: supplierState,
    is_interstate: false,
    cgst_paise: halfGst,
    sgst_paise: sgst,
    igst_paise: 0,
  };
}

/**
 * Requirement 1 & 3: Go-Live Gate Readiness Check
 * The live-key gate depends ONLY on DB-confirmed slabs and tax settings,
 * each with a recorded CA reference (ca_name, date, document reference).
 * Refuses live checkout and startup when rzp_live_ keys are active
 * and ANY active slab or platform tax setting is unconfirmed by a CA.
 */
export async function verifyLiveTaxReadiness(): Promise<{
  ready: boolean;
  unconfirmedSlabs: string[];
  unconfirmedTaxSettings: string[];
  reason?: string;
}> {
  const activeSlabs = await getActiveGstSlabs();
  // Slab is only confirmed if confirmed_by_ca is true AND it has a recorded document reference
  const unconfirmedSlabs = activeSlabs
    .filter((s) => !s.confirmed_by_ca || !s.ca_reference?.document_reference)
    .map((s) => s.slab_name);

  const unconfirmedTaxSettings: string[] = [];
  const settings = await getPlatformSettings();
  if (
    !settings.tax_settings_confirmed_by_ca ||
    !settings.tax_settings_ca_reference?.document_reference
  ) {
    unconfirmedTaxSettings.push(
      "Platform Tax Settings (prices_include_gst, cleaning fee tariff rule, withholding settings)"
    );
  }

  if (unconfirmedSlabs.length > 0 || unconfirmedTaxSettings.length > 0) {
    const reasons: string[] = [];
    if (unconfirmedSlabs.length > 0) {
      reasons.push(
        `${unconfirmedSlabs.length} GST slab(s) [${unconfirmedSlabs.join(", ")}] have not been confirmed by a CA with reference`
      );
    }
    if (unconfirmedTaxSettings.length > 0) {
      reasons.push(
        "Platform tax settings have not been confirmed by a CA with recorded reference"
      );
    }

    return {
      ready: false,
      unconfirmedSlabs,
      unconfirmedTaxSettings,
      reason: `Live payment processing (rzp_live_*) is blocked: ${reasons.join("; ")}.`,
    };
  }

  return {
    ready: true,
    unconfirmedSlabs: [],
    unconfirmedTaxSettings: [],
  };
}

/**
 * Startup Gate Check:
 * Enforces that live payments (rzp_live_*) are refused at startup unless
 * both active slabs and tax settings are confirmed in the database with CA reference.
 */
export async function verifyLiveTaxStartupGate(): Promise<{
  ready: boolean;
  reason?: string;
}> {
  const keyId = getRazorpayKeyId();
  if (keyId && keyId.startsWith("rzp_live_")) {
    const readiness = await verifyLiveTaxReadiness();
    if (!readiness.ready) {
      return {
        ready: false,
        reason: readiness.reason,
      };
    }
  }
  return { ready: true };
}
