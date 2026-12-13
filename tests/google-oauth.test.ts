import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { sql } from "@/lib/db";
import { GET as start } from "@/app/api/auth/google/route";
import { GET as callback } from "@/app/api/auth/google/callback/route";
import { GET as providers } from "@/app/api/auth/providers/route";
import { resetRateLimits } from "@/lib/rateLimit";
import { GOOGLE_STATE_COOKIE } from "@/lib/googleOAuth";

/**
 * "Continue with Google": off until both env vars exist; state + PKCE; only Google-verified
 * emails; existing account by email or a new guest; staff and suspended accounts refused.
 * Google's two endpoints are faked; the database is real.
 */
const uniq = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;

function startReq(next = "/trips") {
  return new Request(`http://localhost:3000/api/auth/google?next=${encodeURIComponent(next)}`);
}

async function begin(next = "/trips") {
  const res = await start(startReq(next));
  const location = new URL(res.headers.get("location")!);
  const raw = (res.headers.get("set-cookie") || "").split(";")[0]; // name=value
  return { state: location.searchParams.get("state")!, cookie: raw, location };
}

function fakeGoogle(profile: Record<string, unknown>, tokenOk = true) {
  const calls: { url: string; body?: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? String(init.body) : undefined });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify(tokenOk ? { access_token: "tok" } : { error: "invalid_grant" }), {
        status: tokenOk ? 200 : 400,
      });
    }
    if (url.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) {
      return new Response(JSON.stringify(profile), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  return calls;
}

function back(state: string, cookie: string, extra = "") {
  return callback(
    new Request(`http://localhost:3000/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}${extra}`, {
      headers: { cookie },
    })
  );
}

describe("Google sign-in switch", () => {
  afterEach(() => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  it("is off (button hidden, routes refuse) unless both id and secret are set", async () => {
    process.env.GOOGLE_CLIENT_ID = "id-only";
    expect((await (await providers()).json()).google).toBe(false);
    const res = await start(startReq());
    expect(res.headers.get("location")).toContain("/login?error=google_unavailable");
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    expect((await (await providers()).json()).google).toBe(true);
  });
});

describe.skipIf(!sql)("Google sign-in (real PostgreSQL)", () => {
  beforeEach(() => {
    resetRateLimits();
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  it("start: sends state + PKCE (S256) and keeps the verifier in an httpOnly cookie", async () => {
    const res = await start(startReq("/trips"));
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    expect(loc.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(loc.searchParams.get("scope")).toBe("openid email profile");
    const cookie = res.headers.get("set-cookie") || "";
    expect(cookie).toContain(`${GOOGLE_STATE_COOKIE}=`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).not.toContain("test-client-secret");
  });

  it("new email: creates a guest with the Google name, sends the PKCE verifier, returns to next", async () => {
    const email = uniq("g-new");
    const calls = fakeGoogle({ email, email_verified: true, name: "Ananya Rao" });
    const { state, cookie } = await begin("/trips");
    const res = await back(state, cookie);
    expect(res.headers.get("location")).toBe("http://localhost:3000/trips");
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(calls[0].body).toContain("code_verifier=");
    const rows = await sql`SELECT full_name, role FROM users WHERE email = ${email}`;
    expect(rows[0]).toMatchObject({ full_name: "Ananya Rao", role: "guest" });
  });

  it("existing account with that email is the same account (no duplicate, name kept)", async () => {
    const email = uniq("g-existing");
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Kept Name', ${email}, 'guest', true)`;
    fakeGoogle({ email: email.toUpperCase(), email_verified: true, name: "Other" });
    const { state, cookie } = await begin();
    const res = await back(state, cookie);
    expect(res.headers.get("location")).toBe("http://localhost:3000/trips");
    const rows = await sql`SELECT full_name FROM users WHERE lower(email) = ${email}`;
    expect(rows).toHaveLength(1);
    expect(rows[0].full_name).toBe("Kept Name");
  });

  it("an existing host lands on the host dashboard, unless they were heading to a specific page", async () => {
    const email = uniq("g-host");
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Host Person', ${email}, 'host', true)`;
    fakeGoogle({ email, email_verified: true, name: "Host Person" });
    let s = await begin("/");
    expect((await back(s.state, s.cookie)).headers.get("location")).toBe("http://localhost:3000/host/dashboard");
    vi.restoreAllMocks();
    fakeGoogle({ email, email_verified: true, name: "Host Person" });
    s = await begin("/messages/PYN-1");
    expect((await back(s.state, s.cookie)).headers.get("location")).toBe("http://localhost:3000/messages/PYN-1");
    expect((await sql`SELECT role FROM users WHERE email = ${email}`)[0].role).toBe("host");
  });

  it("refuses: wrong state, missing cookie, cancelled, unverified email, failed exchange", async () => {
    fakeGoogle({ email: uniq("g-x"), email_verified: true });
    const { state, cookie } = await begin();
    expect((await back("not-the-state", cookie)).headers.get("location")).toContain("error=google_expired");
    expect((await back(state, "")).headers.get("location")).toContain("error=google_expired");
    expect((await back(state, cookie, "&error=access_denied")).headers.get("location")).toContain("error=google_cancelled");
    vi.restoreAllMocks();

    const unverified = uniq("g-unverified");
    fakeGoogle({ email: unverified, email_verified: false });
    const a = await begin();
    const res = await back(a.state, a.cookie);
    expect(res.headers.get("location")).toContain("error=google_unverified");
    expect((await sql`SELECT count(*)::int AS n FROM users WHERE email = ${unverified}`)[0].n).toBe(0);
    vi.restoreAllMocks();

    fakeGoogle({ email: uniq("g-y"), email_verified: true }, false);
    const b = await begin();
    expect((await back(b.state, b.cookie)).headers.get("location")).toContain("error=google_failed");
  });

  it("staff and suspended accounts never get a session", async () => {
    const staff = uniq("g-staff");
    await sql`INSERT INTO admin_team_members (name, email, admin_role, status) VALUES ('Staff', ${staff}, 'SUPPORT_AGENT', 'ACTIVE')`;
    fakeGoogle({ email: staff, email_verified: true });
    let s = await begin();
    let res = await back(s.state, s.cookie);
    expect(res.headers.get("location")).toContain("error=google_staff");
    expect(res.headers.get("set-cookie") || "").not.toMatch(/payana_session=[^;]/);
    vi.restoreAllMocks();

    const suspended = uniq("g-suspended");
    await sql`INSERT INTO users (full_name, email, role, verified, account_status) VALUES ('S', ${suspended}, 'guest', true, 'SUSPENDED')`;
    fakeGoogle({ email: suspended, email_verified: true });
    s = await begin();
    res = await back(s.state, s.cookie);
    expect(res.headers.get("location")).toContain("error=google_suspended");
  });

  it("never returns to another site or the admin area", async () => {
    const email = uniq("g-next");
    fakeGoogle({ email, email_verified: true, name: "Next Test" });
    const { state, cookie } = await begin("https://evil.example/");
    expect((await back(state, cookie)).headers.get("location")).toBe("http://localhost:3000/");
    vi.restoreAllMocks();
    fakeGoogle({ email, email_verified: true });
    const b = await begin("/admin/team");
    expect((await back(b.state, b.cookie)).headers.get("location")).toBe("http://localhost:3000/");
  });
});
