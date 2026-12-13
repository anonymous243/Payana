/**
 * Cancellation Policies Database Store & Repository (Piece C2a)
 * Manages database persistence, in-memory test fallback, and validation invariants.
 */

import { sql } from "@/lib/db";
import { CancellationPolicy, CancellationPolicyTier, CancellationPolicySnapshot } from "./types";

/**
 * Standard Presets Seed Data (No TODO text in guest explanation)
 */
export const SEED_CANCELLATION_PRESETS: CancellationPolicy[] = [
  {
    id: "00000000-0000-0000-0000-000000000101",
    name: "FLEXIBLE",
    display_name: "Flexible",
    description: "Full refund up to 24 hours before check-in. Non-refundable within 24 hours of check-in.",
    is_default: true,
    active: true,
    tiers: [
      {
        cutoff_hours: 24,
        refund_room_rate_bps: 10000, // 100%
        refund_cleaning_fee: true,
        refund_platform_fee: true,
        guest_explanation: "Full refund of room tariff, cleaning fee, and platform fee if cancelled at least 24 hours before check-in.",
        tier_order: 1,
      },
      {
        cutoff_hours: 0,
        refund_room_rate_bps: 0, // 0%
        refund_cleaning_fee: true,
        refund_platform_fee: false,
        guest_explanation: "Non-refundable for cancellations made within 24 hours of check-in. Cleaning fee is refunded if cancelled prior to check-in.",
        tier_order: 2,
      },
    ],
  },
  {
    id: "00000000-0000-0000-0000-000000000102",
    name: "MODERATE",
    display_name: "Moderate",
    description: "Full refund up to 5 days before check-in. 50% refund up to 24 hours before check-in. Non-refundable within 24 hours.",
    is_default: false,
    active: true,
    tiers: [
      {
        cutoff_hours: 120, // 5 days
        refund_room_rate_bps: 10000, // 100%
        refund_cleaning_fee: true,
        refund_platform_fee: true,
        guest_explanation: "Full refund of room tariff, cleaning fee, and platform fee if cancelled at least 5 days (120 hours) before check-in.",
        tier_order: 1,
      },
      {
        cutoff_hours: 24,
        refund_room_rate_bps: 5000, // 50%
        refund_cleaning_fee: true,
        refund_platform_fee: false,
        guest_explanation: "50% refund of room tariff and full cleaning fee if cancelled between 5 days and 24 hours before check-in. Platform fee is non-refundable.",
        tier_order: 2,
      },
      {
        cutoff_hours: 0,
        refund_room_rate_bps: 0, // 0%
        refund_cleaning_fee: true,
        refund_platform_fee: false,
        guest_explanation: "Non-refundable within 24 hours of check-in. Cleaning fee is refunded if cancelled prior to check-in.",
        tier_order: 3,
      },
    ],
  },
  {
    id: "00000000-0000-0000-0000-000000000103",
    name: "STRICT",
    display_name: "Strict",
    description: "Full refund up to 14 days before check-in. 50% refund up to 7 days before check-in. Non-refundable within 7 days.",
    is_default: false,
    active: true,
    tiers: [
      {
        cutoff_hours: 336, // 14 days
        refund_room_rate_bps: 10000, // 100%
        refund_cleaning_fee: true,
        refund_platform_fee: true,
        guest_explanation: "Full refund if cancelled at least 14 days (336 hours) before check-in.",
        tier_order: 1,
      },
      {
        cutoff_hours: 168, // 7 days
        refund_room_rate_bps: 5000, // 50%
        refund_cleaning_fee: true,
        refund_platform_fee: false,
        guest_explanation: "50% refund of room tariff and full cleaning fee if cancelled between 14 days and 7 days before check-in. Platform fee is non-refundable.",
        tier_order: 2,
      },
      {
        cutoff_hours: 0,
        refund_room_rate_bps: 0, // 0%
        refund_cleaning_fee: true,
        refund_platform_fee: false,
        guest_explanation: "Non-refundable within 7 days of check-in. Cleaning fee is refunded if cancelled prior to check-in.",
        tier_order: 3,
      },
    ],
  },
  {
    id: "00000000-0000-0000-0000-000000000104",
    name: "NON_REFUNDABLE",
    display_name: "Non-refundable",
    description: "Non-refundable reservation. Room rate and cleaning fee are non-refundable. Flagged business decision: cleaning fee default no refund.",
    is_default: false,
    active: true,
    tiers: [
      {
        cutoff_hours: 0,
        refund_room_rate_bps: 0, // 0%
        refund_cleaning_fee: false, // Flagged business decision: default no refund
        refund_platform_fee: false,
        guest_explanation: "This reservation is non-refundable. No refund of room rate or fees upon cancellation.",
        tier_order: 1,
      },
    ],
  },
];

