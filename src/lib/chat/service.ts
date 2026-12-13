import { getDbPool, withTransaction } from "@/lib/db";
import { isAdminRole } from "@/lib/permissions";

/**
 * Guest-host chat, one conversation per booking (owner-approved rules, 2026-12-09):
 * - Only the booking's guest and the property's host. Opens once the booking is Confirmed;
 *   read-only from 14 days after check-out, and for cancelled bookings.
 * - Phone numbers, emails and links are shown as "[contact hidden]" to guest and host until
 *   the check-in date (Asia/Kolkata). The stored text is unchanged (admins reviewing a report
 *   see it as written).
 * - Messages are never edited or deleted (DB trigger + app-role grants).
 * - Staff read only reported conversations or those on disputed bookings (see listReviewableChats).
 * Message text is never logged.
 */

export const CHAT_WINDOW_DAYS_AFTER_CHECKOUT = 14;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_REPORT_REASON_LENGTH = 500;
export const NOTIFY_THROTTLE_MINUTES = 30;
export const DISPUTE_STATUS = "Escrow Frozen / Dispute Raised";

/** Booking statuses in which guest and host may write to each other. */
export const CHAT_OPEN_STATUSES = ["Confirmed", "Awaiting Check-in", "Checked-in", "Completed", DISPUTE_STATUS];

export type ChatSide = "guest" | "host";
export type ChatUser = { id?: string | number | null; email?: string | null; role?: string | null };

export type ChatBooking = {
  id: string;
  booking_ref: string;
  status: string;
  cancellation_status: string | null;
  guest_name: string | null;
  guest_id: string | null;
  guest_email: string | null;
  stay_title: string | null;
  host_user_id: string | null;
  host_name: string | null;
  check_in: string;
  check_out: string;
  stay_started: boolean;
  window_open: boolean;
  closes_on: string;
};

export type ChatError = { ok: false; status: number; error: string };

const NOT_FOUND: ChatError = { ok: false, status: 404, error: "Booking not found." };

function db() {
  return getDbPool();
}

const BOOKING_SELECT = `
  SELECT b.id, b.booking_ref, b.status, b.cancellation_status, b.guest_name, b.guest_id::text AS guest_id,
         b.guest_email, COALESCE(b.property_title, p.title) AS stay_title,
         COALESCE(p.host_id, p.owner_id)::text AS host_user_id, p.owner_id::text AS owner_id, p.host_id::text AS host_id,
         hu.full_name AS host_name,
         b.check_in, b.check_out,
         b.check_in <= (now() AT TIME ZONE 'Asia/Kolkata')::date AS stay_started,
         (b.check_out + ${CHAT_WINDOW_DAYS_AFTER_CHECKOUT}) >= (now() AT TIME ZONE 'Asia/Kolkata')::date AS window_open,
         (b.check_out + ${CHAT_WINDOW_DAYS_AFTER_CHECKOUT}) AS closes_on
  FROM bookings b
  JOIN properties p ON p.id = b.property_id
  LEFT JOIN users hu ON hu.id = COALESCE(p.host_id, p.owner_id)`;

/** Which side of the booking this user is on, or null. Staff roles never use the chat as a party. */
export function chatSideFor(row: any, user: ChatUser): ChatSide | null {
  if (!row || !user?.id || isAdminRole(String(user.role || ""))) return null;
  const uid = String(user.id);
  if (String(row.owner_id) === uid || String(row.host_id) === uid) return "host";
  const email = String(user.email || "").trim().toLowerCase();
  if (String(row.guest_id) === uid) return "guest";
  if (email && String(row.guest_email || "").trim().toLowerCase() === email) return "guest";
  return null;
}

async function loadBooking(idOrRef: string, client?: any): Promise<any | null> {
  const ref = String(idOrRef || "").trim().slice(0, 100);
  if (!ref) return null;
  const res = await (client || db()).query(`${BOOKING_SELECT} WHERE b.id::text = $1 OR b.booking_ref = $1 LIMIT 1;`, [ref]);
  return res.rows[0] || null;
}

function canSendIn(row: any): boolean {
  const cs = String(row.cancellation_status || "").toUpperCase();
  return CHAT_OPEN_STATUSES.includes(row.status) && cs !== "CANCELLED" && Boolean(row.window_open);
}

