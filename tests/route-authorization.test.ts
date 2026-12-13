import { describe, it, expect, beforeEach } from "vitest";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

// Import all Admin & Protected Route Handlers
import { GET as getHealth } from "@/app/api/admin/health/route";
import { GET as getLogs } from "@/app/api/admin/logs/route";
import { POST as postDisputes } from "@/app/api/admin/disputes/action/route";
import { GET as getTestBooking } from "@/app/api/admin/emails/test-booking/route";
import { POST as postEscrow } from "@/app/api/admin/escrow/action/route";
import { POST as postPayoutBatch } from "@/app/api/admin/finance/payouts/batches/route";
import { GET as getWebhooks, POST as postWebhooks } from "@/app/api/admin/finance/webhooks/route";
import { POST as postPennyDrop } from "@/app/api/admin/kyc/penny-drop/route";
import { PATCH as patchPropertyStatus } from "@/app/api/admin/properties/[id]/status/route";
import { GET as getReviews } from "@/app/api/admin/reviews/route";
import { PATCH as patchReviewStatus } from "@/app/api/admin/reviews/[id]/status/route";
import { GET as getSettings, POST as postSettings } from "@/app/api/admin/settings/route";
import { GET as getTeam, POST as postTeam, PATCH as patchTeam } from "@/app/api/admin/team/route";
import { GET as getUsers } from "@/app/api/admin/users/route";
import { GET as getPrivateDocument } from "@/app/api/admin/documents/[...key]/route";
import {
  GET as getBlocks,
  POST as postBlocks,
  DELETE as deleteBlocks,
} from "@/app/api/properties/[id]/blocks/route";

describe("Security Lockdown Sprint: Strict Route Authorization & RBAC Matrix", () => {
  let guestToken: string;
  let adminToken: string;

  beforeEach(() => {
    getMemorySessionStore().clear();

    guestToken = signSessionToken({
      id: "guest-user-uuid",
      full_name: "Test Traveler",
      role: "guest",
      verified: true,
    });

    adminToken = signSessionToken({
      id: "admin-user-uuid",
      full_name: "Test Commander",
      role: "super_admin",
      verified: true,
    });

    // Populate active memory sessions so verifySessionToken recognizes them
    const now = Date.now();
    getMemorySessionStore().set(guestToken, {
      token: guestToken,
      user_id: "guest-user-uuid",
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      revoked: false,
      user: { id: "guest-user-uuid", full_name: "Test Traveler", role: "guest", verified: true },
    });

    getMemorySessionStore().set(adminToken, {
      token: adminToken,
      user_id: "admin-user-uuid",
      expires_at: now + 3600000,
      created_at: now,
      last_active_at: now,
      revoked: false,
      user: { id: "admin-user-uuid", full_name: "Test Commander", role: "super_admin", verified: true },
    });
  });

  function createMockRequest(url: string, method: string = "GET", token?: string, body?: any) {
    const headers = new Headers();
    try {
      const urlObj = new URL(url);
      headers.set("host", urlObj.host);
      headers.set("origin", urlObj.origin);
    } catch {}

    if (token) {
      headers.set("cookie", `${SESSION_COOKIE_NAME}=${token}`);
    }
    if (body) {
      headers.set("content-type", "application/json");
    }

    return new Request(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  const ADMIN_ROUTES = [
    { name: "GET /api/admin/health", handler: (req: Request) => getHealth(req) },
    { name: "GET /api/admin/logs", handler: (req: Request) => getLogs(req) },
    {
      name: "POST /api/admin/disputes/action",
      handler: (req: Request) => postDisputes(req),
      body: { bookingId: "PAY-1", resolution: "dismiss" },
    },
    { name: "GET /api/admin/emails/test-booking", handler: (req: Request) => getTestBooking(req) },
    {
      name: "POST /api/admin/escrow/action",
      handler: (req: Request) => postEscrow(req),
      body: { bookingId: "PAY-1", action: "freeze_escrow" },
    },
    {
      name: "POST /api/admin/finance/payouts/batches",
      handler: (req: Request) => postPayoutBatch(req),
      body: { payoutIds: [] },
    },
    { name: "GET /api/admin/finance/webhooks", handler: (req: Request) => getWebhooks(req) },
    {
      name: "POST /api/admin/finance/webhooks",
      handler: (req: Request) => postWebhooks(req),
      body: { event_id: "evt_123" },
    },
    {
      name: "POST /api/admin/kyc/penny-drop",
      handler: (req: Request) => postPennyDrop(req),
      body: { bankAccount: "1234567890", ifsc: "HDFC0001824" },
    },
    {
      name: "PATCH /api/admin/properties/[id]/status",
      handler: (req: Request) =>
        patchPropertyStatus(req, { params: Promise.resolve({ id: "prop-1" }) }),
      body: { status: "Active" },
    },
    { name: "GET /api/admin/reviews", handler: (req: Request) => getReviews(req) },
    {
      name: "PATCH /api/admin/reviews/[id]/status",
      handler: (req: Request) =>
        patchReviewStatus(req, { params: Promise.resolve({ id: "rev-1" }) }),
      body: { status: "published" },
    },
    { name: "GET /api/admin/settings", handler: (req: Request) => getSettings(req) },
    {
      name: "POST /api/admin/settings",
      handler: (req: Request) => postSettings(req),
      body: { hostFeeRate: 4 },
    },
    { name: "GET /api/admin/team", handler: (req: Request) => getTeam(req) },
    {
      name: "POST /api/admin/team",
      handler: (req: Request) => postTeam(req),
      body: { name: "Agent", email: "agent@payana.in" },
    },
    {
      name: "PATCH /api/admin/team",
      handler: (req: Request) => patchTeam(req),
      body: { id: "team-1", status: "ACTIVE" },
    },
    { name: "GET /api/admin/users", handler: (req: Request) => getUsers(req) },
    {
      name: "GET /api/admin/documents/[...key]",
      handler: (req: Request) =>
        getPrivateDocument(req, {
          params: Promise.resolve({ key: ["documents", "deed.pdf"] }),
        }),
    },
    // Blocks Route (Default deny on guest access)
    {
      name: "GET /api/properties/[id]/blocks",
      handler: (req: Request) =>
        getBlocks(req, { params: Promise.resolve({ id: "prop-1" }) }),
    },
    {
      name: "POST /api/properties/[id]/blocks",
      handler: (req: Request) =>
        postBlocks(req, { params: Promise.resolve({ id: "prop-1" }) }),
      body: { dates: ["2026-11-20"] },
    },
    {
      name: "DELETE /api/properties/[id]/blocks",
      handler: (req: Request) =>
        deleteBlocks(req, { params: Promise.resolve({ id: "prop-1" }) }),
      body: { date: "2026-11-20" },
    },
  ];

  for (const route of ADMIN_ROUTES) {
    it(`asserts 401 with no session on ${route.name}`, async () => {
      const req = createMockRequest("http://localhost:3000/api", "POST", undefined, route.body);
      const res = await route.handler(req);
      expect(res.status).toBe(401);
    });

    it(`asserts 403 with a guest session on ${route.name}`, async () => {
      const req = createMockRequest("http://localhost:3000/api", "POST", guestToken, route.body);
      const res = await route.handler(req);
      expect(res.status).toBe(403);
    });
  }
});

