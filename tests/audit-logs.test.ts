import { describe, it, expect, beforeEach } from "vitest";
import { sql } from "@/lib/db";
import { removeFixtureAdminRows } from "./helpers/fixtureAdmins";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import { POST as adminLoginPost, getMemoryAdminUserStore, getMemoryOtpStore } from "@/app/api/admin/auth/login/route";
import { POST as stepUpPost } from "@/app/api/admin/auth/step-up/route";
import { POST as mfaSetupPost } from "@/app/api/admin/auth/mfa/setup/route";
import { PATCH as propertyStatusPatch } from "@/app/api/admin/properties/[id]/status/route";
import { POST as webhookReplayPost } from "@/app/api/admin/finance/webhooks/route";
import { POST as couponsPost } from "@/app/api/coupons/route";
import { PATCH as couponPatch, DELETE as couponDelete } from "@/app/api/coupons/[id]/route";
import { POST as disputeActionPost } from "@/app/api/admin/disputes/action/route";
import { POST as pennyDropPost } from "@/app/api/admin/kyc/penny-drop/route";
import { GET as documentGet } from "@/app/api/admin/documents/[...key]/route";
import { POST as settingsPost } from "@/app/api/admin/settings/route";
import { POST as teamInvitePost } from "@/app/api/admin/team/route";
import { PATCH as reviewStatusPatch } from "@/app/api/admin/reviews/[id]/status/route";
import { POST as escrowActionPost } from "@/app/api/admin/escrow/action/route";
import { GET as usersGet } from "@/app/api/admin/users/route";
import { PATCH as teamPatch } from "@/app/api/admin/team/route";
import { PATCH as bookingPatch } from "@/app/api/bookings/[id]/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { encryptTotpSecret, generateTotpCode, getMemoryMfaStore } from "@/lib/totp";

