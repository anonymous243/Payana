import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { pool } from "@/lib/db";
import { GET } from "@/app/api/stays/available/route";
import { addDays, todayIso } from "@/lib/searchParams";

/** Date search hides stays that are booked, held or blocked for those dates (same rules as checkout). */
const run = pool ? describe : describe.skip;

run("Search by dates (real PostgreSQL)", () => {
  const host = crypto.randomUUID();
  const ci = addDays(todayIso(), 60);
  const co = addDays(ci, 2);
  let client: any;
  const p: Record<string, string> = {};
  let ip = 0;

  const get = (q: string) =>
    GET(new Request(`http://localhost:3000/api/stays/available?${q}`, { headers: { "cf-connecting-ip": `10.77.0.${++ip}` } }));

  beforeAll(async () => {
    client = await pool.connect();
    await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, 'H', 'host', true);`, [
      host,
      `avail-${host.slice(0, 6)}@example.com`,
    ]);
    const mk = async (key: string, status = "Active", model = "ENTIRE_PROPERTY") => {
      p[key] = (
        await client.query(
          `INSERT INTO properties (owner_id, host_id, title, city, state, status, inventory_model, nightly_price)
           VALUES ($1, $1, $2, 'Coorg', 'Karnataka', $3, $4, 3000) RETURNING id::text;`,
          [host, `Avail ${key}`, status, model]
        )
      ).rows[0].id;
    };
    await mk("free");
    await mk("booked");
    await mk("held");
    await mk("expiredHold");
    await mk("blocked");
    await mk("pending", "PENDING_REVIEW");
    await mk("rooms", "Active", "ROOM_BASED");
    await mk("roomsFull", "Active", "ROOM_BASED");

    await client.query(`INSERT INTO inventory_allocations (property_id, allocation_date, status) VALUES ($1, $2::date + 1, 'CONFIRMED');`, [p.booked, ci]);
    await client.query(
      `INSERT INTO inventory_allocations (property_id, allocation_date, status, hold_expires_at) VALUES ($1, $2, 'HELD', now() + interval '10 minutes');`,
      [p.held, ci]
    );
    await client.query(
      `INSERT INTO inventory_allocations (property_id, allocation_date, status, hold_expires_at) VALUES ($1, $2, 'HELD', now() - interval '1 minute');`,
      [p.expiredHold, ci]
    );
    await client.query(`INSERT INTO property_calendar_overrides (property_id, date, is_blocked) VALUES ($1, $2, true);`, [p.blocked, ci]);

    // Room-based: one full room type and one free one => available. Only a full one => not.
    const room = async (prop: string) =>
      (await client.query(`INSERT INTO room_types (property_id, name, total_inventory, base_price) VALUES ($1, 'Room', 1, 2000) RETURNING id;`, [prop])).rows[0].id;
    const fullA = await room(p.rooms);
    await room(p.rooms);
    const fullB = await room(p.roomsFull);
    for (const [prop, rt] of [[p.rooms, fullA], [p.roomsFull, fullB]]) {
      await client.query(`INSERT INTO inventory_allocations (property_id, room_type_id, allocation_date, status) VALUES ($1, $2, $3, 'CONFIRMED');`, [prop, rt, ci]);
    }
  });

  afterAll(async () => {
    client.release();
  });

  it("returns only stays that can be booked for the dates", async () => {
    const res = await get(`checkIn=${ci}&checkOut=${co}`);
    expect(res.status).toBe(200);
    const ids = new Set((await res.json()).ids);
    expect(ids.has(p.free)).toBe(true);
    expect(ids.has(p.expiredHold)).toBe(true);
    expect(ids.has(p.rooms)).toBe(true);
    for (const k of ["booked", "held", "blocked", "pending", "roomsFull"]) expect(ids.has(p[k]), k).toBe(false);
  });

  it("check-out day is not a night: a stay booked only from the check-out date is free", async () => {
    const ids = new Set((await (await get(`checkIn=${addDays(ci, -1)}&checkOut=${addDays(ci, 1)}`)).json()).ids);
    expect(ids.has(p.booked)).toBe(true); // booked night is ci+1, outside [ci-1, ci+1)
  });

  it("refuses bad or past dates and over-long stays", async () => {
    expect((await get(`checkIn=${co}&checkOut=${ci}`)).status).toBe(400);
    expect((await get(`checkIn=2020-01-01&checkOut=2020-01-03`)).status).toBe(400);
    expect((await get(`checkIn=${ci}&checkOut=${addDays(ci, 45)}`)).status).toBe(400);
    expect((await get(`checkIn=x&checkOut=y`)).status).toBe(400);
  });

  it("the stays page uses it and does not hide anything when the check fails", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/stays/page.tsx"), "utf8");
    expect(src).toContain("/api/stays/available");
    expect(src).toContain("setAvailableIds(null)");
  });
});
