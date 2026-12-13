import { describe, it, expect, beforeEach } from "vitest";
import {
  signSessionToken,
  createPersistentSession,
  verifySessionToken,
  destroySession,
  destroyAllUserSessions,
  getMemorySessionStore,
  ADMIN_HOST_ABSOLUTE_DURATION_MS,
  GUEST_ABSOLUTE_DURATION_MS,
  ADMIN_HOST_IDLE_TIMEOUT_MS,
} from "@/lib/auth";

describe("Payana Session Architecture & Security Lockdown", () => {
  beforeEach(() => {
    // Clear in-memory store before each test
    getMemorySessionStore().clear();
  });

  it("assigns strict 8h absolute lifetime for admin and 30d for guest", () => {
    const adminToken = signSessionToken({
      id: "admin-uuid-1",
      full_name: "Admin User",
      role: "super_admin",
      verified: true,
    });
    const guestToken = signSessionToken({
      id: "guest-uuid-1",
      full_name: "Guest User",
      role: "guest",
      verified: true,
    });

    const [adminPayloadEncoded] = adminToken.split(".");
    const [guestPayloadEncoded] = guestToken.split(".");

    const adminPayload = JSON.parse(Buffer.from(adminPayloadEncoded, "base64url").toString());
    const guestPayload = JSON.parse(Buffer.from(guestPayloadEncoded, "base64url").toString());

    const adminDuration = adminPayload.exp - adminPayload.iat;
    const guestDuration = guestPayload.exp - guestPayload.iat;

    expect(adminDuration).toBe(ADMIN_HOST_ABSOLUTE_DURATION_MS);
    expect(guestDuration).toBe(GUEST_ABSOLUTE_DURATION_MS);
  });

  it("verifies an active persistent session", async () => {
    const token = await createPersistentSession({
      id: "00000000-0000-0000-0000-000000000001",
      full_name: "Test Admin",
      email: "admin@payana.in",
      role: "super_admin",
      verified: true,
    });

    const verified = await verifySessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.role).toBe("super_admin");
    expect(verified?.full_name).toBe("Test Admin");
  });

  it("rejects a session token immediately after logout (row destruction)", async () => {
    const token = await createPersistentSession({
      id: "00000000-0000-0000-0000-000000000002",
      full_name: "Logout User",
      email: "logout@payana.in",
      role: "super_admin",
      verified: true,
    });

    // Valid before logout
    const beforeLogout = await verifySessionToken(token);
    expect(beforeLogout).not.toBeNull();

    // Invalidate session
    await destroySession(token);

    // Must be rejected after logout
    const afterLogout = await verifySessionToken(token);
    expect(afterLogout).toBeNull();
  });

  it("supports 'logout everywhere' invalidating all sessions for a user ID", async () => {
    const userId = "00000000-0000-0000-0000-000000000003";

    // Simulate user logged in on 3 devices (laptop, mobile, tablet)
    const token1 = await createPersistentSession({
      id: userId,
      full_name: "Multi Device User",
      role: "host",
      verified: true,
    });
    const token2 = await createPersistentSession({
      id: userId,
      full_name: "Multi Device User",
      role: "host",
      verified: true,
    });
    const token3 = await createPersistentSession({
      id: userId,
      full_name: "Multi Device User",
      role: "host",
      verified: true,
    });

    // Unrelated user
    const otherToken = await createPersistentSession({
      id: "00000000-0000-0000-0000-000000000004",
      full_name: "Other User",
      role: "guest",
      verified: true,
    });

    expect(await verifySessionToken(token1)).not.toBeNull();
    expect(await verifySessionToken(token2)).not.toBeNull();
    expect(await verifySessionToken(token3)).not.toBeNull();
    expect(await verifySessionToken(otherToken)).not.toBeNull();

    // Trigger logout everywhere for userId
    const revokedCount = await destroyAllUserSessions(userId);
    expect(revokedCount).toBe(3);

    // All 3 sessions for this user must now be rejected
    expect(await verifySessionToken(token1)).toBeNull();
    expect(await verifySessionToken(token2)).toBeNull();
    expect(await verifySessionToken(token3)).toBeNull();

    // Other user remains valid
    expect(await verifySessionToken(otherToken)).not.toBeNull();
  });

  it("enforces 30 minute idle timeout for admin sessions", async () => {
    const token = await createPersistentSession({
      id: "00000000-0000-0000-0000-000000000005",
      full_name: "Idle Admin",
      role: "super_admin",
      verified: true,
    });

    // Artificially simulate 31 minutes of inactivity
    const memStore = getMemorySessionStore();
    const session = memStore.get(token);
    if (session) {
      session.last_active_at = Date.now() - (ADMIN_HOST_IDLE_TIMEOUT_MS + 60 * 1000);
    }

    // Must be rejected due to idle timeout
    const verified = await verifySessionToken(token);
    expect(verified).toBeNull();
  });

  it("admin login route persists session so /api/auth/me does not reject it", async () => {
    const { POST: adminLogin, getMemoryAdminUserStore, getMemoryOtpStore } = await import(
      "@/app/api/admin/auth/login/route"
    );
    const { GET: authMe } = await import("@/app/api/auth/me/route");

    // Seed mock admin and OTP for test
    const adminUser = {
      id: "00000000-0000-0000-0000-000000000001",
      full_name: "Super Admin",
      email: "admin@payana.in",
      role: "super_admin",
      verified: true,
    };
    getMemoryAdminUserStore().set("admin@payana.in", adminUser);
    getMemoryOtpStore().set("admin@payana.in", {
      id: "otp-1",
      code: "123456",
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
      verified: false,
      attempts: 0,
    });

    const req = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: "admin@payana.in",
        otp: "123456",
      }),
    });

    const loginRes = await adminLogin(req);
    expect(loginRes.status).toBe(200);

    const setCookie = loginRes.headers.get("set-cookie");
    expect(setCookie).toContain("payana_session=");

    // Extract token from cookie
    const token = setCookie?.split(";")[0]?.replace("payana_session=", "");
    expect(token).toBeDefined();

    // Verify session token is valid and in registry
    const session = await verifySessionToken(token!);
    expect(session).not.toBeNull();
    expect(session?.email).toBe("admin@payana.in");

    // Verify /api/auth/me recognizes the cookie and does NOT delete it
    const meReq = new Request("http://localhost:3000/api/auth/me", {
      headers: {
        cookie: `payana_session=${token}`,
      },
    });

    const meRes = await authMe(meReq);
    expect(meRes.status).toBe(200);
    const meData = await meRes.json();
    expect(meData.authenticated).toBe(true);
    expect(meData.user.email).toBe("admin@payana.in");
    expect(["super_admin", "finance", "ops_inspector", "support", "read_only"]).toContain(meData.user.role);
  });
});