// In-memory test store fallback
let inMemoryPolicies: CancellationPolicy[] = JSON.parse(JSON.stringify(SEED_CANCELLATION_PRESETS));

export function resetInMemoryPolicies() {
  inMemoryPolicies = JSON.parse(JSON.stringify(SEED_CANCELLATION_PRESETS));
}

/**
 * Validates tier ordering and boundaries:
 * 1. At least 1 tier is required.
 * 2. Tiers must be ordered descending by cutoff_hours (e.g. 120, 24, 0).
 * 3. The last tier MUST be 0 cutoff_hours.
 * 4. refund_room_rate_bps must be between 0 and 10000.
 */
export function validatePolicyTiers(tiers: CancellationPolicyTier[]): void {
  if (!Array.isArray(tiers) || tiers.length === 0) {
    throw new Error("Validation failure: At least one policy tier is required.");
  }

  // Check strict descending order of input tiers
  for (let i = 0; i < tiers.length - 1; i++) {
    if (tiers[i].cutoff_hours <= tiers[i + 1].cutoff_hours) {
      throw new Error(
        `Validation failure: Policy tiers must have unique, strictly descending cutoff hours. Tier ${tiers[i].cutoff_hours}h <= Tier ${tiers[i + 1].cutoff_hours}h.`
      );
    }
  }

  // Last tier MUST be 0 cutoff_hours
  const lastTier = tiers[tiers.length - 1];
  if (lastTier.cutoff_hours !== 0) {
    throw new Error(
      `Validation failure: The final policy tier must have exactly 0 cutoff hours (effective up to check-in moment). Found ${lastTier.cutoff_hours}h.`
    );
  }

  // Validate bps bounds and explanation length
  for (const t of tiers) {
    if (t.cutoff_hours < 0) {
      throw new Error(`Validation failure: Tier cutoff hours cannot be negative (${t.cutoff_hours}).`);
    }
    if (
      typeof t.refund_room_rate_bps !== "number" ||
      !Number.isInteger(t.refund_room_rate_bps) ||
      t.refund_room_rate_bps < 0 ||
      t.refund_room_rate_bps > 10000
    ) {
      throw new Error(
        `Validation failure: refund_room_rate_bps must be an integer between 0 and 10000 (0% to 100%). Found ${t.refund_room_rate_bps}.`
      );
    }
    if (!t.guest_explanation || typeof t.guest_explanation !== "string" || t.guest_explanation.trim().length === 0) {
      throw new Error("Validation failure: Guest explanation text is required for every tier.");
    }
    if (t.guest_explanation.trim().length > 500) {
      throw new Error("Validation failure: Guest explanation text cannot exceed 500 characters.");
    }
  }
}

/**
 * Retrieves all active cancellation policies with their tiers.
 */