describe("Immutable Audit Log Verification (Requirement 4)", () => {
  const superAdminUser = {
    id: "00000000-0000-0000-0000-000000000001",
    full_name: "Super Administrator",
    email: "superadmin@payana.in",
    role: "super_admin",
    verified: true,
    mfa_enrolled: true,
  };

  let validAdminCookie: string;

  beforeEach(async () => {
    await removeFixtureAdminRows();
    clearMemoryAuditLogs();
    getMemoryAdminUserStore().clear();
    getMemoryOtpStore().clear();
    getMemoryMfaStore().clear();
    getMemorySessionStore().clear();

    process.env.MFA_ENCRYPTION_KEY = Buffer.from("01234567890123456789012345678901").toString("base64");
    process.env.SESSION_SECRET = "super_secure_test_session_secret_32_characters_minimum";

    // Create session token with fresh step-up auth lease in session store
    const now = Date.now();
    const token = signSessionToken({
      ...superAdminUser,
      step_up_verified_at: now,
    });
    getMemorySessionStore().set(token, {
      token,
      user_id: superAdminUser.id,
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      step_up_verified_at: now,
      revoked: false,
      user: {
        ...superAdminUser,
        step_up_verified_at: now,
      },
    });
    validAdminCookie = `${SESSION_COOKIE_NAME}=${token}`;
  });

  it("1. Admin Login writes audit_logs entry on failure and success", async () => {
    // Failure attempt
    const reqFail = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: "nonexistent@payana.in",
        otp: "123456",
      }),
    });
    await adminLoginPost(reqFail);

    const failLog = getMemoryAuditLogs().find((l) => l.eventType === "ADMIN_LOGIN_FAILURE");
    expect(failLog).toBeDefined();
    expect(failLog?.category).toBe("security");

    // Success attempt
    getMemoryAdminUserStore().set(superAdminUser.email, superAdminUser);
    getMemoryOtpStore().set(superAdminUser.email, {
      id: "otp-audit-1",
      code: "123456",
      expires_at: new Date(Date.now() + 60000),
      verified: false,
      attempts: 0,
    });

    const reqSuccess = new Request("http://localhost:3000/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        email: superAdminUser.email,
        otp: "123456",
      }),
    });
    await adminLoginPost(reqSuccess);

    const successLog = getMemoryAuditLogs().find((l) => l.eventType === "ADMIN_LOGIN_SUCCESS");
    expect(successLog).toBeDefined();
    expect(successLog?.actor).toBe(superAdminUser.email);
  });

  it("2. Step-up auth writes ADMIN_STEP_UP_VERIFIED on success", async () => {
    const rawSecret = "JBSWY3DPEHPK3PXP";
    const encSecret = encryptTotpSecret(rawSecret);
    getMemoryMfaStore().set(superAdminUser.id, {
      userId: superAdminUser.id,
      totpSecretEncrypted: encSecret.cipherText,
      iv: encSecret.iv,
      authTag: encSecret.authTag,
      recoveryHashes: [],
      lastUsedStep: 0,
      verified: true,
    });

    const validCode = generateTotpCode(rawSecret);
    const req = new Request("http://localhost:3000/api/admin/auth/step-up", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({ code: validCode }),
    });

    await stepUpPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "ADMIN_STEP_UP_VERIFIED");
    expect(log).toBeDefined();
    expect(log?.actor).toBe(superAdminUser.email);
  });

  it("3. MFA activation writes ADMIN_MFA_ACTIVATED", async () => {
    const rawSecret = "JBSWY3DPEHPK3PXP";
    const enc = encryptTotpSecret(rawSecret);
    getMemoryMfaStore().set(superAdminUser.id, {
      userId: superAdminUser.id,
      totpSecretEncrypted: enc.cipherText,
      iv: enc.iv,
      authTag: enc.authTag,
      recoveryHashes: [],
      lastUsedStep: 0,
      verified: false,
    });

    const validCode = generateTotpCode(rawSecret);
    const req = new Request("http://localhost:3000/api/admin/auth/mfa/setup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({ code: validCode }),
    });

    await mfaSetupPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "ADMIN_MFA_ACTIVATED");
    expect(log).toBeDefined();
    expect(log?.category).toBe("security");
  });

  it("4. Property status change writes PROPERTY_STATUS_UPDATED", async () => {
    const [prop] = await sql`INSERT INTO properties (title, status) VALUES ('Audit log stay', 'PENDING_REVIEW') RETURNING id::text AS id`;
    const req = new Request(`http://localhost:3000/api/admin/properties/${prop.id}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({ status: "Active", adminNotes: "Audited & Approved", otherListingsChecked: true }),
    });

    await propertyStatusPatch(req, { params: Promise.resolve({ id: prop.id }) });

    const log = getMemoryAuditLogs().find((l) => l.eventType === "PROPERTY_STATUS_UPDATED");
    expect(log).toBeDefined();
    expect(log?.referenceId).toBe(prop.id);
  });

  it("5. Webhook replay writes WEBHOOK_REPLAYED", async () => {
    const req = new Request("http://localhost:3000/api/admin/finance/webhooks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({ event_id: "evt_replay_test_01" }),
    });

    await webhookReplayPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "WEBHOOK_REPLAYED");
    expect(log).toBeDefined();
    expect(log?.referenceId).toBe("evt_replay_test_01");
  });

  it("6. Coupon creation, toggle, and deletion write audit entries", async () => {
    // Create
    const createReq = new Request("http://localhost:3000/api/coupons", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        code: "PAYANA_AUDIT_20",
        discountType: "percentage",
        discountValue: 20,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      }),
    });
    const createRes = await couponsPost(createReq);
    const createData = await createRes.json();
    const couponId = createData.coupon?.id || "cpn-1";

    const createLog = getMemoryAuditLogs().find((l) => l.eventType === "COUPON_CREATED");
    expect(createLog).toBeDefined();
    expect(createLog?.referenceId).toBe("PAYANA_AUDIT_20");

    // Toggle
    const toggleReq = new Request(`http://localhost:3000/api/coupons/${couponId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
    });
    await couponPatch(toggleReq, { params: Promise.resolve({ id: couponId }) });

    const toggleLog = getMemoryAuditLogs().find((l) => l.eventType === "COUPON_TOGGLED");
    expect(toggleLog).toBeDefined();

    // Delete
    const deleteReq = new Request(`http://localhost:3000/api/coupons/${couponId}`, {
      method: "DELETE",
      headers: {
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
    });
    await couponDelete(deleteReq, { params: Promise.resolve({ id: couponId }) });

    const deleteLog = getMemoryAuditLogs().find((l) => l.eventType === "COUPON_DELETED");
    expect(deleteLog).toBeDefined();
  });

  it("7. Dispute resolution writes audit log entry", async () => {
    const req = new Request("http://localhost:3000/api/admin/disputes/action", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        bookingId: "PYN-DISPUTE-01",
        resolution: "dismiss",
      }),
    });

    await disputeActionPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "DISPUTE_DISMISSED");
    expect(log).toBeDefined();
    expect(log?.category).toBe("dispute");
  });

  it("8. Penny drop execution writes PENNY_DROP_VERIFIED audit entry", async () => {
    const req = new Request("http://localhost:3000/api/admin/kyc/penny-drop", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        hostId: "host-uuid-1",
        hostName: "Bopanna K.M.",
        bankAccount: "50100491823901",
        ifsc: "HDFC0001824",
      }),
    });

    await pennyDropPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "PENNY_DROP_VERIFIED");
    expect(log).toBeDefined();
    expect(log?.category).toBe("security");
  });

  it("9. Private document access writes PRIVATE_DOCUMENT_ACCESSED audit entry", async () => {
    const req = new Request("http://localhost:3000/api/admin/documents/kyc/pan_card.pdf", {
      method: "GET",
      headers: {
        Host: "localhost:3000",
        cookie: validAdminCookie,
      },
    });

    await documentGet(req, { params: Promise.resolve({ key: ["kyc", "pan_card.pdf"] }) });

    const log = getMemoryAuditLogs().find((l) => l.eventType === "PRIVATE_DOCUMENT_ACCESSED");
    expect(log).toBeDefined();
    expect(log?.referenceId).toBe("kyc/pan_card.pdf");
  });

  it("10. Platform commercial settings updates write PLATFORM_SETTINGS_UPDATED", async () => {
    const req = new Request("http://localhost:3000/api/admin/settings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        hostFeeRate: 3.5,
        guestFeeRate: 0,
      }),
    });

    await settingsPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "PLATFORM_SETTINGS_UPDATED");
    expect(log).toBeDefined();
    expect(log?.category).toBe("settings");
  });

  it("11. Admin team management writes ADMIN_TEAM_MEMBER_INVITED", async () => {
    const req = new Request("http://localhost:3000/api/admin/team", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        name: "Operations Agent",
        email: "agent@payana.in",
        admin_role: "OPS_INSPECTOR",
        department: "Field Audits",
      }),
    });

    await teamInvitePost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "ADMIN_TEAM_MEMBER_INVITED");
    expect(log).toBeDefined();
    expect(log?.referenceId).toBe("agent@payana.in");
  });

  it("12. Review moderation writes REVIEW_MODERATED", async () => {
    const req = new Request("http://localhost:3000/api/admin/reviews/rev-101/status", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        status: "published",
        moderatorNotes: "Verified clean guest review",
      }),
    });

    await reviewStatusPatch(req, { params: Promise.resolve({ id: "rev-101" }) });

    const log = getMemoryAuditLogs().find((l) => l.eventType === "REVIEW_MODERATED");
    expect(log).toBeDefined();
    expect(log?.referenceId).toBe("rev-101");
  });

  it("13. Staff cannot change booking status via PATCH /api/bookings/[id] (no status-change audit entry)", async () => {
    const req = new Request("http://localhost:3000/api/bookings/PYN-BOOK-101", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        status: "Cancelled",
        action: "cancel",
      }),
    });

    const res = await bookingPatch(req, { params: Promise.resolve({ id: "PYN-BOOK-101" }) });
    expect(res.status).toBe(403);
    // Guest-side unpaid cancellation is covered on real PostgreSQL in booking-status-patch.test.ts
    expect(getMemoryAuditLogs().some((l) => l.eventType === "BOOKING_STATUS_CHANGE")).toBe(false);
  });

  it("14. Partial compensation refunds write DISPUTE_PARTIAL_CREDIT", async () => {
    const req = new Request("http://localhost:3000/api/admin/disputes/action", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        bookingId: "PYN-PARTIAL-01",
        resolution: "partial_refund",
        refundAmount: 2500,
        reason: "Hot water disruption compensation",
      }),
    });

    await disputeActionPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "DISPUTE_PARTIAL_CREDIT");
    expect(log).toBeDefined();
    expect(log?.category).toBe("dispute");
  });

  // 15/15b: payout batch audit entries (PAYOUT_BATCH_CREATED / APPROVED / REFUSED / MARKED_PAID)
  // are asserted on real PostgreSQL in tests/payout-lifecycle.test.ts.

  it("16. Escrow release_payout is removed (410) and never writes a disbursement audit entry", async () => {
    const req = new Request("http://localhost:3000/api/admin/escrow/action", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        bookingId: "PYN-ESCROW-01",
        action: "release_payout",
        reason: "24h check-in window completed cleanly without incident",
      }),
    });

    const res = await escrowActionPost(req);
    expect(res.status).toBe(410);
    expect(getMemoryAuditLogs().some((l) => l.eventType === "ESCROW_PAYOUT_DISBURSED")).toBe(false);
  });

  it("17. User registry PII read writes USER_PII_READ", async () => {
    const req = new Request("http://localhost:3000/api/admin/users", {
      method: "GET",
      headers: {
        Host: "localhost:3000",
        cookie: validAdminCookie,
      },
    });

    await usersGet(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "USER_PII_READ");
    expect(log).toBeDefined();
    expect(log?.category).toBe("security");
  });

  it("18. Role deactivation writes ADMIN_ROLE_DEACTIVATED and ADMIN_SESSIONS_REVOKED", async () => {
    const req = new Request("http://localhost:3000/api/admin/team", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        id: "target-member-id",
        email: "deactivated@payana.in",
        status: "DEACTIVATED",
      }),
    });

    await sql`
      INSERT INTO admin_team_members (name, email, admin_role, status)
      VALUES ('Deactivated Member', 'deactivated@payana.in', 'support', 'ACTIVE')
      ON CONFLICT (email) DO UPDATE SET status = 'ACTIVE';
    `;
    await teamPatch(req);

    const deactLog = getMemoryAuditLogs().find((l) => l.eventType === "ADMIN_ROLE_DEACTIVATED");
    expect(deactLog).toBeDefined();

    const revokeLog = getMemoryAuditLogs().find((l) => l.eventType === "ADMIN_SESSIONS_REVOKED");
    expect(revokeLog).toBeDefined();
  });

  it("19. Session signout and revocation writes SESSION_REVOKED", async () => {
    const req = new Request("http://localhost:3000/api/auth/logout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: validAdminCookie,
      },
      body: JSON.stringify({
        everywhere: true,
      }),
    });

    await logoutPost(req);

    const log = getMemoryAuditLogs().find((l) => l.eventType === "SESSION_REVOKED");
    expect(log).toBeDefined();
    expect(log?.category).toBe("security");
  });
});