/** Plain text only: tags and control characters removed, blank-line runs collapsed, trimmed. */
export function cleanMessageText(input: unknown): string {
  return String(input ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b(?:wa\.me|t\.me|instagram\.com|facebook\.com)\/\S*/gi;
// 10+ digits with optional separators: mobiles (+91 98xxxxxxxx), landlines with STD code.
// Dates (8 digits) and prices are left alone.
const PHONE_RE = /(?:\+?\d[\s\-().]{0,2}){9,}\d/g;

export const CONTACT_HIDDEN = "[contact hidden]";

/** Hides phone numbers, emails and links (shown before the check-in date). */
export function hideContacts(text: string): string {
  return text.replace(URL_RE, CONTACT_HIDDEN).replace(EMAIL_RE, CONTACT_HIDDEN).replace(PHONE_RE, CONTACT_HIDDEN);
}

export type ThreadMessage = { id: string; from: ChatSide; mine: boolean; body: string; sentAt: string };

export type ThreadResult =
  | {
      ok: true;
      side: ChatSide;
      booking: { ref: string; status: string; stayTitle: string; checkIn: string; checkOut: string };
      otherName: string;
      canSend: boolean;
      closesOn: string;
      contactsHidden: boolean;
      reported: boolean;
      messages: ThreadMessage[];
    }
  | ChatError;

/** The thread for the guest or host of a booking. Marks it read for that side. */
export async function getThread(idOrRef: string, user: ChatUser): Promise<ThreadResult> {
  const row = await loadBooking(idOrRef);
  const side = chatSideFor(row, user);
  if (!row || !side) return NOT_FOUND;

  const conv = (
    await db().query(`SELECT id, reported_at FROM conversations WHERE booking_id = $1;`, [row.id])
  ).rows[0];
  if (!conv && !CHAT_OPEN_STATUSES.includes(row.status)) {
    return { ok: false, status: 409, error: "Messages open once the booking is confirmed." };
  }

  let messages: ThreadMessage[] = [];
  if (conv) {
    const res = await db().query(
      `SELECT id, sender_role, body, created_at FROM conversation_messages
       WHERE conversation_id = $1 ORDER BY created_at ASC, id ASC LIMIT 1000;`,
      [conv.id]
    );
    const hide = !row.stay_started;
    messages = res.rows.map((m: any) => ({
      id: String(m.id),
      from: m.sender_role,
      mine: m.sender_role === side,
      body: hide ? hideContacts(m.body) : m.body,
      sentAt: new Date(m.created_at).toISOString(),
    }));
    await db().query(`UPDATE conversations SET ${side}_last_read_at = now() WHERE id = $1;`, [conv.id]);
  }

  return {
    ok: true,
    side,
    booking: {
      ref: row.booking_ref,
      status: row.status,
      stayTitle: row.stay_title || "Your stay",
      checkIn: String(row.check_in),
      checkOut: String(row.check_out),
    },
    otherName: side === "guest" ? row.host_name || "Your host" : row.guest_name || "Your guest",
    canSend: canSendIn(row),
    closesOn: String(row.closes_on),
    contactsHidden: !row.stay_started,
    reported: Boolean(conv?.reported_at),
    messages,
  };
}

export type SendResult =
  | { ok: true; messageId: string; notify: { to: ChatSide; conversationId: string; bookingRef: string; stayTitle: string } | null }
  | ChatError;

/** Appends a message from the guest or host. Creates the conversation on the first message. */
export async function sendMessage(idOrRef: string, user: ChatUser, rawBody: unknown): Promise<SendResult> {
  const body = cleanMessageText(rawBody);
  if (!body) return { ok: false, status: 400, error: "Write a message first." };
  if (body.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, status: 400, error: `Messages can be at most ${MAX_MESSAGE_LENGTH} characters.` };
  }

  return withTransaction(async (client) => {
    const row = await loadBooking(idOrRef, client);
    const side = chatSideFor(row, user);
    if (!row || !side) return NOT_FOUND;
    if (!canSendIn(row)) {
      return {
        ok: false,
        status: 409,
        error: CHAT_OPEN_STATUSES.includes(row.status)
          ? "This conversation is closed. For help, contact Payana support."
          : "Messages open once the booking is confirmed.",
      };
    }

    await client.query(`INSERT INTO conversations (booking_id) VALUES ($1) ON CONFLICT (booking_id) DO NOTHING;`, [row.id]);
    const conv = (
      await client.query(`SELECT id FROM conversations WHERE booking_id = $1 FOR UPDATE;`, [row.id])
    ).rows[0];

    const msg = await client.query(
      `INSERT INTO conversation_messages (conversation_id, sender_id, sender_role, body)
       VALUES ($1, $2, $3, $4) RETURNING id, created_at;`,
      [conv.id, String(user.id), side, body]
    );
    const other: ChatSide = side === "guest" ? "host" : "guest";

    // The sender has read everything up to their own message. Email the other side at most once
    // per NOTIFY_THROTTLE_MINUTES per conversation.
    const notified = await client.query(
      `UPDATE conversations
       SET last_message_at = $2, ${side}_last_read_at = $2,
           ${other}_notified_at = CASE
             WHEN ${other}_notified_at IS NULL OR ${other}_notified_at < now() - make_interval(mins => $3)
               THEN now() ELSE ${other}_notified_at END
       WHERE id = $1
       RETURNING (${other}_notified_at = now()) AS should_notify;`,
      [conv.id, msg.rows[0].created_at, NOTIFY_THROTTLE_MINUTES]
    );

    return {
      ok: true,
      messageId: String(msg.rows[0].id),
      notify: notified.rows[0]?.should_notify
        ? { to: other, conversationId: String(conv.id), bookingRef: row.booking_ref, stayTitle: row.stay_title || "your stay" }
        : null,
    };
  });
}

export type ReportResult = { ok: true; bookingRef: string; alreadyReported: boolean } | ChatError;

/** Guest or host flags the conversation for Payana staff. The first report's details are kept. */
export async function reportConversation(idOrRef: string, user: ChatUser, rawReason: unknown): Promise<ReportResult> {
  const reason = cleanMessageText(rawReason).slice(0, MAX_REPORT_REASON_LENGTH);
  if (!reason) return { ok: false, status: 400, error: "Tell us briefly what is wrong." };

  const row = await loadBooking(idOrRef);
  const side = chatSideFor(row, user);
  if (!row || !side) return NOT_FOUND;

  const res = await db().query(
    `UPDATE conversations
     SET reported_at = COALESCE(reported_at, now()),
         reported_by = COALESCE(reported_by, $2::uuid),
         reported_by_role = COALESCE(reported_by_role, $3),
         report_reason = COALESCE(report_reason, $4)
     WHERE booking_id = $1
     RETURNING (reported_by = $2::uuid AND report_reason = $4) AS this_report;`,
    [row.id, String(user.id), side, reason]
  );
  if (!res.rows[0]) return { ok: false, status: 409, error: "There are no messages to report yet." };
  return { ok: true, bookingRef: row.booking_ref, alreadyReported: !res.rows[0].this_report };
}

export type ConversationSummary = {
  bookingRef: string;
  stayTitle: string;
  otherName: string;
  status: string;
  lastMessageAt: string | null;
  unread: number;
};

/** The user's conversations (as guest and as host), newest first, with unread counts. */
export async function listMyConversations(user: ChatUser): Promise<ConversationSummary[]> {
  if (!user?.id || isAdminRole(String(user.role || ""))) return [];
  const uid = String(user.id);
  const email = String(user.email || "").trim().toLowerCase();
  const res = await db().query(
    `SELECT b.booking_ref, COALESCE(b.property_title, p.title) AS stay_title, b.status,
            c.last_message_at, b.guest_name, hu.full_name AS host_name,
            (p.owner_id::text = $1 OR p.host_id::text = $1) AS is_host,
            (SELECT count(*)::int FROM conversation_messages m
              WHERE m.conversation_id = c.id
                AND m.sender_role <> CASE WHEN (p.owner_id::text = $1 OR p.host_id::text = $1) THEN 'host' ELSE 'guest' END
                AND m.created_at > COALESCE(
                  CASE WHEN (p.owner_id::text = $1 OR p.host_id::text = $1) THEN c.host_last_read_at ELSE c.guest_last_read_at END,
                  'epoch'::timestamptz)) AS unread
     FROM conversations c
     JOIN bookings b ON b.id = c.booking_id
     JOIN properties p ON p.id = b.property_id
     LEFT JOIN users hu ON hu.id = COALESCE(p.host_id, p.owner_id)
     WHERE c.last_message_at IS NOT NULL
       AND (p.owner_id::text = $1 OR p.host_id::text = $1 OR b.guest_id::text = $1
            OR ($2 <> '' AND lower(b.guest_email) = $2))
     ORDER BY c.last_message_at DESC
     LIMIT 200;`,
    [uid, email]
  );
  return res.rows.map((r: any) => ({
    bookingRef: r.booking_ref,
    stayTitle: r.stay_title || "Stay",
    otherName: r.is_host ? r.guest_name || "Guest" : r.host_name || "Host",
    status: r.status,
    lastMessageAt: r.last_message_at ? new Date(r.last_message_at).toISOString() : null,
    unread: Number(r.unread || 0),
  }));
}

/** Email address of the side to notify (host account email, or the guest's account/booking email). */
export async function recipientEmail(bookingRef: string, to: ChatSide): Promise<string | null> {
  const res = await db().query(
    `SELECT CASE WHEN $2 = 'host' THEN hu.email ELSE COALESCE(gu.email, b.guest_email) END AS email
     FROM bookings b
     JOIN properties p ON p.id = b.property_id
     LEFT JOIN users hu ON hu.id = COALESCE(p.host_id, p.owner_id)
     LEFT JOIN users gu ON gu.id = b.guest_id
     WHERE b.booking_ref = $1 LIMIT 1;`,
    [bookingRef, to]
  );
  const email = String(res.rows[0]?.email || "").trim();
  return email.includes("@") ? email : null;
}

// ---------------------------------------------------------------------------------------------
// Staff review: only reported conversations or conversations on disputed bookings.
// ---------------------------------------------------------------------------------------------

const REVIEWABLE = `(c.reported_at IS NOT NULL OR b.status = '${DISPUTE_STATUS}')`;

export type ReviewableChat = {
  conversationId: string;
  bookingRef: string;
  stayTitle: string;
  bookingStatus: string;
  reportedAt: string | null;
  reportedByRole: string | null;
  reportReason: string | null;
  lastMessageAt: string | null;
  messageCount: number;
};

export async function listReviewableChats(): Promise<ReviewableChat[]> {
  const res = await db().query(
    `SELECT c.id, b.booking_ref, COALESCE(b.property_title, p.title) AS stay_title, b.status,
            c.reported_at, c.reported_by_role, c.report_reason, c.last_message_at,
            (SELECT count(*)::int FROM conversation_messages m WHERE m.conversation_id = c.id) AS message_count
     FROM conversations c
     JOIN bookings b ON b.id = c.booking_id
     JOIN properties p ON p.id = b.property_id
     WHERE ${REVIEWABLE}
     ORDER BY COALESCE(c.reported_at, c.last_message_at) DESC NULLS LAST
     LIMIT 200;`
  );
  return res.rows.map((r: any) => ({
    conversationId: String(r.id),
    bookingRef: r.booking_ref,
    stayTitle: r.stay_title || "Stay",
    bookingStatus: r.status,
    reportedAt: r.reported_at ? new Date(r.reported_at).toISOString() : null,
    reportedByRole: r.reported_by_role || null,
    reportReason: r.report_reason || null,
    lastMessageAt: r.last_message_at ? new Date(r.last_message_at).toISOString() : null,
    messageCount: Number(r.message_count || 0),
  }));
}

export type ReviewThread =
  | {
      ok: true;
      chat: ReviewableChat & { guestName: string; hostName: string };
      messages: Array<{ id: string; from: ChatSide; body: string; sentAt: string }>;
    }
  | ChatError;

/** Full thread as written, for staff. 404 unless the conversation is reported or disputed. */
export async function getThreadForReview(conversationId: string): Promise<ReviewThread> {
  const id = String(conversationId || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, status: 404, error: "Conversation not found." };
  const head = (
    await db().query(
      `SELECT c.id, b.booking_ref, COALESCE(b.property_title, p.title) AS stay_title, b.status,
              c.reported_at, c.reported_by_role, c.report_reason, c.last_message_at,
              b.guest_name, hu.full_name AS host_name
       FROM conversations c
       JOIN bookings b ON b.id = c.booking_id
       JOIN properties p ON p.id = b.property_id
       LEFT JOIN users hu ON hu.id = COALESCE(p.host_id, p.owner_id)
       WHERE c.id = $1 AND ${REVIEWABLE};`,
      [id]
    )
  ).rows[0];
  if (!head) return { ok: false, status: 404, error: "Conversation not found or not open for review." };

  const msgs = await db().query(
    `SELECT id, sender_role, body, created_at FROM conversation_messages
     WHERE conversation_id = $1 ORDER BY created_at ASC, id ASC LIMIT 2000;`,
    [id]
  );
  return {
    ok: true,
    chat: {
      conversationId: String(head.id),
      bookingRef: head.booking_ref,
      stayTitle: head.stay_title || "Stay",
      bookingStatus: head.status,
      reportedAt: head.reported_at ? new Date(head.reported_at).toISOString() : null,
      reportedByRole: head.reported_by_role || null,
      reportReason: head.report_reason || null,
      lastMessageAt: head.last_message_at ? new Date(head.last_message_at).toISOString() : null,
      messageCount: msgs.rows.length,
      guestName: head.guest_name || "Guest",
      hostName: head.host_name || "Host",
    },
    messages: msgs.rows.map((m: any) => ({
      id: String(m.id),
      from: m.sender_role,
      body: m.body,
      sentAt: new Date(m.created_at).toISOString(),
    })),
  };
}