export async function listCancellationPolicies(): Promise<CancellationPolicy[]> {
  if (!sql) {
    return inMemoryPolicies.filter((p) => p.active);
  }

  try {
    const policyRows = await sql`
      SELECT id, name, display_name, description, is_default, active, created_at, updated_at
      FROM cancellation_policies
      WHERE active = true
      ORDER BY is_default DESC, name ASC;
    `;

    if (!policyRows || policyRows.length === 0) {
      return inMemoryPolicies.filter((p) => p.active);
    }

    const tierRows = await sql`
      SELECT id, policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee,
             refund_platform_fee, guest_explanation, tier_order, created_at, updated_at
      FROM cancellation_policy_tiers
      ORDER BY policy_id, cutoff_hours DESC;
    `;

    const tiersByPolicy = new Map<string, CancellationPolicyTier[]>();
    for (const t of tierRows) {
      const list = tiersByPolicy.get(t.policy_id) || [];
      list.push({
        id: t.id,
        policy_id: t.policy_id,
        cutoff_hours: Number(t.cutoff_hours),
        refund_room_rate_bps: Number(t.refund_room_rate_bps),
        refund_cleaning_fee: Boolean(t.refund_cleaning_fee),
        refund_platform_fee: Boolean(t.refund_platform_fee),
        guest_explanation: t.guest_explanation,
        tier_order: Number(t.tier_order),
        created_at: t.created_at,
        updated_at: t.updated_at,
      });
      tiersByPolicy.set(t.policy_id, list);
    }

    return policyRows.map((p: any) => ({
      id: p.id,
      name: p.name,
      display_name: p.display_name,
      description: p.description,
      is_default: Boolean(p.is_default),
      active: Boolean(p.active),
      tiers: tiersByPolicy.get(p.id) || [],
      created_at: p.created_at,
      updated_at: p.updated_at,
    }));
  } catch (err) {
    console.warn("DB cancellation_policies lookup fallback to memory:", err);
    return inMemoryPolicies.filter((p) => p.active);
  }
}

/**
 * Retrieves a single cancellation policy by ID with its tiers.
 */
export async function getCancellationPolicyById(policyId: string): Promise<CancellationPolicy | null> {
  if (!policyId) return null;

  if (!sql) {
    return inMemoryPolicies.find((p) => p.id === policyId || p.name === policyId) || null;
  }

  try {
    const policyRows = await sql`
      SELECT id, name, display_name, description, is_default, active, created_at, updated_at
      FROM cancellation_policies
      WHERE (id = ${policyId} OR id::text = ${policyId} OR name = ${policyId})
        AND active = true
      LIMIT 1;
    `;

    if (!policyRows || policyRows.length === 0) {
      return inMemoryPolicies.find((p) => p.id === policyId || p.name === policyId) || null;
    }

    const p = policyRows[0];
    const tierRows = await sql`
      SELECT id, policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee,
             refund_platform_fee, guest_explanation, tier_order, created_at, updated_at
      FROM cancellation_policy_tiers
      WHERE policy_id = ${p.id}
      ORDER BY cutoff_hours DESC;
    `;

    return {
      id: p.id,
      name: p.name,
      display_name: p.display_name,
      description: p.description,
      is_default: Boolean(p.is_default),
      active: Boolean(p.active),
      tiers: tierRows.map((t: any) => ({
        id: t.id,
        policy_id: t.policy_id,
        cutoff_hours: Number(t.cutoff_hours),
        refund_room_rate_bps: Number(t.refund_room_rate_bps),
        refund_cleaning_fee: Boolean(t.refund_cleaning_fee),
        refund_platform_fee: Boolean(t.refund_platform_fee),
        guest_explanation: t.guest_explanation,
        tier_order: Number(t.tier_order),
      })),
      created_at: p.created_at,
      updated_at: p.updated_at,
    };
  } catch {
    return inMemoryPolicies.find((p) => p.id === policyId || p.name === policyId) || null;
  }
}

/**
 * Builds an immutable policy snapshot for booking creation.
 */
export async function buildCancellationPolicySnapshot(
  policyId: string | null,
  checkInTime: string = "14:00"
): Promise<CancellationPolicySnapshot | null> {
  if (!policyId) return null;

  const policy = await getCancellationPolicyById(policyId);
  if (!policy) return null;

  const sortedTiers = [...policy.tiers].sort((a, b) => b.cutoff_hours - a.cutoff_hours);

  return {
    policy_id: policy.id,
    name: policy.name,
    display_name: policy.display_name,
    description: policy.description,
    check_in_time: checkInTime || "14:00",
    captured_at: new Date().toISOString(),
    tiers: sortedTiers.map((t, idx) => ({
      id: t.id,
      cutoff_hours: t.cutoff_hours,
      refund_room_rate_bps: t.refund_room_rate_bps,
      refund_cleaning_fee: t.refund_cleaning_fee,
      refund_platform_fee: t.refund_platform_fee,
      guest_explanation: t.guest_explanation,
      tier_order: idx + 1,
    })),
  };
}

