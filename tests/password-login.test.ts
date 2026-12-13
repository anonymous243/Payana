import { describe, it, expect, beforeEach } from "vitest";
import { sql } from "@/lib/db";
import {
  hashPassword,
  verifyPassword,
  checkNewPassword,
  createPasswordSetupToken,
  readPasswordSetupToken,
  PASSWORD_SETUP_TOKEN_TTL_MS,
} from "@/lib/password";
import { createAuthOtp, resetMemoryAuthOtpStore } from "@/lib/otp";
import { resetRateLimits } from "@/lib/rateLimit";
import { resetInMemorySettings, setInMemorySettings } from "@/lib/settings/store";
import { POST as loginPassword } from "@/app/api/auth/login-password/route";
import { POST as setPassword } from "@/app/api/auth/password/route";
import { POST as verifyOtp } from "@/app/api/auth/verify-otp/route";
import { POST as adminLogin } from "@/app/api/admin/auth/login/route";

function req(path: string, body: Record<string, unknown>, cookie?: string) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "localhost:3000",
      Origin: "http://localhost:3000",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}
const cookieOf = (res: Response) => (res.headers.get("set-cookie") || "").split(";")[0];

describe("password hashing", () => {
  it("stores one salted scrypt hash and verifies only the right password", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("scrypt$v1$32768$8$1$")).toBe(true);
    expect(hash).not.toContain("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("correct horse batterY", hash)).toBe(false);
    // Same password, different salt -> different hash.
    expect(await hashPassword("correct horse battery")).not.toBe(hash);
  });

  it("rejects missing, malformed or tampered hashes", async () => {
    expect(await verifyPassword("anything long", null)).toBe(false);
    expect(await verifyPassword("anything long", "plain-text")).toBe(false);
    expect(await verifyPassword("anything long", "scrypt$v1$2$1$1$c2FsdA$aGFzaA")).toBe(false);
    expect(await verifyPassword("", await hashPassword("abcdefghijk"))).toBe(false);
  });

  it("explains weak passwords in plain words", () => {
    expect(checkNewPassword("short")).toMatch(/at least 10/);
    expect(checkNewPassword("aaaaaaaaaaaa")).toMatch(/same character/);
    expect(checkNewPassword("priya.sharma2026", "priya.sharma@example.com")).toMatch(/email/);
    expect(checkNewPassword("password123")).toMatch(/too common/);
    expect(checkNewPassword("monsoon-coorg-trip")).toBeNull();
  });

  it("setup tokens are bound to one user and expire", () => {
    const now = Date.now();
    const token = createPasswordSetupToken("user-1", now);
    expect(readPasswordSetupToken(token, now)).toBe("user-1");
    expect(readPasswordSetupToken(token, now + PASSWORD_SETUP_TOKEN_TTL_MS + 1)).toBeNull();
    const [payload] = token.split(".");
    expect(readPasswordSetupToken(`${payload}.forged`, now)).toBeNull();
    expect(readPasswordSetupToken("garbage", now)).toBeNull();
  });
});

describe.skipIf(!sql)("password sign-in routes (real PostgreSQL)", () => {
  beforeEach(() => {
    resetRateLimits();
    resetMemoryAuthOtpStore();
    resetInMemorySettings();
    setInMemorySettings({ phone_login_enabled: false });
  });

  it("email code -> set password with the setup token -> sign in with password", async () => {
    const email = `pw-guest-${Date.now()}@example.com`;
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Pw Guest', ${email}, 'guest', true)`;

    // No password yet: password sign-in fails with the generic message.
    let res = await loginPassword(req("/api/auth/login-password", { email, password: "monsoon-coorg-trip" }));
    expect(res.status).toBe(401);

    const { code } = await createAuthOtp({ identifier: email, purpose: "guest_auth", expiryMinutes: 10 });
    res = await verifyOtp(req("/api/auth/verify-otp", { identifier: email, code, role: "guest" }));
    expect(res.status).toBe(200);
    const verified = await res.json();
    expect(verified.hasPassword).toBe(false);
    expect(typeof verified.passwordSetupToken).toBe("string");
    const cookie = cookieOf(res);

    // Without proof (no token, no current password) it is refused.
    res = await setPassword(req("/api/auth/password", { newPassword: "monsoon-coorg-trip" }, cookie));
    expect(res.status).toBe(403);

    res = await setPassword(
      req("/api/auth/password", { newPassword: "monsoon-coorg-trip", setupToken: verified.passwordSetupToken }, cookie)
    );
    expect(res.status).toBe(200);

    const stored = await sql`SELECT password_hash FROM users WHERE email = ${email}`;
    expect(String(stored[0].password_hash)).toMatch(/^scrypt\$v1\$/);

    res = await loginPassword(req("/api/auth/login-password", { email, password: "wrong-password-here" }));
    expect(res.status).toBe(401);
    res = await loginPassword(req("/api/auth/login-password", { email: email.toUpperCase(), password: "monsoon-coorg-trip" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user.role).toBe("guest");
    expect(JSON.stringify(body)).not.toContain("scrypt");
  });

  it("a setup token for another user does not work", async () => {
    const email = `pw-other-${Date.now()}@example.com`;
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Pw Other', ${email}, 'guest', true)`;
    const { code } = await createAuthOtp({ identifier: email, purpose: "guest_auth", expiryMinutes: 10 });
    const res = await verifyOtp(req("/api/auth/verify-otp", { identifier: email, code, role: "guest" }));
    const cookie = cookieOf(res);
    const foreign = createPasswordSetupToken("00000000-0000-4000-8000-000000000000");
    const set = await setPassword(req("/api/auth/password", { newPassword: "monsoon-coorg-trip", setupToken: foreign }, cookie));
    expect(set.status).toBe(403);
  });

  it("staff accounts can never use the guest/host password sign-in", async () => {
    const email = `pw-staff-${Date.now()}@example.com`;
    const hash = await hashPassword("monsoon-coorg-trip");
    await sql`INSERT INTO users (full_name, email, role, verified, password_hash) VALUES ('Staff', ${email}, 'support', true, ${hash})`;
    const res = await loginPassword(req("/api/auth/login-password", { email, password: "monsoon-coorg-trip" }));
    expect(res.status).toBe(401);
  });

  it("admin password sign-in is refused without an enrolled authenticator", async () => {
    const email = `pw-admin-${Date.now()}@example.com`;
    await sql`
      INSERT INTO admin_team_members (name, email, admin_role, status)
      VALUES ('Pw Admin', ${email}, 'SUPPORT_AGENT', 'ACTIVE')
    `.catch(() => null);
    const hash = await hashPassword("monsoon-coorg-trip-2026");
    await sql`INSERT INTO users (full_name, email, role, verified, password_hash) VALUES ('Pw Admin', ${email}, 'support', true, ${hash})
              ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`;
    const res = await adminLogin(req("/api/admin/auth/login", { email, password: "monsoon-coorg-trip-2026" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie") || "").not.toContain("payana_session=");
  });
});
