import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { GET as getThreadRoute, POST as sendRoute } from "@/app/api/chat/[ref]/route";
import { POST as reportRoute } from "@/app/api/chat/[ref]/report/route";
import { GET as listMineRoute } from "@/app/api/chat/route";
import { GET as adminListRoute } from "@/app/api/admin/chats/route";
import { GET as adminViewRoute } from "@/app/api/admin/chats/[id]/route";
import { cleanMessageText, hideContacts, CONTACT_HIDDEN } from "@/lib/chat/service";

/** Pure helpers: no database needed. */
describe("Chat text helpers", () => {
  it("hides phone numbers, emails and links but keeps dates and prices", () => {
    const text = "Call +91 98765 43210 or 080-2345-6789, mail me at host.name@example.com, see www.mysite.in or wa.me/919876543210";
    const out = hideContacts(text);
    expect(out).not.toMatch(/98765|2345-6789|example\.com|mysite|wa\.me/);
    expect(out.split(CONTACT_HIDDEN).length - 1).toBeGreaterThanOrEqual(4);

    const safe = "Arriving 12-01-2027 around 3 pm, paid ₹12,000 for 2 nights, room 204.";
    expect(hideContacts(safe)).toBe(safe);
  });

  it("strips HTML and control characters and collapses blank lines", () => {
    expect(cleanMessageText("<b>Hello</b>\u0007 there\n\n\n\n<script>x</script>bye")).toBe("Hello there\n\nxbye");
    expect(cleanMessageText("   ")).toBe("");
  });
});

/**
 * Guest-host chat on real PostgreSQL: only the booking's guest and host, only after confirmation,
 * contacts hidden before check-in, closed 14 days after check-out, messages immutable, staff see
 * only reported/disputed conversations and every view is audited.
 */
const run = pool ? describe : describe.skip;

