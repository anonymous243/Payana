import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { GET } from "@/app/api/stays/[id]/calendar/route";
import { addDays, todayIso } from "@/lib/searchParams";

/** Guest calendar: booked/held/blocked nights only, dates only, same rules as checkout. */
const run = pool ? describe : describe.skip;

run("Stay calendar (real PostgreSQL)", () => {
  const host = crypto.randomUUID();
  const base = addDays(todayIso(), 20);
  let client: any;
  let entire = "";
  let rooms = "";
  let hidden = "";
  let ip = 0;

  const get = async (id: string, q = `from=${base}&days=10`) => {
    const res = await GET(new Request(`http://localhost:3000/api/stays/${id}/calendar?${q}`, { headers: { "cf-connecting-ip": `10.66.0.${++ip}` } }), {
      params: Promise.resolve({ id }),
    });
    return { status: res.status, data: await res.json() };
  };

  beforeAll(async () => {
    client = await pool.connect();
    await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, 'H', 'host', true);`, [host, `cal-${host.slice(0, 6)}@example.com`]);
    const mk = async (status: string, model: string) =>
      (
        await client.query(
          `INSERT INTO properties (owner_id, host_id, title, city, state, status, inventory_model, nightly_price) VALUES ($1, $1, 'Cal', 'Coorg', 'Karnataka', $2, $3, 3000) RETURNING id::text;`,
          [host, status, model]
        )
      ).rows[0].id;
    entire = await mk("Active", "ENTIRE_PROPERTY");
    rooms = await mk("Active", "ROOM_BASED");
    hidden = await mk("PENDING_REVIEW", "ENTIRE_PROPERTY");

    const alloc = (prop: string, day: string, status: string, extra = "") =>
      client.query(`INSERT INTO inventory_allocations (property_id, allocation_date, status, hold_expires_at) VALUES ($1, $2, $3, ${extra || "NULL"});`, [prop, day, status]);
    await alloc(entire, base, "CONFIRMED");
    await alloc(entire, addDays(base, 1), "HELD", "now() + interval '10 minutes'");
    await alloc(entire, addDays(base, 2), "HELD", "now() - interval '1 minute'"); // expired: free
    await alloc(entire, addDays(base, 3), "RELEASED"); // released: free
    await client.query(`INSERT INTO property_calendar_overrides (property_id, date, is_blocked) VALUES ($1, $2, true);`, [entire, addDays(base, 4)]);

    const rt = async () => (await client.query(`INSERT INTO room_types (property_id, name, total_inventory, base_price) VALUES ($1, 'R', 1, 2000) RETURNING id;`, [rooms])).rows[0].id;
    const r1 = await rt();
    const r2 = await rt();
    // Night base: only r1 full => still available. Night base+1: both full => unavailable.
    for (const [r, d] of [[r1, base], [r1, addDays(base, 1)], [r2, addDays(base, 1)]]) {
      await client.query(`INSERT INTO inventory_allocations (property_id, room_type_id, allocation_date, status) VALUES ($1, $2, $3, 'CONFIRMED');`, [rooms, r, d]);
    }
    // A whole-property block (no room type) closes every room.
    await client.query(`INSERT INTO property_calendar_overrides (property_id, date, is_blocked) VALUES ($1, $2, true);`, [rooms, addDays(base, 5)]);
  });

  afterAll(async () => {
    client.release();
  });

  it("entire stay: booked, live hold and host block; not expired holds or released nights", async () => {
    const { status, data } = await get(entire);
    expect(status).toBe(200);
    expect(data.unavailable).toEqual([base, addDays(base, 1), addDays(base, 4)]);
    expect(JSON.stringify(data)).not.toMatch(/guest|email|booking/i);
  });

  it("room-based stay: a night is closed only when every room is full or blocked", async () => {
    const { data } = await get(rooms);
    expect(data.unavailable).toEqual([addDays(base, 1), addDays(base, 5)]);
  });

  it("hidden or unknown stays are 404; past start dates are moved to today; range is capped", async () => {
    expect((await get(hidden)).status).toBe(404);
    expect((await get(crypto.randomUUID())).status).toBe(404);
    expect((await get("not-a-uuid")).status).toBe(404);
    const past = await get(entire, "from=2020-01-01&days=5000");
    expect(past.status).toBe(200);
    expect(past.data.from).toBe(todayIso());
    expect(past.data.to).toBe(addDays(todayIso(), 120));
  });
});