/**
 * Saves or updates a cancellation policy and its tiers under strict transactional validation.
 */
export async function saveCancellationPolicy({
  id,
  name,
  displayName,
  description,
  isDefault,
  tiers,
}: {
  id?: string;
  name: string;
  displayName: string;
  description: string;
  isDefault?: boolean;
  tiers: CancellationPolicyTier[];
}): Promise<CancellationPolicy> {
  // Validate tiers invariants
  validatePolicyTiers(tiers);

  const cleanName = (name || "").trim().toUpperCase();
  const cleanDisplayName = (displayName || cleanName).trim();
  const cleanDescription = (description || "").trim();

  if (!cleanName) throw new Error("Validation failure: Policy name is required.");
  if (!cleanDescription) throw new Error("Validation failure: Policy description is required.");

  const sortedTiers = [...tiers].sort((a, b) => b.cutoff_hours - a.cutoff_hours);

  if (!sql) {
    // Memory store fallback
    const existingIdx = inMemoryPolicies.findIndex((p) => p.id === id || p.name === cleanName);
    const policyId = id || (existingIdx >= 0 ? inMemoryPolicies[existingIdx].id : `pol_${Date.now()}`);

    if (isDefault) {
      inMemoryPolicies.forEach((p) => {
        p.is_default = false;
      });
    }

    const updatedPolicy: CancellationPolicy = {
      id: policyId,
      name: cleanName,
      display_name: cleanDisplayName,
      description: cleanDescription,
      is_default: Boolean(isDefault),
      active: true,
      tiers: sortedTiers.map((t, idx) => ({
        ...t,
        id: t.id || `tier_${Date.now()}_${idx}`,
        policy_id: policyId,
        tier_order: idx + 1,
      })),
      updated_at: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      inMemoryPolicies[existingIdx] = updatedPolicy;
    } else {
      inMemoryPolicies.push(updatedPolicy);
    }
    return updatedPolicy;
  }

  // PostgreSQL transactional save
  const { pool } = await import("@/lib/db");
  const client = await pool.connect();

  try {
    await client.query("BEGIN;");

    let policyId = id;

    // If isDefault is requested, unset existing default
    if (isDefault) {
      await client.query(`UPDATE cancellation_policies SET is_default = false WHERE is_default = true;`);
    }

    if (policyId) {
      await client.query(
        `UPDATE cancellation_policies
         SET display_name = $1, description = $2, is_default = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $4 OR id::text = $4;`,
        [cleanDisplayName, cleanDescription, Boolean(isDefault), policyId]
      );
    } else {
      const insRes = await client.query(
        `INSERT INTO cancellation_policies (name, display_name, description, is_default)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (name) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           description = EXCLUDED.description,
           is_default = EXCLUDED.is_default,
           updated_at = CURRENT_TIMESTAMP
         RETURNING id;`,
        [cleanName, cleanDisplayName, cleanDescription, Boolean(isDefault)]
      );
      policyId = insRes.rows[0].id;
    }

    // Replace tiers atomically
    await client.query(`DELETE FROM cancellation_policy_tiers WHERE policy_id = $1;`, [policyId]);

    for (let i = 0; i < sortedTiers.length; i++) {
      const t = sortedTiers[i];
      await client.query(
        `INSERT INTO cancellation_policy_tiers (
           policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee,
           refund_platform_fee, guest_explanation, tier_order
         ) VALUES ($1, $2, $3, $4, $5, $6, $7);`,
        [
          policyId,
          t.cutoff_hours,
          t.refund_room_rate_bps,
          Boolean(t.refund_cleaning_fee),
          Boolean(t.refund_platform_fee),
          t.guest_explanation,
          i + 1,
        ]
      );
    }

    await client.query("COMMIT;");

    return (await getCancellationPolicyById(policyId!))!;
  } catch (err) {
    await client.query("ROLLBACK;");
    throw err;
  } finally {
    client.release();
  }
}
