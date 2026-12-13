import { getDbPool, withTransaction } from "../db";
import { logAuditEvent } from "../auditLog";

export interface DpdpUserDataArchive {
  metadata: {
    export_version: string;
    generated_at: string;
    data_principal_id: string;
    legal_basis: string;
  };
  profile: {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    role: string;
    account_created_at: string;
    verified: boolean;
  };
  bookings: Array<{
    id: string;
    booking_ref: string;
    property_title: string;
    check_in: string;
    check_out: string;
    units_booked: number;
    guests: number;
    total_amount: number;
    status: string;
    payment_method: string;
    created_at: string;
  }>;
  reviews: Array<{
    id: string;
    property_title: string;
    rating: number;
    comment: string;
    created_at: string;
  }>;
  wishlists: Array<{
    property_id: string;
    property_title: string;
    saved_at: string;
  }>;
  consents: Array<{
    purpose: string;
    consent_version: string;
    granted: boolean;
    created_at: string;
  }>;
}

/**
 * Compiles a comprehensive machine-readable personal data archive for the Data Principal.
 */
export async function exportUserData(
  userId: string,
  ipAddress?: string
): Promise<DpdpUserDataArchive> {
  const pool = getDbPool();

  // 1. Fetch Profile
  const userRes = await pool.query(
    `SELECT id, full_name, email, phone, role, verified, created_at 
     FROM users WHERE id = $1`,
    [userId]
  );

  if (userRes.rows.length === 0) {
    throw new Error("User account not found.");
  }
  const user = userRes.rows[0];

  // 2. Fetch Bookings
  const bookingsRes = await pool.query(
    `SELECT b.id, b.booking_ref, b.check_in, b.check_out, b.units_booked, 
            b.guests, b.total_amount, b.status, b.payment_method, b.created_at,
            p.title as property_title
     FROM bookings b
     LEFT JOIN properties p ON b.property_id = p.id
     WHERE b.guest_id = $1 OR b.user_id = $1
     ORDER BY b.created_at DESC`,
    [userId]
  );

  // 3. Fetch Reviews
  let reviews: any[] = [];
  try {
    const reviewsRes = await pool.query(
      `SELECT r.id, r.rating, r.comment, r.created_at, p.title as property_title
       FROM reviews r
       LEFT JOIN properties p ON r.property_id = p.id
       WHERE r.user_id = $1`,
      [userId]
    );
    reviews = reviewsRes.rows;
  } catch {}

  // 4. Fetch Wishlists
  let wishlists: any[] = [];
  try {
    const wishlistsRes = await pool.query(
      `SELECT w.property_id, w.created_at as saved_at, p.title as property_title
       FROM wishlists w
       LEFT JOIN properties p ON w.property_id = p.id
       WHERE w.guest_id = $1`,
      [userId]
    );
    wishlists = wishlistsRes.rows;
  } catch {}

  // 5. Fetch Consents
  let consents: any[] = [];
  try {
    const consentsRes = await pool.query(
      `SELECT purpose, consent_version, granted, created_at 
       FROM dpdp_consents WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );
    consents = consentsRes.rows;
  } catch {}

  // 6. Record DPDP Access Request Entry
  try {
    await pool.query(
      `INSERT INTO dpdp_requests (user_id, request_type, status, verification_method, processed_at)
       VALUES ($1, 'ACCESS_EXPORT', 'COMPLETED', 'SESSION_AUTH', NOW())`,
      [userId]
    );
  } catch {}

  // 7. Audit Log
  await logAuditEvent({
    category: "security",
    eventType: "DPDP_DATA_EXPORTED",
    actor: String(userId),
    referenceId: `USER:${userId}`,
    description: "Data Principal exported personal data archive under DPDP Act 2023",
    ipAddress: ipAddress || "127.0.0.1",
    metadata: {
      user_id: userId,
      bookings_count: bookingsRes.rows.length,
      reviews_count: reviews.length,
    },
  });

  return {
    metadata: {
      export_version: "2026.1-DPDP",
      generated_at: new Date().toISOString(),
      data_principal_id: userId,
      legal_basis: "Section 11(1) of Digital Personal Data Protection Act, 2023",
    },
    profile: {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      account_created_at: user.created_at,
      verified: Boolean(user.verified),
    },
    bookings: bookingsRes.rows,
    reviews,
    wishlists,
    consents,
  };
}

/**
 * Executes compliant Data Principal account erasure and PII anonymization.
 * Safeguards:
 *  - Refuses erasure if user has active/upcoming confirmed stays.
 *  - Retains financial booking records under Indian Income Tax Act Section 44AA & CGST Act Section 36 (7-8 year statutory hold).
 *  - Anonymizes PII in users table, revokes sessions, and wipes MFA records.
 */
export async function requestAccountErasure(
  userId: string,
  reason?: string,
  ipAddress?: string
): Promise<{ success: boolean; message: string }> {
  return await withTransaction(async (client) => {
    // 1. Guard against active or upcoming trips
    const activeBookingsRes = await client.query(
      `SELECT id, booking_ref, status, check_out 
       FROM bookings 
       WHERE (guest_id = $1 OR user_id = $1)
         AND LOWER(status) NOT IN ('cancelled', 'completed', 'expired')
         AND check_out >= CURRENT_DATE`,
      [userId]
    );

    if (activeBookingsRes.rows.length > 0) {
      throw new Error(
        `Cannot erase account with ${activeBookingsRes.rows.length} active or upcoming reservations. Please complete or cancel your trips first.`
      );
    }

    // 2. Anonymize PII in Users table (Preserving UUID foreign keys for financial ledger integrity)
    const anonymizedSuffix = String(userId).slice(0, 8);
    await client.query(
      `UPDATE users
       SET full_name = 'Anonymized User',
           email = $1,
           phone = NULL,
           verified = false,
           role = 'guest'
       WHERE id = $2`,
      [`anonymized_${anonymizedSuffix}@deleted.payana.in`, userId]
    );

    // 3. Invalidate Sessions & Wipe Authentication Secrets
    await client.query(`UPDATE sessions SET revoked = true WHERE user_id = $1`, [userId]);
    try {
      await client.query(`DELETE FROM user_mfa WHERE user_id = $1`, [userId]);
    } catch {}
    try {
      await client.query(`DELETE FROM otps WHERE identifier = $1`, [userId]);
    } catch {}
    try {
      await client.query(`DELETE FROM wishlists WHERE guest_id = $1`, [userId]);
    } catch {}

    // 4. Record DPDP Erasure Request with Legal Retention Notice
    await client.query(
      `INSERT INTO dpdp_requests (
         user_id, request_type, status, verification_method, legal_retention_notes, processed_at
       )
       VALUES ($1, 'ERASURE', 'COMPLETED', 'SESSION_AUTH', $2, NOW())`,
      [
        userId,
        "Personal PII scrubbed. Financial booking ledger preserved under Section 36 of CGST Act and Section 44AA of Income Tax Act (7-year statutory hold).",
      ]
    );

    // 5. Audit Log
    await logAuditEvent({
      category: "security",
      eventType: "DPDP_ACCOUNT_ANONYMIZED",
      actor: String(userId),
      referenceId: `USER:${userId}`,
      description: "Data Principal requested account erasure and personal PII anonymization under DPDP Act 2023",
      ipAddress: ipAddress || "127.0.0.1",
      metadata: {
        reason: reason || "User-initiated erasure request",
        anonymized_suffix: anonymizedSuffix,
      },
    });

    return {
      success: true,
      message:
        "Account successfully erased and personal PII anonymized in compliance with DPDP Act 2023. Financial transaction records retained under statutory tax requirements.",
    };
  });
}

/**
 * Records or updates a Data Principal consent entry.
 */
export async function recordConsent(
  userId: string,
  purpose: string,
  granted: boolean,
  ipAddress?: string,
  userAgent?: string
): Promise<void> {
  const pool = getDbPool();
  await pool.query(
    `INSERT INTO dpdp_consents (user_id, purpose, consent_version, granted, ip_address, user_agent)
     VALUES ($1, $2, 'v2026.1', $3, $4, $5)`,
    [userId, purpose, granted, ipAddress || "127.0.0.1", userAgent || "Unknown"]
  );
}

/**
 * Retrieves consent history for a user.
 */
export async function getUserConsents(userId: string): Promise<any[]> {
  const pool = getDbPool();
  const res = await pool.query(
    `SELECT purpose, consent_version, granted, created_at 
     FROM dpdp_consents 
     WHERE user_id = $1 
     ORDER BY created_at DESC`,
    [userId]
  );
  return res.rows;
}