run("Guest-host chat (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids = {
    host: crypto.randomUUID(),
    otherHost: crypto.randomUUID(),
    guest: crypto.randomUUID(),
    otherGuest: crypto.randomUUID(),
    support: crypto.randomUUID(),
    finance: crypto.randomUUID(),
  };
  const guestEmail = `chat-guest-${tag}@example.com`;
  const tokens: Record<string, string> = {};
  let propertyId = "";
  let client: any;
  let ip = 0;
  const TODAY_IST = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

  async function booking(opts: { status?: string; startOffset?: number; nights?: number } = {}) {
    const ref = `PYN-CH-${tag}-${crypto.randomBytes(3).toString("hex")}`;
    const res = await client.query(
      `INSERT INTO bookings (booking_ref, guest_name, guest_id, guest_email, property_id, status,
                             check_in, check_out, total_amount, total_paid)
       VALUES ($1, 'Chat Guest', $2, $3, $4, $5, ${TODAY_IST} + $6::int, ${TODAY_IST} + $6::int + $7::int, 5000, 5000)
       RETURNING id, booking_ref;`,
      [ref, ids.guest, guestEmail, propertyId, opts.status ?? "Confirmed", opts.startOffset ?? 5, opts.nights ?? 2]
    );
    return res.rows[0] as { id: string; booking_ref: string };
  }

  function req(who: string, path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
    return new Request(`http://localhost:3000${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: `payana_session=${tokens[who]}`,
        "cf-connecting-ip": `10.77.0.${++ip % 250}`,
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const ctx = (ref: string) => ({ params: Promise.resolve({ ref }) });
  const read = (who: string, ref: string) => getThreadRoute(req(who, `/api/chat/${ref}`), ctx(ref));
  const send = (who: string, ref: string, body: unknown, headers?: Record<string, string>) =>
    sendRoute(req(who, `/api/chat/${ref}`, "POST", { body }, headers), ctx(ref));

  beforeAll(async () => {
    client = await pool.connect();
    const users: Array<[string, string, string, string]> = [
      [ids.host, "Chat Host", "host", `chat-host-${tag}@example.com`],
      [ids.otherHost, "Other Host", "host", `chat-ohost-${tag}@example.com`],
      [ids.guest, "Chat Guest", "guest", guestEmail],
      [ids.otherGuest, "Other Guest", "guest", `chat-oguest-${tag}@example.com`],
      [ids.support, "Support Agent", "support", `chat-support-${tag}@example.com`],
      [ids.finance, "Finance", "finance", `chat-finance-${tag}@example.com`],
    ];
    for (const [id, name, role, email] of users) {
      await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, $3, $4, true);`, [id, email, name, role]);
      tokens[Object.entries(ids).find(([, v]) => v === id)![0]] = await createPersistentSession({
        id,
        full_name: name,
        email,
        role,
        verified: true,
        mfa_enrolled: role === "support" || role === "finance",
      } as any);
    }
    propertyId = (
      await client.query(
        `INSERT INTO properties (owner_id, host_id, title, city, state) VALUES ($1, $1, 'Chat Villa', 'Hampi', 'Karnataka') RETURNING id;`,
        [ids.host]
      )
    ).rows[0].id;
  });

  afterAll(() => client?.release());

  it("guest and host of a confirmed booking can message each other", async () => {
    const b = await booking();
    const sent = await send("guest", b.booking_ref, "Hello! What time is check-in?");
    expect(sent.status).toBe(200);

    const hostView = await read("host", b.booking_ref);
    expect(hostView.status).toBe(200);
    const t = await hostView.json();
    expect(t.side).toBe("host");
    expect(t.canSend).toBe(true);
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0]).toMatchObject({ from: "guest", mine: false, body: "Hello! What time is check-in?" });

    expect((await send("host", b.booking_ref, "From 2 pm. Welcome!")).status).toBe(200);
    const guestView = await (await read("guest", b.booking_ref)).json();
    expect(guestView.messages.map((m: any) => m.mine)).toEqual([true, false]);
  });

  it("other hosts and guests get the same 404 as a missing booking", async () => {
    const b = await booking();
    await send("guest", b.booking_ref, "hi");
    expect((await read("otherHost", b.booking_ref)).status).toBe(404);
    expect((await read("otherGuest", b.booking_ref)).status).toBe(404);
    expect((await send("otherGuest", b.booking_ref, "let me in")).status).toBe(404);
    expect((await read("guest", "PYN-DOES-NOT-EXIST")).status).toBe(404);
    // Staff sessions never act as a chat party.
    expect((await read("support", b.booking_ref)).status).toBe(404);
  });

  it("chat is closed before payment is confirmed", async () => {
    const b = await booking({ status: "Pending Payment" });
    expect((await read("guest", b.booking_ref)).status).toBe(409);
    expect((await send("guest", b.booking_ref, "hi")).status).toBe(409);
  });

  it("hides contacts before the check-in date and shows them from check-in day", async () => {
    const before = await booking({ startOffset: 3 });
    await send("host", before.booking_ref, "Call me on 98765 43210 or host@example.com");
    const g1 = await (await read("guest", before.booking_ref)).json();
    expect(g1.contactsHidden).toBe(true);
    expect(g1.messages[0].body).not.toContain("98765");
    expect(g1.messages[0].body).toContain(CONTACT_HIDDEN);

    const during = await booking({ startOffset: 0 });
    await send("host", during.booking_ref, "Call me on 98765 43210");
    const g2 = await (await read("guest", during.booking_ref)).json();
    expect(g2.contactsHidden).toBe(false);
    expect(g2.messages[0].body).toContain("98765 43210");
  });

  it("becomes read-only 14 days after check-out and for cancelled bookings", async () => {
    const old = await booking({ status: "Completed", startOffset: -20, nights: 2 });
    expect((await send("guest", old.booking_ref, "late question")).status).toBe(409);
    const view = await read("guest", old.booking_ref);
    expect(view.status).toBe(200);
    expect((await view.json()).canSend).toBe(false);

    const c = await booking();
    expect((await send("guest", c.booking_ref, "before cancel")).status).toBe(200);
    await client.query(`UPDATE bookings SET status = 'Cancelled' WHERE id = $1;`, [c.id]);
    expect((await send("guest", c.booking_ref, "after cancel")).status).toBe(409);
    const cv = await (await read("guest", c.booking_ref)).json();
    expect(cv.canSend).toBe(false);
    expect(cv.messages).toHaveLength(1);
  });

  it("validates the message text and requires a same-origin request", async () => {
    const b = await booking();
    expect((await send("guest", b.booking_ref, "   ")).status).toBe(400);
    expect((await send("guest", b.booking_ref, "x".repeat(2001))).status).toBe(400);
    expect((await send("guest", b.booking_ref, "<img src=x onerror=alert(1)>Hi")).status).toBe(200);
    const t = await (await read("host", b.booking_ref)).json();
    expect(t.messages[0].body).toBe("Hi");

    const csrf = await send("guest", b.booking_ref, "hi", { Origin: "https://evil.example" });
    expect(csrf.status).toBe(403);
  });

  it("messages cannot be edited or deleted, even by the database owner", async () => {
    const b = await booking();
    await send("guest", b.booking_ref, "permanent");
    const msg = (
      await client.query(
        `SELECT m.id FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.booking_id = $1;`,
        [b.id]
      )
    ).rows[0];
    await expect(client.query(`UPDATE conversation_messages SET body = 'edited' WHERE id = $1;`, [msg.id])).rejects.toThrow(/permanent record/);
    await expect(client.query(`DELETE FROM conversation_messages WHERE id = $1;`, [msg.id])).rejects.toThrow(/permanent record/);
  });

  it("lists the user's conversations with unread counts that clear on reading", async () => {
    const b = await booking();
    await send("guest", b.booking_ref, "unread one");
    await send("guest", b.booking_ref, "unread two");

    const list1 = await (await listMineRoute(req("host", "/api/chat"))).json();
    const row1 = list1.conversations.find((c: any) => c.bookingRef === b.booking_ref);
    expect(row1).toMatchObject({ unread: 2, otherName: "Chat Guest", stayTitle: "Chat Villa" });

    await read("host", b.booking_ref);
    const list2 = await (await listMineRoute(req("host", "/api/chat"))).json();
    expect(list2.conversations.find((c: any) => c.bookingRef === b.booking_ref).unread).toBe(0);

    const guestList = await (await listMineRoute(req("guest", "/api/chat"))).json();
    expect(guestList.conversations.find((c: any) => c.bookingRef === b.booking_ref).unread).toBe(0);

    const strangers = await (await listMineRoute(req("otherHost", "/api/chat"))).json();
    expect(strangers.conversations.find((c: any) => c.bookingRef === b.booking_ref)).toBeUndefined();
  });

  it("staff see only reported or disputed conversations, and every view is audited", async () => {
    const quiet = await booking();
    await send("guest", quiet.booking_ref, "private chat");
    const reported = await booking();
    await send("host", reported.booking_ref, "pay me directly on UPI instead");
    const disputed = await booking();
    await send("guest", disputed.booking_ref, "the room is not as described");
    await client.query(`UPDATE bookings SET status = 'Escrow Frozen / Dispute Raised' WHERE id = $1;`, [disputed.id]);

    const rep = await reportRoute(
      req("guest", `/api/chat/${reported.booking_ref}/report`, "POST", { reason: "Host asked me to pay outside Payana" }),
      ctx(reported.booking_ref)
    );
    expect(rep.status).toBe(200);

    expect((await adminListRoute(req("finance", "/api/admin/chats"))).status).toBe(403);

    const list = await (await adminListRoute(req("support", "/api/admin/chats"))).json();
    const refs = list.chats.map((c: any) => c.bookingRef);
    expect(refs).toContain(reported.booking_ref);
    expect(refs).toContain(disputed.booking_ref);
    expect(refs).not.toContain(quiet.booking_ref);
    expect(JSON.stringify(list)).not.toContain("pay me directly");

    const convId = async (bookingId: string) =>
      (await client.query(`SELECT id FROM conversations WHERE booking_id = $1;`, [bookingId])).rows[0].id as string;
    const view = (id: string, who = "support") =>
      adminViewRoute(req(who, `/api/admin/chats/${id}`), { params: Promise.resolve({ id }) });

    expect((await view(await convId(quiet.id))).status).toBe(404);

    const reportedId = await convId(reported.id);
    const opened = await view(reportedId);
    expect(opened.status).toBe(200);
    const thread = await opened.json();
    expect(thread.messages[0].body).toBe("pay me directly on UPI instead");
    expect(thread.chat.reportedByRole).toBe("guest");

    const audit = await client.query(
      `SELECT count(*)::int AS n FROM audit_logs WHERE event_type = 'ADMIN_CHAT_VIEWED' AND reference_id = $1;`,
      [reported.booking_ref]
    );
    expect(audit.rows[0].n).toBe(1);

    expect((await view(await convId(disputed.id))).status).toBe(200);
  });
});
