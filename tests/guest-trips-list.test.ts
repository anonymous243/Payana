import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { GET as getBookings } from "@/app/api/bookings/route";

/** My Trips reads only the guest's own bookings, with public stay details and no host contact data. Real PostgreSQL. */
const run = pool ? describe : describe.skip;

run("Guest trips list (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const guest = crypto.randomUUID();
  const other = crypto.randomUUID();
  const host = crypto.randomUUID();
  let client: any;
  let token = "";
  let ref = "";
  let otherRef = "";

  beforeAll(async () => {
    client = await pool.connect();
    await client.query(
      `INSERT INTO users (id, email, full_name, role, verified, phone) VALUES
         ($1, $2, 'Trip Guest', 'guest', true, NULL),
         ($3, $4, 'Other Guest', 'guest', true, NULL),
         ($5, $6, 'Host Lakshmi', 'host', true, '9000000001');`,
      [guest, `tg-${tag}@example.com`, other, `og-${tag}@example.com`, host, `th-${tag}@example.com`]
    );
    const prop = await client.query(
      `INSERT INTO properties (owner_id, host_id, title, city, state, photos) VALUES ($1, $1, 'Pepper Estate', 'Madikeri', 'Karnataka', ARRAY['https://media.payana.in/p.jpg']) RETURNING id;`,
      [host]
    );
    ref = `PYN-TL-${tag}`;
    otherRef = `PYN-TLO-${tag}`;
    await client.query(
      `INSERT INTO bookings (booking_ref, guest_name, guest_id, guest_email, property_id, status, check_in, check_out, total_amount, total_paid)
       VALUES ($1, 'Trip Guest', $2, $3, $4, 'Confirmed', CURRENT_DATE + 3, CURRENT_DATE + 5, 9000, 9000),
              ($5, 'Other Guest', $6, $7, $4, 'Confirmed', CURRENT_DATE + 3, CURRENT_DATE + 5, 9000, 9000);`,
      [ref, guest, `tg-${tag}@example.com`, prop.rows[0].id, otherRef, other, `og-${tag}@example.com`]
    );
    token = await createPersistentSession({ id: guest, full_name: "Trip Guest", email: `tg-${tag}@example.com`, role: "guest", verified: true } as any);
  });

  afterAll(() => client?.release());

  it("returns the guest's own booking with stay details and no host contact", async () => {
    const res = await getBookings(
      new Request("http://localhost:3000/api/bookings", { headers: { Cookie: `payana_session=${token}` } })
    );
    expect(res.status).toBe(200);
    const { bookings } = await res.json();
    const refs = bookings.map((b: any) => b.booking_ref);
    expect(refs).toContain(ref);
    expect(refs).not.toContain(otherRef);
    const mine = bookings.find((b: any) => b.booking_ref === ref);
    expect(mine.property_title).toBe("Pepper Estate");
    expect(mine.property_city).toBe("Madikeri");
    expect(mine.property_cover_image).toBe("https://media.payana.in/p.jpg");
    expect(mine.host_name).toBe("Host Lakshmi");
    const json = JSON.stringify(mine);
    expect(json).not.toContain("9000000001");
    expect(json).not.toContain(`th-${tag}@example.com`);
  });

  it("requires a session", async () => {
    const res = await getBookings(new Request("http://localhost:3000/api/bookings"));
    expect(res.status).toBe(401);
  });
});
