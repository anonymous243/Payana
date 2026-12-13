import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { GET as listMine, POST as createRoute } from "@/app/api/support/tickets/route";
import { GET as getMine, POST as replyRoute } from "@/app/api/support/tickets/[ref]/route";
import { GET as staffList } from "@/app/api/admin/support/route";
import { GET as staffGet, POST as staffPost } from "@/app/api/admin/support/[id]/route";

/**
 * Support inbox on real PostgreSQL: users see only their own tickets and never internal notes;
 * messages:read views, messages:write acts; statuses move OPEN -> WAITING_ON_USER -> RESOLVED and
 * a user reply reopens; staff actions are audited; messages are immutable.
 */
const run = pool ? describe : describe.skip;

run("Support inbox (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids: Record<string, string> = {
    guest: crypto.randomUUID(),
    otherGuest: crypto.randomUUID(),
    host: crypto.randomUUID(),
    support: crypto.randomUUID(),
    readOnly: crypto.randomUUID(),
    finance: crypto.randomUUID(),
  };
  const roles: Record<string, string> = {
    guest: "guest",
    otherGuest: "guest",
    host: "host",
    support: "support",
    readOnly: "read_only",
    finance: "finance",
  };
  const tokens: Record<string, string> = {};
  let client: any;
  let ip = 0;
  let guestBookingRef = "";
  let otherBookingRef = "";

  function req(who: string, path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
    return new Request(`http://localhost:3000${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: `payana_session=${tokens[who]}`,
        "cf-connecting-ip": `10.88.0.${++ip % 250}`,
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const refCtx = (ref: string) => ({ params: Promise.resolve({ ref }) });
  const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

  async function open(who = "guest", extra: Record<string, unknown> = {}) {
    const res = await createRoute(
      req(who, "/api/support/tickets", "POST", { category: "BOOKING", subject: "Late check-in", body: "Can I arrive at 11 pm?", ...extra })
    );
    return { res, data: await res.json() };
  }
  async function ticketId(ref: string) {
    return (await client.query(`SELECT id FROM support_tickets WHERE ticket_ref = $1;`, [ref])).rows[0].id as string;
  }
  const act = (who: string, id: string, payload: unknown) => staffPost(req(who, `/api/admin/support/${id}`, "POST", payload), idCtx(id));

  beforeAll(async () => {
    client = await pool.connect();
    for (const [k, id] of Object.entries(ids)) {
      const email = `sup-${k}-${tag}@example.com`;
      await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, $3, $4, true);`, [id, email, `User ${k}`, roles[k]]);
      tokens[k] = await createPersistentSession({
        id,
        full_name: `User ${k}`,
        email,
        role: roles[k],
        verified: true,
        mfa_enrolled: !["guest", "host"].includes(roles[k]),
      } as any);
    }
    const prop = (
      await client.query(`INSERT INTO properties (owner_id, host_id, title, city, state) VALUES ($1, $1, 'Support Villa', 'Coorg', 'Karnataka') RETURNING id;`, [ids.host])
    ).rows[0].id;
    for (const [who, assign] of [["guest", (r: string) => (guestBookingRef = r)], ["otherGuest", (r: string) => (otherBookingRef = r)]] as const) {
      const ref = `PYN-SUP-${tag}-${who}`;
      await client.query(
        `INSERT INTO bookings (booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out, total_amount, total_paid)
         VALUES ($1, 'G', $2, $3, $4, 'Confirmed', CURRENT_DATE + 5, CURRENT_DATE + 7, 4000, 4000);`,
        [ref, ids[who], `sup-${who}-${tag}@example.com`, prop]
      );
      assign(ref);
    }
  });

  afterAll(() => client?.release());

  it("a guest opens a ticket about their own booking, but not someone else's", async () => {
    const ok = await open("guest", { bookingRef: guestBookingRef });
    expect(ok.res.status).toBe(200);
    expect(ok.data.ticketRef).toMatch(/^SUP-[A-Z2-9]{8}$/);

    const notMine = await open("guest", { bookingRef: otherBookingRef });
    expect(notMine.res.status).toBe(404);

    // The host of the property may also reference it.
    expect((await open("host", { bookingRef: guestBookingRef, category: "HOST_LISTING" })).res.status).toBe(200);
  });

  it("validates input, requires same-origin, and refuses staff accounts", async () => {
    expect((await open("guest", { category: "NOPE" })).res.status).toBe(400);
    expect((await open("guest", { subject: "   " })).res.status).toBe(400);
    expect((await open("guest", { body: "x".repeat(5001) })).res.status).toBe(400);
    const csrf = await createRoute(
      req("guest", "/api/support/tickets", "POST", { category: "OTHER", subject: "s", body: "b" }, { Origin: "https://evil.example" })
    );
    expect(csrf.status).toBe(403);
    expect((await open("support")).res.status).toBe(403);
  });

  it("users only see their own tickets", async () => {
    const { data } = await open("guest");
    expect((await getMine(req("otherGuest", `/api/support/tickets/${data.ticketRef}`), refCtx(data.ticketRef))).status).toBe(404);
    expect((await replyRoute(req("otherGuest", `/api/support/tickets/${data.ticketRef}`, "POST", { body: "hi" }), refCtx(data.ticketRef))).status).toBe(404);
    const others = await (await listMine(req("otherGuest", "/api/support/tickets"))).json();
    expect(others.tickets.find((t: any) => t.ticketRef === data.ticketRef)).toBeUndefined();
  });

  it("staff permissions: read_only can view but not act; finance cannot view", async () => {
    const { data } = await open("guest");
    const id = await ticketId(data.ticketRef);
    expect((await staffList(req("finance", "/api/admin/support?filter=open"))).status).toBe(403);
    expect((await staffGet(req("readOnly", `/api/admin/support/${id}`), idCtx(id))).status).toBe(200);
    expect((await act("readOnly", id, { action: "reply", body: "hello" })).status).toBe(403);

    const list = await (await staffList(req("support", "/api/admin/support?filter=open"))).json();
    expect(list.tickets.map((t: any) => t.ticketRef)).toContain(data.ticketRef);
  });

  it("notes stay internal; replies change status, notify, and are audited", async () => {
    const { data } = await open("guest");
    const ref = data.ticketRef;
    const id = await ticketId(ref);

    expect((await act("support", id, { action: "note", body: "Checked the booking, host says 11 pm is fine." })).status).toBe(200);
    const reply = await act("support", id, { action: "reply", body: "Yes, the host can meet you at 11 pm." });
    expect(reply.status).toBe(200);
    expect((await reply.json()).status).toBe("WAITING_ON_USER");

    const mine = await (await listMine(req("guest", "/api/support/tickets"))).json();
    expect(mine.tickets.find((t: any) => t.ticketRef === ref)).toMatchObject({ status: "WAITING_ON_USER", unreadReplies: 1 });

    const view = await (await getMine(req("guest", `/api/support/tickets/${ref}`), refCtx(ref))).json();
    expect(view.messages.map((m: any) => m.from)).toEqual(["user", "staff"]);
    expect(JSON.stringify(view)).not.toContain("Checked the booking");
    expect(view.messages[1].authorName).toBe("Payana support");

    const after = await (await listMine(req("guest", "/api/support/tickets"))).json();
    expect(after.tickets.find((t: any) => t.ticketRef === ref).unreadReplies).toBe(0);

    const staffView = await (await staffGet(req("support", `/api/admin/support/${id}`), idCtx(id))).json();
    expect(staffView.messages.filter((m: any) => m.internal)).toHaveLength(1);
    expect(staffView.ticket.assignedTo).toBe(ids.support);

    const audit = await client.query(
      `SELECT event_type FROM audit_logs WHERE reference_id = $1 ORDER BY created_at;`,
      [ref]
    );
    expect(audit.rows.map((r: any) => r.event_type)).toEqual(["SUPPORT_TICKET_NOTE", "SUPPORT_TICKET_REPLY"]);
  });

  it("reply & resolve closes it; a user reply reopens it; assignment is self-only", async () => {
    const { data } = await open("guest");
    const ref = data.ticketRef;
    const id = await ticketId(ref);

    const resolved = await act("support", id, { action: "reply", body: "Done.", resolve: true });
    expect((await resolved.json()).status).toBe("RESOLVED");

    expect((await replyRoute(req("guest", `/api/support/tickets/${ref}`, "POST", { body: "One more thing" }), refCtx(ref))).status).toBe(200);
    const row = (await client.query(`SELECT status, resolved_at FROM support_tickets WHERE id = $1;`, [id])).rows[0];
    expect(row.status).toBe("OPEN");
    expect(row.resolved_at).toBeNull();

    expect((await (await act("support", id, { action: "assign", toMe: false })).json()).assignedTo).toBeNull();
    expect((await (await act("support", id, { action: "assign", toMe: true })).json()).assignedTo).toBe(ids.support);
    const mineList = await (await staffList(req("support", "/api/admin/support?filter=mine"))).json();
    expect(mineList.tickets.map((t: any) => t.ticketRef)).toContain(ref);

    expect((await act("support", id, { action: "status", status: "BOGUS" })).status).toBe(400);
    expect((await act("support", id, { action: "delete" })).status).toBe(400);
  });

  it("ticket messages cannot be edited or deleted, even by the database owner", async () => {
    const { data } = await open("guest");
    const id = await ticketId(data.ticketRef);
    const msg = (await client.query(`SELECT id FROM support_ticket_messages WHERE ticket_id = $1;`, [id])).rows[0];
    await expect(client.query(`UPDATE support_ticket_messages SET body = 'x' WHERE id = $1;`, [msg.id])).rejects.toThrow(/permanent record/);
    await expect(client.query(`DELETE FROM support_ticket_messages WHERE id = $1;`, [msg.id])).rejects.toThrow(/permanent record/);
  });
});
