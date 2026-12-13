import { describe, it, expect, beforeEach } from "vitest";
import { sql } from "@/lib/db";
import { createAuthOtp, resetMemoryAuthOtpStore } from "@/lib/otp";
import { POST as verifyOtp } from "@/app/api/auth/verify-otp/route";
import { POST as upload } from "@/app/api/upload/route";
import { resetRateLimits } from "@/lib/rateLimit";
import { resetInMemorySettings, setInMemorySettings } from "@/lib/settings/store";

/**
 * Someone who first used Payana as a guest and then signs in at /host/login must get a
 * host session; otherwise every host API (KYC upload, PAN, profile, listings) refuses them.
 */
function verifyRequest(body: Record<string, unknown>) {
  return new Request("http://localhost:3000/api/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Host: "localhost:3000", Origin: "http://localhost:3000" },
    body: JSON.stringify(body),
  });
}

function sessionCookie(res: Response): string {
  const raw = res.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

describe.skipIf(!sql)("Host login upgrades an existing guest account (real PostgreSQL)", () => {
  beforeEach(() => {
    resetRateLimits();
    resetMemoryAuthOtpStore();
    resetInMemorySettings();
    setInMemorySettings({ phone_login_enabled: false });
  });

  it("guest -> host via a verified host_auth code, and host APIs then accept the session", async () => {
    const email = `guest-then-host-${Date.now()}@example.com`;
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Guest Then Host', ${email}, 'guest', true)`;

    const { code } = await createAuthOtp({ identifier: email, purpose: "host_auth", expiryMinutes: 10 });
    const res = await verifyOtp(verifyRequest({ identifier: email, code, role: "host" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.user.role).toBe("host");

    const rows = await sql`SELECT role FROM users WHERE email = ${email}`;
    expect(rows[0].role).toBe("host");

    // The host session is accepted by the upload route (past the permission check).
    const uploadRes = await upload(
      new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          cookie: sessionCookie(res),
        },
        body: JSON.stringify({ filename: "pan.pdf", mimeType: "application/pdf", folder: "kyc" }),
      })
    );
    expect(uploadRes.status).not.toBe(401);
    expect(uploadRes.status).not.toBe(403);
  });

  it("guest login never upgrades, and a host stays a host on guest login", async () => {
    const guestEmail = `stays-guest-${Date.now()}@example.com`;
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Stays Guest', ${guestEmail}, 'guest', true)`;
    let { code } = await createAuthOtp({ identifier: guestEmail, purpose: "guest_auth", expiryMinutes: 10 });
    let res = await verifyOtp(verifyRequest({ identifier: guestEmail, code, role: "guest" }));
    expect(res.status).toBe(200);
    expect((await sql`SELECT role FROM users WHERE email = ${guestEmail}`)[0].role).toBe("guest");

    const hostEmail = `stays-host-${Date.now()}@example.com`;
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('Stays Host', ${hostEmail}, 'host', true)`;
    ({ code } = await createAuthOtp({ identifier: hostEmail, purpose: "guest_auth", expiryMinutes: 10 }));
    res = await verifyOtp(verifyRequest({ identifier: hostEmail, code, role: "guest" }));
    expect(res.status).toBe(200);
    expect((await sql`SELECT role FROM users WHERE email = ${hostEmail}`)[0].role).toBe("host");
  });

  it("a guest_auth code cannot be used to become a host", async () => {
    const email = `no-cross-${Date.now()}@example.com`;
    await sql`INSERT INTO users (full_name, email, role, verified) VALUES ('No Cross', ${email}, 'guest', true)`;
    const { code } = await createAuthOtp({ identifier: email, purpose: "guest_auth", expiryMinutes: 10 });
    const res = await verifyOtp(verifyRequest({ identifier: email, code, role: "host" }));
    expect(res.status).not.toBe(200);
    expect((await sql`SELECT role FROM users WHERE email = ${email}`)[0].role).toBe("guest");
  });
});
