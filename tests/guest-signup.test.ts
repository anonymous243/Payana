import { describe, it, expect, beforeEach } from "vitest";
import { sql } from "@/lib/db";
import { createAuthOtp, resetMemoryAuthOtpStore } from "@/lib/otp";
import { POST as verifyOtp } from "@/app/api/auth/verify-otp/route";
import { POST as completeSignup } from "@/app/api/auth/complete-signup/route";
import { resetRateLimits } from "@/lib/rateLimit";
import { resetInMemorySettings, setInMemorySettings } from "@/lib/settings/store";
import { createSignupToken, readSignupToken, cleanSignupName, SIGNUP_TOKEN_TTL_MS } from "@/lib/signupToken";

/**
 * Guest sign-up: a new email is never signed up silently. After the code is verified the guest
 * gets a short-lived signup token and adds their name; "no account" is only revealed to someone
 * who has just proved they own the email.
 */
function post(path: string, body: Record<string, unknown>, origin = "http://localhost:3000") {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Host: "localhost:3000", Origin: origin },
    body: JSON.stringify(body),
  });
}
const uniq = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;

describe("signup token", () => {
  it("round-trips, expires, and cannot be forged", () => {
    const t = createSignupToken("New@Example.com");
    expect(readSignupToken(t)).toBe("new@example.com");
    expect(readSignupToken(t, Date.now() + SIGNUP_TOKEN_TTL_MS + 1)).toBeNull();
    const [payload, mac] = t.split(".");
    const other = Buffer.from(JSON.stringify({ p: "guest_signup_v1", e: "victim@example.com", x: Date.now() + 60000 })).toString(
      "base64url"
    );
    expect(readSignupToken(`${other}.${mac}`)).toBeNull();
    expect(readSignupToken(`${payload}.${mac.slice(0, -2)}xx`)).toBeNull();
    for (const bad of [undefined, null, 42, "", "abc", "a.b.c"]) expect(readSignupToken(bad)).toBeNull();
  });

  it("names: 2-80 visible characters, no markup", () => {
    expect(cleanSignupName("  Priya   Sharma ")).toBe("Priya Sharma");
    expect(cleanSignupName("<b>Priya</b>")).toBe("bPriya/b");
    for (const bad of ["", " ", "a", "x".repeat(81), null, 5]) expect(cleanSignupName(bad)).toBeNull();
  });
});

describe.skipIf(!sql)("Guest sign-up (real PostgreSQL)", () => {
  beforeEach(() => {
    resetRateLimits();
    resetMemoryAuthOtpStore();
    resetInMemorySettings();
    setInMemorySettings({ phone_login_enabled: false });
  });

  async function verifiedSignIn(email: string, name?: string) {
    const { code } = await createAuthOtp({ identifier: email, purpose: "guest_auth", expiryMinutes: 10 });
    return verifyOtp(post("/api/auth/verify-otp", { identifier: email, code, role: "guest", name }));
  }
  const userCount = async (email: string) => (await sql`SELECT count(*)::int AS n FROM users WHERE email = ${email}`)[0].n;

  it("sign in with a new email: no account and no session until the name is given", async () => {
    const email = uniq("new-guest");
    const res = await verifiedSignIn(email);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.needsSignup).toBe(true);
    expect(data.message).toMatch(/couldn't find an account/i);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await userCount(email)).toBe(0);

    const done = await completeSignup(post("/api/auth/complete-signup", { signupToken: data.signupToken, name: "Priya Sharma" }));
    expect(done.status).toBe(200);
    expect((await done.json()).user).toMatchObject({ role: "guest", email, full_name: "Priya Sharma" });
    expect(done.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(await userCount(email)).toBe(1);

    // The token cannot be used again: the account exists now.
    const again = await completeSignup(post("/api/auth/complete-signup", { signupToken: data.signupToken, name: "Someone Else" }));
    expect(again.status).toBe(409);
    expect((await sql`SELECT full_name FROM users WHERE email = ${email}`)[0].full_name).toBe("Priya Sharma");
  });

  it("sign up tab (name sent with the code) creates the account directly", async () => {
    const email = uniq("signup-tab");
    const res = await verifiedSignIn(email, "Arjun Rao");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.needsSignup).toBeUndefined();
    expect(data.user).toMatchObject({ role: "guest", full_name: "Arjun Rao" });
  });

  it("an existing guest just signs in, with or without a name; the name is not overwritten", async () => {
    const email = uniq("existing");
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Old Name', ${email}, 'guest', true)`;
    expect((await (await verifiedSignIn(email)).json()).user.full_name).toBe("Old Name");
    expect((await (await verifiedSignIn(email, "New Name")).json()).user.full_name).toBe("Old Name");
  });

  it("a wrong code never reveals whether the email has an account", async () => {
    const known = uniq("known");
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Known', ${known}, 'guest', true)`;
    const unknown = uniq("unknown");
    const bodies: string[] = [];
    for (const email of [known, unknown]) {
      await createAuthOtp({ identifier: email, purpose: "guest_auth", expiryMinutes: 10 });
      const res = await verifyOtp(post("/api/auth/verify-otp", { identifier: email, code: "000000", role: "guest" }));
      expect(res.status).toBe(400);
      bodies.push(JSON.stringify(await res.json()));
    }
    expect(bodies[0]).toBe(bodies[1]);
  });

  it("complete-signup refuses bad tokens, bad names, staff emails and other origins", async () => {
    const email = uniq("cs");
    const token = createSignupToken(email);
    expect((await completeSignup(post("/api/auth/complete-signup", { signupToken: "forged.token", name: "Ab Cd" }))).status).toBe(400);
    expect((await completeSignup(post("/api/auth/complete-signup", { signupToken: token, name: "x" }))).status).toBe(400);
    expect(
      (await completeSignup(post("/api/auth/complete-signup", { signupToken: token, name: "Ab Cd" }, "https://evil.example"))).status
    ).toBe(403);
    expect(await userCount(email)).toBe(0);

    const staffEmail = uniq("staff");
    await sql`INSERT INTO admin_team_members (name, email, admin_role, status) VALUES ('Staff', ${staffEmail}, 'SUPPORT_AGENT', 'ACTIVE')`;
    const staff = await completeSignup(
      post("/api/auth/complete-signup", { signupToken: createSignupToken(staffEmail), name: "Staff Person" })
    );
    expect(staff.status).toBe(403);
    expect(await userCount(staffEmail)).toBe(0);
  });

  it("hosts are unchanged: host sign-in still creates the host account", async () => {
    const email = uniq("new-host");
    const { code } = await createAuthOtp({ identifier: email, purpose: "host_auth", expiryMinutes: 10 });
    const res = await verifyOtp(post("/api/auth/verify-otp", { identifier: email, code, role: "host", name: "Host Person" }));
    expect(res.status).toBe(200);
    expect((await res.json()).user.role).toBe("host");
  });
});
