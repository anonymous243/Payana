/**
 * Host payout lifecycle (server-authoritative).
 *
 *   SCHEDULED --(maker creates batch)--> IN_BATCH --(UTR recorded)--> PAID
 *        |                                  |
 *        +--> ON_HOLD <---------------------+   (hold / release by finance)
 *        +--> CANCELLED                         (booking cancelled; rows are never deleted)
 *
 * Amounts come only from the booking's stored price snapshot
 * (price_breakdown.host_payout.net_payout_paise). Bank details come only from the host's
 * encrypted host_profiles row. Nothing in a bank file is taken from the browser.
 */
import crypto from "crypto";
import { sql, withTransaction } from "@/lib/db";
import { PAYOUT_DELAY_HOURS } from "@/lib/bookings/checkIn";
import { decryptSensitiveData } from "@/lib/encryption";
import { generateBatchPayoutCsv, BankFormat, TransferMode, PayoutRecord } from "./payoutCsv";

export const PAYOUT_STATUSES = ["SCHEDULED", "IN_BATCH", "PAID", "ON_HOLD", "CANCELLED"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/** payout_batch_id value for a payout that is not in any batch (column is NOT NULL). */
export const UNBATCHED = "PENDING_BATCH";

/** NEFT/RTGS UTRs are 16/22 alphanumeric characters; IMPS references are 12 digits. */
export const UTR_PATTERN = /^[A-Z0-9]{12,22}$/;
const DEBIT_ACCOUNT_PATTERN = /^[0-9]{9,18}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const BANK_FORMATS: readonly BankFormat[] = ["universal", "hdfc", "icici", "sbi"];
export const TRANSFER_MODES: readonly TransferMode[] = ["NEFT", "RTGS", "IMPS", "AUTO"];
export const MAX_BATCH_SIZE = 200;
const COMPANY_NAME = "ZORVAK STUDIOS LLP - PAYANA";

export class PayoutError extends Error {
  constructor(
    public code: string,
    message: string,
    public httpStatus = 400,
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "PayoutError";
  }
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function normalizeUtr(raw: unknown): string | null {
  const value = String(raw ?? "").trim().toUpperCase();
  return UTR_PATTERN.test(value) ? value : null;
}

/**
 * True when money for this payout may already have left, or is about to leave, the company
 * account. Unknown (legacy) statuses count as committed so they always go to admin review.
 */
export function isPayoutCommitted(status: unknown): boolean {
  const s = String(status || "").toUpperCase();
  return s !== "SCHEDULED" && s !== "ON_HOLD" && s !== "CANCELLED";
}

function toInrString(paise: number): string {
  return (paise / 100).toFixed(2);
}

function parsePaise(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function recordPayoutEvent(
  client: any,
  bookingId: string | null,
  eventType: string,
  newStatus: string,
  reason: string,
  metadata: Record<string, unknown>
) {
  if (!bookingId) return;
  await client.query(
    `INSERT INTO booking_events (booking_id, event_type, old_status, new_status, reason, metadata)
     VALUES ($1, $2, NULL, $3, $4, $5);`,
    [bookingId, eventType, newStatus, reason, JSON.stringify(metadata)]
  );
}

// ---------------------------------------------------------------------------
// Scheduling (called by the complete-bookings cron)
// ---------------------------------------------------------------------------

export interface ScheduleResult {
  scheduled: number;
  onHold: number;
  skippedNoSnapshot: string[];
}

/**
 * Creates one SCHEDULED payout per Completed booking, or per booking Checked-in more than
 * PAYOUT_DELAY_HOURS ago (check-in confirmation), that has none yet. Bookings with a refund,
 * a payment review or a refund flag get an ON_HOLD payout instead, for finance to decide.
 * Bookings without a payout amount in their price snapshot are skipped and reported.
 */
export async function schedulePayoutsForCompletedBookings(): Promise<ScheduleResult> {
  return withTransaction(async (client) => {
    const candidates = await client.query(
      `SELECT b.id, b.booking_ref,
              COALESCE(p.host_id, p.owner_id) AS host_id,
              b.price_breakdown->'host_payout'->>'net_payout_paise' AS net_payout_paise,
              COALESCE(b.payment_review_required, false) AS payment_review_required,
              COALESCE(b.refund_required, false) AS refund_required,
              EXISTS (
                SELECT 1 FROM refunds r
                WHERE r.booking_id = b.id AND r.status IN ('PENDING', 'PROCESSING', 'REFUNDED')
              ) AS has_refund
       FROM bookings b
       JOIN properties p ON p.id = b.property_id
       WHERE (b.status = 'Completed'
              OR (b.status = 'Checked-in' AND b.checked_in_at IS NOT NULL
                  AND b.checked_in_at <= now() - make_interval(hours => ${PAYOUT_DELAY_HOURS})))
         AND COALESCE(b.cancellation_status, '') NOT IN ('CANCELLATION_REVIEW', 'CANCELLED')
         AND NOT EXISTS (
           SELECT 1 FROM payouts po WHERE po.booking_id = b.id AND po.status <> 'CANCELLED'
         )
       ORDER BY b.check_out
       LIMIT 500
       FOR UPDATE OF b SKIP LOCKED;`
    );

    const result: ScheduleResult = { scheduled: 0, onHold: 0, skippedNoSnapshot: [] };

    for (const row of candidates.rows) {
      const amountPaise = parsePaise(row.net_payout_paise);
      if (!amountPaise || !row.host_id) {
        result.skippedNoSnapshot.push(String(row.booking_ref));
        continue;
      }

      let holdReason: string | null = null;
      if (row.has_refund) holdReason = "Booking has a refund on record. Confirm the host amount before paying.";
      else if (row.payment_review_required) holdReason = "Booking payment is under review.";
      else if (row.refund_required) holdReason = "Booking is flagged refund_required.";
      const status: PayoutStatus = holdReason ? "ON_HOLD" : "SCHEDULED";

      const ins = await client.query(
        `INSERT INTO payouts (payout_batch_id, host_id, booking_id, amount_inr, amount_paise, status, hold_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (booking_id) WHERE status <> 'CANCELLED' AND booking_id IS NOT NULL DO NOTHING
         RETURNING id;`,
        [UNBATCHED, row.host_id, row.id, toInrString(amountPaise), amountPaise, status, holdReason]
      );
      if (ins.rows.length === 0) continue;

      await recordPayoutEvent(client, row.id, "PAYOUT_SCHEDULED", status, holdReason || "Host payout scheduled after stay completed.", {
        payout_id: ins.rows[0].id,
        amount_paise: amountPaise,
      });
      if (status === "ON_HOLD") result.onHold++;
      else result.scheduled++;
    }

    return result;
  });
}

// ---------------------------------------------------------------------------
// Cancellation helpers (used inside the cancellation transaction)
// ---------------------------------------------------------------------------

/** Locks and returns every payout row of a booking. Caller must be inside a transaction. */
export async function lockBookingPayouts(client: any, bookingId: string) {
  const res = await client.query(
    `SELECT id, status, payout_batch_id, utr FROM payouts WHERE booking_id = $1 FOR UPDATE;`,
    [bookingId]
  );
  return res.rows as Array<{ id: string; status: string; payout_batch_id: string | null; utr: string | null }>;
}

/**
 * Marks a booking's not-yet-batched payouts CANCELLED (never deletes them).
 * Caller must hold the payout locks (lockBookingPayouts) inside the same transaction.
 */
export async function cancelOpenPayouts(
  client: any,
  bookingId: string,
  actorUserId: string | null,
  reason: string
): Promise<string[]> {
  const res = await client.query(
    `UPDATE payouts
     SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP, cancelled_by = $2,
         cancel_reason = $3, updated_at = CURRENT_TIMESTAMP
     WHERE booking_id = $1 AND status IN ('SCHEDULED', 'ON_HOLD')
     RETURNING id;`,
    [bookingId, isUuid(actorUserId) ? actorUserId : null, reason.slice(0, 500)]
  );
  return res.rows.map((r: any) => String(r.id));
}

// ---------------------------------------------------------------------------
// Read model for the admin finance screen
// ---------------------------------------------------------------------------

export async function listPayouts(status?: string | null) {
  const filter = status && (PAYOUT_STATUSES as readonly string[]).includes(status) ? status : null;
  return sql`
    SELECT po.id, po.status,
           COALESCE(po.amount_paise, ROUND(po.amount_inr * 100)::bigint) AS amount_paise,
           po.payout_batch_id, po.utr, po.paid_at, po.hold_reason, po.cancel_reason, po.created_at,
           b.booking_ref, b.check_in, b.check_out, b.status AS booking_status, b.cancellation_status,
           p.title AS property_title,
           u.full_name AS host_name,
           hp.bank_account_last4, hp.ifsc, hp.bank_name,
           COALESCE(hp.bank_verified, false) AS bank_verified,
           COALESCE(hp.admin_approved, false) AS admin_approved,
           pb.batch_ref, pb.status AS batch_status
    FROM payouts po
    LEFT JOIN bookings b ON b.id = po.booking_id
    LEFT JOIN properties p ON p.id = b.property_id
    LEFT JOIN users u ON u.id = po.host_id
    LEFT JOIN host_profiles hp ON hp.host_id = po.host_id
    LEFT JOIN payout_batches pb ON pb.id::text = po.payout_batch_id
    WHERE (${filter}::text IS NULL OR po.status = ${filter}::text)
    ORDER BY po.created_at DESC
    LIMIT 500;
  `;
}

export async function listPayoutBatches() {
  return sql`
    SELECT pb.id, pb.batch_ref, pb.status, pb.bank_format, pb.transfer_mode, pb.payout_count,
           pb.total_paise, pb.created_by, pb.approved_by, pb.approved_at, pb.rejected_at,
           pb.reject_reason, pb.created_at,
           cu.email AS created_by_email, au.email AS approved_by_email
    FROM payout_batches pb
    LEFT JOIN users cu ON cu.id = pb.created_by
    LEFT JOIN users au ON au.id = pb.approved_by
    ORDER BY pb.created_at DESC
    LIMIT 100;
  `;
}

// ---------------------------------------------------------------------------
// Batches (maker-checker)
// ---------------------------------------------------------------------------

interface LockedPayoutRow {
  id: string;
  status: string;
  payout_batch_id: string;
  amount_paise: string | number | null;
  booking_id: string | null;
  booking_ref: string | null;
  booking_status: string | null;
  cancellation_status: string | null;
  payment_review_required: boolean | null;
  refund_required: boolean | null;
  check_in_window_passed: boolean | null;
  bank_verified: boolean | null;
  admin_approved: boolean | null;
  has_bank_account: boolean;
  ifsc: string | null;
}

async function lockPayoutsWithContext(client: any, where: string, params: any[]): Promise<LockedPayoutRow[]> {
  const res = await client.query(
    `SELECT po.id, po.status, po.payout_batch_id, po.amount_paise, po.booking_id,
            b.booking_ref, b.status AS booking_status, b.cancellation_status,
            (b.status = 'Checked-in' AND b.checked_in_at IS NOT NULL
             AND b.checked_in_at <= now() - make_interval(hours => ${PAYOUT_DELAY_HOURS})) AS check_in_window_passed,
            b.payment_review_required, b.refund_required,
            hp.bank_verified, hp.admin_approved,
            (hp.bank_account_encrypted IS NOT NULL AND hp.bank_account_encrypted <> '') AS has_bank_account,
            hp.ifsc
     FROM payouts po
     LEFT JOIN bookings b ON b.id = po.booking_id
     LEFT JOIN host_profiles hp ON hp.host_id = po.host_id
     WHERE ${where}
     ORDER BY po.created_at, po.id
     FOR UPDATE OF po;`,
    params
  );
  return res.rows;
}

/** Why a payout may not be paid right now, or null if it may. Status checks are the caller's. */
function payoutBlocker(row: LockedPayoutRow): string | null {
  if (!row.booking_id) return "no booking";
  const stayDone = row.booking_status === "Completed" || (row.booking_status === "Checked-in" && row.check_in_window_passed);
  if (!stayDone) return `booking is ${row.booking_status || "unknown"}`;
  const cs = String(row.cancellation_status || "").toUpperCase();
  if (cs === "CANCELLATION_REVIEW" || cs === "CANCELLED") return `booking cancellation is ${cs}`;
  if (row.payment_review_required) return "booking payment under review";
  if (row.refund_required) return "booking flagged refund_required";
  if (!row.bank_verified || !row.admin_approved) return "host bank not verified or host not approved";
  if (!row.has_bank_account || !row.ifsc) return "host bank details missing";
  if (!parsePaise(row.amount_paise)) return "payout amount missing";
  return null;
}

function newBatchRef(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `PB-${date}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

export async function createPayoutBatch(params: {
  payoutIds: unknown;
  format: unknown;
  mode: unknown;
  actorUserId: string;
}) {
  const { payoutIds, actorUserId } = params;
  const format = String(params.format || "") as BankFormat;
  const mode = String(params.mode || "") as TransferMode;

  if (!BANK_FORMATS.includes(format)) throw new PayoutError("INVALID_FORMAT", "Unknown bank file format.");
  if (!TRANSFER_MODES.includes(mode)) throw new PayoutError("INVALID_MODE", "Unknown transfer mode.");
  if (!isUuid(actorUserId)) throw new PayoutError("INVALID_ACTOR", "Admin account could not be identified.", 403);
  if (!Array.isArray(payoutIds) || payoutIds.length === 0 || payoutIds.length > MAX_BATCH_SIZE) {
    throw new PayoutError("INVALID_SELECTION", `Select between 1 and ${MAX_BATCH_SIZE} payouts.`);
  }
  const ids = Array.from(new Set(payoutIds.map(String)));
  if (ids.length !== payoutIds.length || !ids.every(isUuid)) {
    throw new PayoutError("INVALID_SELECTION", "Payout selection contains invalid or duplicate ids.");
  }

  return withTransaction(async (client) => {
    const rows = await lockPayoutsWithContext(client, "po.id = ANY($1::uuid[])", [ids]);
    if (rows.length !== ids.length) {
      throw new PayoutError("NOT_FOUND", "One or more selected payouts no longer exist.", 404);
    }

    const ineligible: Array<{ payout_id: string; booking_ref: string | null; reason: string }> = [];
    for (const row of rows) {
      const reason =
        row.status !== "SCHEDULED" || row.payout_batch_id !== UNBATCHED
          ? `payout is ${row.status}`
          : payoutBlocker(row);
      if (reason) ineligible.push({ payout_id: row.id, booking_ref: row.booking_ref, reason });
    }
    if (ineligible.length > 0) {
      throw new PayoutError("INELIGIBLE", "Some selected payouts cannot be batched.", 409, { ineligible });
    }

    const totalPaise = rows.reduce((sum, r) => sum + Number(r.amount_paise), 0);
    const batchRes = await client.query(
      `INSERT INTO payout_batches (batch_ref, status, bank_format, transfer_mode, payout_count, total_paise, created_by)
       VALUES ($1, 'PENDING_APPROVAL', $2, $3, $4, $5, $6)
       RETURNING id, batch_ref, status, payout_count, total_paise, created_at;`,
      [newBatchRef(), format, mode, rows.length, totalPaise, actorUserId]
    );
    const batch = batchRes.rows[0];

    await client.query(
      `UPDATE payouts
       SET status = 'IN_BATCH', payout_batch_id = $1, created_by = $2,
           approved_by = NULL, approved_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($3::uuid[]);`,
      [String(batch.id), actorUserId, ids]
    );

    for (const row of rows) {
      await recordPayoutEvent(client, row.booking_id, "PAYOUT_BATCHED", "IN_BATCH", `Added to payout batch ${batch.batch_ref}.`, {
        payout_id: row.id,
        batch_id: batch.id,
        batch_ref: batch.batch_ref,
      });
    }

    return { ...batch, payout_ids: ids };
  });
}

async function lockBatch(client: any, batchId: string) {
  if (!isUuid(batchId)) throw new PayoutError("NOT_FOUND", "Payout batch not found.", 404);
  const res = await client.query(`SELECT * FROM payout_batches WHERE id = $1 FOR UPDATE;`, [batchId]);
  if (res.rows.length === 0) throw new PayoutError("NOT_FOUND", "Payout batch not found.", 404);
  return res.rows[0];
}

/** Builds bank-file rows for the given payouts from the database (decrypted bank details). */
async function buildPayoutRecords(client: any, payoutIds: string[]): Promise<PayoutRecord[]> {
  const res = await client.query(
    `SELECT po.id, COALESCE(po.amount_paise, ROUND(po.amount_inr * 100)::bigint) AS amount_paise,
            b.booking_ref, b.check_in,
            hp.bank_account_encrypted, hp.ifsc, hp.bank_name, hp.account_holder_name,
            u.full_name, u.email, u.phone
     FROM payouts po
     JOIN bookings b ON b.id = po.booking_id
     JOIN host_profiles hp ON hp.host_id = po.host_id
     LEFT JOIN users u ON u.id = po.host_id
     WHERE po.id = ANY($1::uuid[])
     ORDER BY po.created_at, po.id;`,
    [payoutIds]
  );
  if (res.rows.length !== payoutIds.length) {
    throw new PayoutError("BANK_DETAILS_MISSING", "Host bank details are missing for one or more payouts.", 409);
  }

  return res.rows.map((r: any) => {
    let account: string;
    try {
      account = decryptSensitiveData(String(r.bank_account_encrypted || ""));
    } catch {
      throw new PayoutError(
        "BANK_DETAILS_UNREADABLE",
        `Host bank details for booking ${r.booking_ref} could not be decrypted. No file was generated.`,
        500
      );
    }
    if (!account) {
      throw new PayoutError("BANK_DETAILS_MISSING", `Host bank account missing for booking ${r.booking_ref}.`, 409);
    }
    return {
      id: String(r.id),
      bookingRef: String(r.booking_ref),
      hostName: String(r.account_holder_name || r.full_name || ""),
      bankAccount: account,
      ifsc: String(r.ifsc || ""),
      bankName: String(r.bank_name || ""),
      amount: Number(r.amount_paise) / 100,
      phone: r.phone || undefined,
      email: r.email || undefined,
      status: "IN_BATCH",
    } satisfies PayoutRecord;
  });
}

function batchFilename(batch: { batch_ref: string; bank_format: string; transfer_mode: string }) {
  return `payana_payout_${batch.batch_ref}_${batch.bank_format}_${String(batch.transfer_mode).toLowerCase()}.csv`;
}

function validateDebitAccount(raw: unknown): string {
  const debitAccount = String(raw ?? "").trim();
  if (!DEBIT_ACCOUNT_PATTERN.test(debitAccount)) {
    throw new PayoutError("INVALID_DEBIT_ACCOUNT", "Enter the company debit account number (9-18 digits).");
  }
  return debitAccount;
}

/**
 * Checker approves a pending batch: re-checks every payout, then generates the bank file from
 * the database. The approver must be a different admin from the creator.
 */
export async function approvePayoutBatch(params: { batchId: string; actorUserId: string; debitAccount: unknown }) {
  const { batchId, actorUserId } = params;
  const debitAccount = validateDebitAccount(params.debitAccount);
  if (!isUuid(actorUserId)) throw new PayoutError("INVALID_ACTOR", "Admin account could not be identified.", 403);

  return withTransaction(async (client) => {
    const batch = await lockBatch(client, batchId);
    if (batch.status !== "PENDING_APPROVAL") {
      throw new PayoutError("INVALID_STATE", `Batch is already ${batch.status}.`, 409);
    }
    if (String(batch.created_by) === String(actorUserId)) {
      throw new PayoutError(
        "MAKER_CHECKER",
        "Maker-checker: a different admin must approve this batch.",
        403
      );
    }

    const rows = await lockPayoutsWithContext(client, "po.payout_batch_id = $1", [String(batch.id)]);
    const blocked: Array<{ payout_id: string; booking_ref: string | null; reason: string }> = [];
    for (const row of rows) {
      const reason = row.status !== "IN_BATCH" ? `payout is ${row.status}` : payoutBlocker(row);
      if (reason) blocked.push({ payout_id: row.id, booking_ref: row.booking_ref, reason });
    }
    const totalPaise = rows.reduce((sum, r) => sum + Number(r.amount_paise || 0), 0);
    if (rows.length !== Number(batch.payout_count) || totalPaise !== Number(batch.total_paise)) {
      blocked.push({ payout_id: "-", booking_ref: null, reason: "batch contents changed since it was created" });
    }
    if (blocked.length > 0) {
      throw new PayoutError(
        "BATCH_NOT_APPROVABLE",
        "This batch can no longer be approved. Reject it and create a new one.",
        409,
        { blocked }
      );
    }

    const ids = rows.map((r) => r.id);
    const records = await buildPayoutRecords(client, ids);
    const csv = generateBatchPayoutCsv(records, {
      format: batch.bank_format as BankFormat,
      mode: batch.transfer_mode as TransferMode,
      debitAccount,
      companyName: COMPANY_NAME,
    });
    const fileSha256 = crypto.createHash("sha256").update(csv).digest("hex");

    await client.query(
      `UPDATE payout_batches
       SET status = 'APPROVED', approved_by = $2, approved_at = CURRENT_TIMESTAMP,
           file_sha256 = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1;`,
      [batch.id, actorUserId, fileSha256]
    );
    await client.query(
      `UPDATE payouts SET approved_by = $2, approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($1::uuid[]);`,
      [ids, actorUserId]
    );

    return {
      batch: { ...batch, status: "APPROVED", approved_by: actorUserId, file_sha256: fileSha256 },
      csv,
      filename: batchFilename(batch),
      payoutCount: ids.length,
      totalPaise,
    };
  });
}

/** Rejects (or, for the maker, withdraws) a pending batch. Its payouts go back to SCHEDULED. */
export async function rejectPayoutBatch(params: { batchId: string; actorUserId: string; reason: unknown }) {
  const { batchId, actorUserId } = params;
  const reason = String(params.reason ?? "").trim();
  if (!reason) throw new PayoutError("REASON_REQUIRED", "A reason is required to reject a batch.");
  if (!isUuid(actorUserId)) throw new PayoutError("INVALID_ACTOR", "Admin account could not be identified.", 403);

  return withTransaction(async (client) => {
    const batch = await lockBatch(client, batchId);
    if (batch.status !== "PENDING_APPROVAL") {
      throw new PayoutError("INVALID_STATE", `Only pending batches can be rejected (batch is ${batch.status}).`, 409);
    }
    const released = await client.query(
      `UPDATE payouts
       SET status = 'SCHEDULED', payout_batch_id = $2, created_by = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE payout_batch_id = $1 AND status = 'IN_BATCH'
       RETURNING id, booking_id;`,
      [String(batch.id), UNBATCHED]
    );
    await client.query(
      `UPDATE payout_batches
       SET status = 'REJECTED', rejected_by = $2, rejected_at = CURRENT_TIMESTAMP,
           reject_reason = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1;`,
      [batch.id, actorUserId, reason.slice(0, 500)]
    );
    for (const row of released.rows) {
      await recordPayoutEvent(client, row.booking_id, "PAYOUT_BATCH_REJECTED", "SCHEDULED", `Batch ${batch.batch_ref} rejected: ${reason.slice(0, 200)}`, {
        payout_id: row.id,
        batch_id: batch.id,
      });
    }
    return { batch: { ...batch, status: "REJECTED" }, releasedCount: released.rows.length };
  });
}

/** Re-generates the bank file of an approved batch, for payouts still unpaid in it. */
export async function regenerateApprovedBatchFile(params: { batchId: string; debitAccount: unknown }) {
  const debitAccount = validateDebitAccount(params.debitAccount);
  return withTransaction(async (client) => {
    const batch = await lockBatch(client, params.batchId);
    if (batch.status !== "APPROVED") {
      throw new PayoutError("INVALID_STATE", "Only approved batches have a bank file.", 409);
    }
    const res = await client.query(
      `SELECT id FROM payouts WHERE payout_batch_id = $1 AND status = 'IN_BATCH' ORDER BY created_at, id FOR UPDATE;`,
      [String(batch.id)]
    );
    const ids = res.rows.map((r: any) => String(r.id));
    if (ids.length === 0) {
      throw new PayoutError("NOTHING_TO_PAY", "Every payout in this batch is already paid or on hold.", 409);
    }
    const records = await buildPayoutRecords(client, ids);
    const csv = generateBatchPayoutCsv(records, {
      format: batch.bank_format as BankFormat,
      mode: batch.transfer_mode as TransferMode,
      debitAccount,
      companyName: COMPANY_NAME,
    });
    return { batch, csv, filename: batchFilename(batch), payoutCount: ids.length };
  });
}

// ---------------------------------------------------------------------------
// Single-payout actions
// ---------------------------------------------------------------------------

async function lockSinglePayout(client: any, payoutId: string) {
  if (!isUuid(payoutId)) throw new PayoutError("NOT_FOUND", "Payout not found.", 404);
  const res = await client.query(
    `SELECT po.*, pb.status AS batch_status, pb.batch_ref
     FROM payouts po
     LEFT JOIN payout_batches pb ON pb.id::text = po.payout_batch_id
     WHERE po.id = $1
     FOR UPDATE OF po;`,
    [payoutId]
  );
  if (res.rows.length === 0) throw new PayoutError("NOT_FOUND", "Payout not found.", 404);
  return res.rows[0];
}

/** Records the bank UTR for a payout in an approved batch and marks it PAID. */
export async function markPayoutPaid(params: { payoutId: string; utr: unknown; actorUserId: string }) {
  const { payoutId, actorUserId } = params;
  const utr = normalizeUtr(params.utr);
  if (!utr) {
    throw new PayoutError("INVALID_UTR", "Enter the bank UTR: 12 to 22 letters or digits, no spaces.");
  }
  if (!isUuid(actorUserId)) throw new PayoutError("INVALID_ACTOR", "Admin account could not be identified.", 403);

  return withTransaction(async (client) => {
    const payout = await lockSinglePayout(client, payoutId);
    if (payout.status !== "IN_BATCH" || payout.batch_status !== "APPROVED") {
      throw new PayoutError(
        "INVALID_STATE",
        `Only payouts in an approved batch can be marked paid (payout is ${payout.status}).`,
        409
      );
    }
    try {
      await client.query("SAVEPOINT mark_paid");
      await client.query(
        `UPDATE payouts
         SET status = 'PAID', utr = $2, paid_at = CURRENT_TIMESTAMP, paid_by = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1;`,
        [payout.id, utr, actorUserId]
      );
      await client.query("RELEASE SAVEPOINT mark_paid");
    } catch (err: any) {
      await client.query("ROLLBACK TO SAVEPOINT mark_paid");
      if (err?.code === "23505") {
        throw new PayoutError("UTR_DUPLICATE", "This UTR is already recorded on another payout.", 409);
      }
      throw err;
    }
    if (payout.booking_id) {
      await client.query(
        `UPDATE bookings SET escrow_status = 'Paid Out', updated_at = CURRENT_TIMESTAMP WHERE id = $1;`,
        [payout.booking_id]
      );
    }
    await recordPayoutEvent(client, payout.booking_id, "PAYOUT_PAID", "PAID", `Host payout paid. UTR ${utr}.`, {
      payout_id: payout.id,
      batch_ref: payout.batch_ref,
      utr,
      amount_paise: Number(payout.amount_paise),
    });
    return {
      id: String(payout.id),
      booking_id: payout.booking_id,
      before: { status: payout.status, utr: payout.utr || null },
      after: { status: "PAID", utr },
    };
  });
}

/** Puts a payout on hold: a scheduled one, or one in an approved batch the bank did not pay. */
export async function holdPayout(params: { payoutId: string; reason: unknown; actorUserId: string }) {
  const reason = String(params.reason ?? "").trim();
  if (!reason) throw new PayoutError("REASON_REQUIRED", "A reason is required to hold a payout.");

  return withTransaction(async (client) => {
    const payout = await lockSinglePayout(client, params.payoutId);
    const allowed =
      payout.status === "SCHEDULED" || (payout.status === "IN_BATCH" && payout.batch_status === "APPROVED");
    if (!allowed) {
      throw new PayoutError(
        "INVALID_STATE",
        payout.status === "IN_BATCH"
          ? "This payout is in a batch awaiting approval. Reject the batch instead."
          : `A ${payout.status} payout cannot be put on hold.`,
        409
      );
    }
    await client.query(
      `UPDATE payouts SET status = 'ON_HOLD', hold_reason = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1;`,
      [payout.id, reason.slice(0, 500)]
    );
    await recordPayoutEvent(client, payout.booking_id, "PAYOUT_ON_HOLD", "ON_HOLD", reason.slice(0, 200), {
      payout_id: payout.id,
      previous_status: payout.status,
      batch_ref: payout.batch_ref || null,
    });
    return { id: String(payout.id), before: { status: payout.status }, after: { status: "ON_HOLD", hold_reason: reason } };
  });
}

/** Releases a held payout back to SCHEDULED (outside any batch). */
export async function releasePayoutHold(params: { payoutId: string; reason: unknown; actorUserId: string }) {
  const reason = String(params.reason ?? "").trim();
  if (!reason) throw new PayoutError("REASON_REQUIRED", "A reason is required to release a hold.");

  return withTransaction(async (client) => {
    const payout = await lockSinglePayout(client, params.payoutId);
    if (payout.status !== "ON_HOLD") {
      throw new PayoutError("INVALID_STATE", `Only held payouts can be released (payout is ${payout.status}).`, 409);
    }
    await client.query(
      `UPDATE payouts
       SET status = 'SCHEDULED', payout_batch_id = $2, hold_reason = NULL, created_by = NULL,
           approved_by = NULL, approved_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1;`,
      [payout.id, UNBATCHED]
    );
    await recordPayoutEvent(client, payout.booking_id, "PAYOUT_HOLD_RELEASED", "SCHEDULED", reason.slice(0, 200), {
      payout_id: payout.id,
    });
    return { id: String(payout.id), before: { status: "ON_HOLD", hold_reason: payout.hold_reason }, after: { status: "SCHEDULED" } };
  });
}
