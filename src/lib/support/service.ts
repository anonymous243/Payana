import crypto from "crypto";
import { getDbPool, withTransaction } from "@/lib/db";
import { isAdminRole } from "@/lib/permissions";

/**
 * Support inbox. Guests and hosts open tickets (optionally about one of their bookings) and
 * reply; staff with messages:read see every ticket, staff with messages:write reply, add
 * internal notes (never shown to the user), assign and change status.
 *
 * Status: OPEN (needs staff) -> WAITING_ON_USER (staff replied) -> RESOLVED. A user reply
 * always moves the ticket back to OPEN. Messages are never edited or deleted. Text is never logged.
 */

export const TICKET_CATEGORIES = {
  BOOKING: "A booking",
  PAYMENT_REFUND: "Payment or refund",
  CANCELLATION: "Cancellation",
  HOST_LISTING: "My listing (hosts)",
  PAYOUT: "Payouts (hosts)",
  ACCOUNT: "My account or sign-in",
  SAFETY: "Safety concern",
  OTHER: "Something else",
} as const;
export type TicketCategory = keyof typeof TICKET_CATEGORIES;

export const TICKET_STATUSES = ["OPEN", "WAITING_ON_USER", "RESOLVED"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const MAX_SUBJECT = 150;
export const MAX_BODY = 5000;

export type SupportUser = { id?: string | number | null; email?: string | null; role?: string | null };
export type SupportError = { ok: false; status: number; error: string };

function db() {
  return getDbPool();
}

/** Plain text only: tags and control characters removed, blank-line runs collapsed, trimmed. */
export function cleanText(input: unknown): string {
  return String(input ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function userSide(user: SupportUser): "guest" | "host" | null {
  if (!user?.id) return null;
  const role = String(user.role || "").toLowerCase();
  if (isAdminRole(role)) return null;
  return role === "host" ? "host" : role === "guest" ? "guest" : null;
}

function validBody(raw: unknown): { ok: true; body: string } | SupportError {
  const body = cleanText(raw);
  if (!body) return { ok: false, status: 400, error: "Write a message first." };
  if (body.length > MAX_BODY) return { ok: false, status: 400, error: `Messages can be at most ${MAX_BODY} characters.` };
  return { ok: true, body };
}

function newTicketRef(): string {
  // 8 characters from an unambiguous alphabet: about 10^12 combinations.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  let s = "";
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return `SUP-${s}`;
}

/** The booking id if the user is its guest or the host of its property; null otherwise. */
async function ownBookingId(client: any, user: SupportUser, bookingRef: string): Promise<string | null> {
  const res = await client.query(
    `SELECT b.id FROM bookings b JOIN properties p ON p.id = b.property_id
     WHERE b.booking_ref = $1
       AND (b.guest_id::text = $2 OR p.owner_id::text = $2 OR p.host_id::text = $2
            OR ($3 <> '' AND lower(b.guest_email) = $3))
     LIMIT 1;`,
    [bookingRef, String(user.id), String(user.email || "").trim().toLowerCase()]
  );
  return res.rows[0]?.id ?? null;
}

export type CreateResult = { ok: true; ticketRef: string } | SupportError;

export async function createTicket(
  user: SupportUser,
  input: { category?: unknown; subject?: unknown; body?: unknown; bookingRef?: unknown }
): Promise<CreateResult> {
  const side = userSide(user);
  if (!side) return { ok: false, status: 403, error: "Sign in as a guest or host to contact support." };

  const category = String(input.category || "") as TicketCategory;
  if (!(category in TICKET_CATEGORIES)) return { ok: false, status: 400, error: "Choose what your question is about." };
  const subject = cleanText(input.subject).replace(/\s+/g, " ");
  if (!subject) return { ok: false, status: 400, error: "Add a short subject." };
  if (subject.length > MAX_SUBJECT) return { ok: false, status: 400, error: `The subject can be at most ${MAX_SUBJECT} characters.` };
  const body = validBody(input.body);
  if (!body.ok) return body;
  const bookingRef = String(input.bookingRef || "").trim().slice(0, 60);

  return withTransaction(async (client) => {
    let bookingId: string | null = null;
    if (bookingRef) {
      bookingId = await ownBookingId(client, user, bookingRef);
      if (!bookingId) return { ok: false, status: 404, error: "We could not find that booking on your account." };
    }

    let ticket: any = null;
    for (let attempt = 0; attempt < 5 && !ticket; attempt++) {
      const res = await client.query(
        `INSERT INTO support_tickets (ticket_ref, user_id, user_role, booking_id, category, subject, last_user_message_at, user_last_read_at)
         VALUES ($1, $2, $3, $4, $5, $6, now(), now())
         ON CONFLICT (ticket_ref) DO NOTHING
         RETURNING id, ticket_ref;`,
        [newTicketRef(), String(user.id), side, bookingId, category, subject]
      );
      ticket = res.rows[0] || null;
    }
    if (!ticket) throw new Error("Could not allocate a ticket number.");

    await client.query(
      `INSERT INTO support_ticket_messages (ticket_id, author_id, author_kind, body) VALUES ($1, $2, 'user', $3);`,
      [ticket.id, String(user.id), body.body]
    );
    return { ok: true, ticketRef: ticket.ticket_ref };
  });
}

export type TicketSummary = {
  ticketRef: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  bookingRef: string | null;
  createdAt: string;
  updatedAt: string;
  unreadReplies: number;
};

const iso = (v: any) => (v ? new Date(v).toISOString() : null);

export async function listMyTickets(user: SupportUser): Promise<TicketSummary[]> {
  if (!userSide(user)) return [];
  const res = await db().query(
    `SELECT t.ticket_ref, t.category, t.subject, t.status, b.booking_ref, t.created_at, t.updated_at,
            (SELECT count(*)::int FROM support_ticket_messages m
              WHERE m.ticket_id = t.id AND m.author_kind = 'staff' AND NOT m.internal_note
                AND m.created_at > COALESCE(t.user_last_read_at, 'epoch'::timestamptz)) AS unread
     FROM support_tickets t
     LEFT JOIN bookings b ON b.id = t.booking_id
     WHERE t.user_id::text = $1
     ORDER BY t.updated_at DESC
     LIMIT 200;`,
    [String(user.id)]
  );
  return res.rows.map((r: any) => ({
    ticketRef: r.ticket_ref,
    category: r.category,
    subject: r.subject,
    status: r.status,
    bookingRef: r.booking_ref || null,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    unreadReplies: Number(r.unread || 0),
  }));
}

export type TicketMessage = { id: string; from: "user" | "staff"; internal: boolean; body: string; sentAt: string; authorName?: string };

export type UserTicketResult =
  | { ok: true; ticket: Omit<TicketSummary, "unreadReplies">; messages: TicketMessage[] }
  | SupportError;

const TICKET_NOT_FOUND: SupportError = { ok: false, status: 404, error: "Ticket not found." };

/** The user's own ticket, without internal notes. Marks staff replies as read. */
export async function getMyTicket(user: SupportUser, ticketRef: string): Promise<UserTicketResult> {
  if (!userSide(user)) return TICKET_NOT_FOUND;
  const t = (
    await db().query(
      `SELECT t.id, t.ticket_ref, t.category, t.subject, t.status, b.booking_ref, t.created_at, t.updated_at
       FROM support_tickets t LEFT JOIN bookings b ON b.id = t.booking_id
       WHERE t.ticket_ref = $1 AND t.user_id::text = $2;`,
      [String(ticketRef || "").trim().toUpperCase().slice(0, 20), String(user.id)]
    )
  ).rows[0];
  if (!t) return TICKET_NOT_FOUND;

  const msgs = await db().query(
    `SELECT id, author_kind, body, created_at FROM support_ticket_messages
     WHERE ticket_id = $1 AND NOT internal_note ORDER BY created_at ASC, id ASC LIMIT 1000;`,
    [t.id]
  );
  await db().query(`UPDATE support_tickets SET user_last_read_at = now() WHERE id = $1;`, [t.id]);

  return {
    ok: true,
    ticket: {
      ticketRef: t.ticket_ref,
      category: t.category,
      subject: t.subject,
      status: t.status,
      bookingRef: t.booking_ref || null,
      createdAt: iso(t.created_at)!,
      updatedAt: iso(t.updated_at)!,
    },
    messages: msgs.rows.map((m: any) => ({
      id: String(m.id),
      from: m.author_kind,
      internal: false,
      body: m.body,
      sentAt: iso(m.created_at)!,
      authorName: m.author_kind === "staff" ? "Payana support" : undefined,
    })),
  };
}

export type ReplyResult = { ok: true; ticketRef: string } | SupportError;

/** User reply. Reopens a resolved ticket. */
export async function replyAsUser(user: SupportUser, ticketRef: string, raw: unknown): Promise<ReplyResult> {
  if (!userSide(user)) return TICKET_NOT_FOUND;
  const body = validBody(raw);
  if (!body.ok) return body;
  return withTransaction(async (client) => {
    const t = (
      await client.query(
        `SELECT id, ticket_ref FROM support_tickets WHERE ticket_ref = $1 AND user_id::text = $2 FOR UPDATE;`,
        [String(ticketRef || "").trim().toUpperCase().slice(0, 20), String(user.id)]
      )
    ).rows[0];
    if (!t) return TICKET_NOT_FOUND;
    await client.query(
      `INSERT INTO support_ticket_messages (ticket_id, author_id, author_kind, body) VALUES ($1, $2, 'user', $3);`,
      [t.id, String(user.id), body.body]
    );
    await client.query(
      `UPDATE support_tickets
       SET status = 'OPEN', resolved_at = NULL, updated_at = now(), last_user_message_at = now(), user_last_read_at = now()
       WHERE id = $1;`,
      [t.id]
    );
    return { ok: true, ticketRef: t.ticket_ref };
  });
}

// ---------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------

export type StaffTicketRow = {
  id: string;
  ticketRef: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  userRole: "guest" | "host";
  userName: string;
  bookingRef: string | null;
  assignedTo: string | null;
  assignedToName: string | null;
  createdAt: string;
  updatedAt: string;
  waitingSince: string | null;
};

export type StaffFilter = "open" | "waiting" | "resolved" | "mine" | "all";

export async function listTicketsForStaff(filter: StaffFilter, staffId: string): Promise<StaffTicketRow[]> {
  const where =
    filter === "open"
      ? `t.status = 'OPEN'`
      : filter === "waiting"
      ? `t.status = 'WAITING_ON_USER'`
      : filter === "resolved"
      ? `t.status = 'RESOLVED'`
      : filter === "mine"
      ? `t.assigned_to::text = $1 AND t.status <> 'RESOLVED'`
      : `TRUE`;
  const res = await db().query(
    `SELECT t.id, t.ticket_ref, t.category, t.subject, t.status, t.user_role, u.full_name AS user_name,
            b.booking_ref, t.assigned_to, a.full_name AS assigned_name, t.created_at, t.updated_at,
            CASE WHEN t.status = 'OPEN' THEN t.last_user_message_at END AS waiting_since
     FROM support_tickets t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN bookings b ON b.id = t.booking_id
     LEFT JOIN users a ON a.id = t.assigned_to
     WHERE ${where} AND ($1::text IS NOT NULL)
     ORDER BY CASE WHEN t.status = 'OPEN' THEN 0 ELSE 1 END, COALESCE(t.last_user_message_at, t.updated_at) ASC
     LIMIT 300;`,
    [staffId]
  );
  return res.rows.map((r: any) => ({
    id: String(r.id),
    ticketRef: r.ticket_ref,
    category: r.category,
    subject: r.subject,
    status: r.status,
    userRole: r.user_role,
    userName: r.user_name || "User",
    bookingRef: r.booking_ref || null,
    assignedTo: r.assigned_to ? String(r.assigned_to) : null,
    assignedToName: r.assigned_name || null,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    waitingSince: iso(r.waiting_since),
  }));
}

export type StaffTicketResult =
  | { ok: true; ticket: StaffTicketRow & { userEmail: string | null }; messages: TicketMessage[] }
  | SupportError;

export async function getTicketForStaff(id: string): Promise<StaffTicketResult> {
  const key = String(id || "").trim();
  const byUuid = /^[0-9a-f-]{36}$/i.test(key);
  const t = (
    await db().query(
      `SELECT t.id, t.ticket_ref, t.category, t.subject, t.status, t.user_role, u.full_name AS user_name, u.email AS user_email,
              b.booking_ref, t.assigned_to, a.full_name AS assigned_name, t.created_at, t.updated_at,
              CASE WHEN t.status = 'OPEN' THEN t.last_user_message_at END AS waiting_since
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN bookings b ON b.id = t.booking_id
       LEFT JOIN users a ON a.id = t.assigned_to
       WHERE ${byUuid ? "t.id = $1::uuid" : "t.ticket_ref = upper($1)"};`,
      [key.slice(0, 40)]
    )
  ).rows[0];
  if (!t) return TICKET_NOT_FOUND;

  const msgs = await db().query(
    `SELECT m.id, m.author_kind, m.internal_note, m.body, m.created_at, su.full_name AS staff_name
     FROM support_ticket_messages m
     LEFT JOIN users su ON su.id = m.author_id AND m.author_kind = 'staff'
     WHERE m.ticket_id = $1 ORDER BY m.created_at ASC, m.id ASC LIMIT 2000;`,
    [t.id]
  );
  return {
    ok: true,
    ticket: {
      id: String(t.id),
      ticketRef: t.ticket_ref,
      category: t.category,
      subject: t.subject,
      status: t.status,
      userRole: t.user_role,
      userName: t.user_name || "User",
      userEmail: t.user_email || null,
      bookingRef: t.booking_ref || null,
      assignedTo: t.assigned_to ? String(t.assigned_to) : null,
      assignedToName: t.assigned_name || null,
      createdAt: iso(t.created_at)!,
      updatedAt: iso(t.updated_at)!,
      waitingSince: iso(t.waiting_since),
    },
    messages: msgs.rows.map((m: any) => ({
      id: String(m.id),
      from: m.author_kind,
      internal: Boolean(m.internal_note),
      body: m.body,
      sentAt: iso(m.created_at)!,
      authorName: m.author_kind === "staff" ? m.staff_name || "Staff" : undefined,
    })),
  };
}

export type StaffActionResult =
  | { ok: true; ticketRef: string; userId: string; before: { status: string; assignedTo: string | null }; after: { status: string; assignedTo: string | null }; emailUser: boolean }
  | SupportError;

/**
 * One staff action on a ticket, under a row lock:
 *  - reply: public reply (status -> WAITING_ON_USER, or RESOLVED if resolve=true); emails the user.
 *  - note: internal note, never shown to the user; status unchanged.
 *  - status: set OPEN / WAITING_ON_USER / RESOLVED.
 *  - assign: take the ticket yourself (assigneeId = your id) or release it (null).
 */
export async function staffAction(
  staffId: string,
  ticketId: string,
  action: { type: "reply" | "note"; body: unknown; resolve?: boolean } | { type: "status"; status: unknown } | { type: "assign"; assigneeId: string | null }
): Promise<StaffActionResult> {
  if (!/^[0-9a-f-]{36}$/i.test(String(ticketId || ""))) return TICKET_NOT_FOUND;

  let body: string | null = null;
  if (action.type === "reply" || action.type === "note") {
    const v = validBody(action.body);
    if (!v.ok) return v;
    body = v.body;
  }
  if (action.type === "status" && !TICKET_STATUSES.includes(action.status as TicketStatus)) {
    return { ok: false, status: 400, error: "Unknown status." };
  }

  return withTransaction(async (client) => {
    const t = (
      await client.query(
        `SELECT id, ticket_ref, user_id, status, assigned_to FROM support_tickets WHERE id = $1 FOR UPDATE;`,
        [ticketId]
      )
    ).rows[0];
    if (!t) return TICKET_NOT_FOUND;
    const before = { status: t.status, assignedTo: t.assigned_to ? String(t.assigned_to) : null };
    let after = { ...before };
    let emailUser = false;

    if (action.type === "reply" || action.type === "note") {
      const internal = action.type === "note";
      await client.query(
        `INSERT INTO support_ticket_messages (ticket_id, author_id, author_kind, internal_note, body) VALUES ($1, $2, 'staff', $3, $4);`,
        [t.id, staffId, internal, body]
      );
      if (internal) {
        await client.query(`UPDATE support_tickets SET updated_at = now() WHERE id = $1;`, [t.id]);
      } else {
        const next = action.resolve ? "RESOLVED" : "WAITING_ON_USER";
        await client.query(
          `UPDATE support_tickets
           SET status = $2::text, updated_at = now(), last_staff_reply_at = now(),
               resolved_at = CASE WHEN $2::text = 'RESOLVED' THEN now() ELSE NULL END,
               assigned_to = COALESCE(assigned_to, $3::uuid)
           WHERE id = $1;`,
          [t.id, next, staffId]
        );
        after = { status: next, assignedTo: before.assignedTo ?? staffId };
        emailUser = true;
      }
    } else if (action.type === "status") {
      const next = action.status as TicketStatus;
      await client.query(
        `UPDATE support_tickets
         SET status = $2::text, updated_at = now(), resolved_at = CASE WHEN $2::text = 'RESOLVED' THEN now() ELSE NULL END
         WHERE id = $1;`,
        [t.id, next]
      );
      after = { ...before, status: next };
    } else if (action.type === "assign") {
      // Staff take a ticket themselves or release it; they cannot assign other people.
      const assignee = action.assigneeId ? String(action.assigneeId) : null;
      if (assignee && assignee !== String(staffId)) {
        return { ok: false, status: 400, error: "You can only assign a ticket to yourself." };
      }
      await client.query(`UPDATE support_tickets SET assigned_to = $2::uuid, updated_at = now() WHERE id = $1;`, [t.id, assignee]);
      after = { ...before, assignedTo: assignee };
    }

    return { ok: true, ticketRef: t.ticket_ref, userId: String(t.user_id), before, after, emailUser };
  });
}

/** Email of the ticket owner (for "support replied" notifications). */
export async function ticketUserEmail(ticketRef: string): Promise<string | null> {
  const res = await db().query(
    `SELECT u.email FROM support_tickets t JOIN users u ON u.id = t.user_id WHERE t.ticket_ref = $1;`,
    [ticketRef]
  );
  const email = String(res.rows[0]?.email || "").trim();
  return email.includes("@") ? email : null;
}
