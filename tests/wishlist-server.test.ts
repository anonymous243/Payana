import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { GET, POST } from "@/app/api/wishlist/route";

/** Saved stays on the server: own list only, only public listings, merge after sign-in. */
const run = pool ? describe : describe.skip;

run("Wishlist on the server (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids = { a: crypto.randomUUID(), b: crypto.randomUUID(), host: crypto.randomUUID() };
  const tokens: Record<string, string> = {};
  let client: any;
  let active = "";
  let active2 = "";
  let pending = "";

  const req = (who: string | null, method = "GET", body?: unknown) =>
    new Request("http://localhost:3000/api/wishlist", {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        ...(who ? { Cookie: `payana_session=${tokens[who]}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    client = await pool.connect();
    for (const [k, id] of Object.entries(ids)) {
      const role = k === "host" ? "host" : "guest";
      const email = `wl-${k}-${tag}@example.com`;
      await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, $3, $4, true);`, [id, email, `U ${k}`, role]);
      tokens[k] = await createPersistentSession({ id, full_name: `U ${k}`, email, role, verified: true } as any);
    }
    const mk = async (status: string) =>
      (
        await client.query(
          `INSERT INTO properties (owner_id, host_id, title, city, state, status) VALUES ($1, $1, 'WL Villa', 'Coorg', 'Karnataka', $2) RETURNING id;`,
          [ids.host, status]
        )
      ).rows[0].id as string;
    active = await mk("Active");
    active2 = await mk("Active");
    pending = await mk("PENDING_REVIEW");
  });

  afterAll(async () => {
    await client.query(`DELETE FROM wishlist_items WHERE user_id = ANY($1::uuid[]);`, [[ids.a, ids.b]]);
    client.release();
  });

  it("needs a session", async () => {
    expect((await GET(req(null))).status).toBe(401);
  });

  it("refuses a request from another site", async () => {
    const r = new Request("http://localhost:3000/api/wishlist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example", Cookie: `payana_session=${tokens.a}` },
      body: JSON.stringify({ propertyId: active, saved: true }),
    });
    expect((await POST(r)).status).toBe(403);
  });

  it("save, list, unsave; each guest sees only their own", async () => {
    expect((await POST(req("a", "POST", { propertyId: active, saved: true }))).status).toBe(200);
    expect((await POST(req("a", "POST", { propertyId: active, saved: true }))).status).toBe(200); // twice is fine
    expect((await (await GET(req("a"))).json()).ids).toEqual([active]);
    expect((await (await GET(req("b"))).json()).ids).toEqual([]);
    expect((await POST(req("a", "POST", { propertyId: active, saved: false }))).status).toBe(200);
    expect((await (await GET(req("a"))).json()).ids).toEqual([]);
  });

  it("listings not public yet, unknown ids and bad input are refused", async () => {
    expect((await POST(req("a", "POST", { propertyId: pending, saved: true }))).status).toBe(404);
    expect((await POST(req("a", "POST", { propertyId: crypto.randomUUID(), saved: true }))).status).toBe(404);
    expect((await POST(req("a", "POST", { propertyId: "not-a-uuid", saved: true }))).status).toBe(400);
    expect((await POST(req("a", "POST", { propertyId: active }))).status).toBe(400);
  });

  it("merge keeps browser saves after sign-in, skipping junk and hidden listings", async () => {
    const res = await POST(req("b", "POST", { merge: [active, active2, pending, "junk", active] }));
    expect(res.status).toBe(200);
    expect(new Set((await res.json()).ids)).toEqual(new Set([active, active2]));
  });

  it("the browser client clears its copy after moving it to the account", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/lib/wishlist.ts"), "utf8");
    expect(src).toContain("merge: local");
    expect(src).toContain("writeLocal([])");
  });
});

describe("site polish", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

  it("host sign-in decides dashboard vs onboarding from the server, not browser storage", () => {
    const login = read("src/app/host/login/page.tsx");
    expect(login).not.toContain("payana_host_properties");
    expect(login).toContain("hostHomePath");
    const onboard = read("src/app/host/onboard/page.tsx");
    expect(onboard).not.toContain("payana_host_properties");
    expect(onboard).toContain('fetch("/api/auth/me"');
  });

  it("no Superhost / Fast Wi-Fi filters (no data behind them)", () => {
    const stays = read("src/app/stays/page.tsx");
    expect(stays).not.toMatch(/superhostOnly|fastWifiOnly/);
  });

  it("company name, error page and branded link preview", () => {
    expect(read("src/app/host/login/page.tsx")).not.toContain("Payana Inc");
    expect(fs.existsSync(path.join(process.cwd(), "src/app/error.tsx"))).toBe(true);
    expect(read("src/app/opengraph-image.tsx")).toContain("PAYANA");
    expect(read("src/app/layout.tsx")).not.toContain("/ui.jpeg");
  });
});
