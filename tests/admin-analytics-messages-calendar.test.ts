import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { GET as analyticsGet } from "@/app/api/admin/analytics/route";
import { GET as messagesGet, POST as messagesPost } from "@/app/api/admin/messages/route";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

function makeCookie(payload: Parameters<typeof signSessionToken>[0]) {
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: String(payload.id || ""),
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at: null,
    revoked: false,
    user: payload as any,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

describe("Admin Real Analytics, Communications, and Calendar Cleanup", () => {
  const financeCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000010",
    email: "finance@payana.in",
    full_name: "Finance Admin",
    role: "finance",
    verified: true,
    mfa_enrolled: true,
  });

  const supportCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000014",
    email: "support@payana.in",
    full_name: "Support Agent",
    role: "support",
    verified: true,
    mfa_enrolled: true,
  });

  const opsCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000011",
    email: "ops@payana.in",
    full_name: "Ops Inspector",
    role: "ops_inspector",
    verified: true,
    mfa_enrolled: true,
  });

  const readOnlyCookie = makeCookie({
    id: "00000000-0000-0000-0000-000000000015",
    email: "auditor@payana.in",
    full_name: "Read Only Auditor",
    role: "read_only",
    verified: true,
    mfa_enrolled: true,
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces finance:read on GET /api/admin/analytics and aggregates live bookings & properties", async () => {
    const unauth = await analyticsGet(new Request("http://localhost:3000/api/admin/analytics"));
    expect(unauth.status).toBe(401);

    const forbidden = await analyticsGet(
      new Request("http://localhost:3000/api/admin/analytics", {
        headers: { cookie: opsCookie },
      })
    );
    expect(forbidden.status).toBe(403);

    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const q = strings.join(" ");
        if (q.includes("FROM sessions")) {
          return Promise.resolve([
            {
              id: "sess-1",
              user_id: "00000000-0000-0000-0000-000000000010",
              token: vals[0],
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        if (q.includes("FROM properties")) {
          return Promise.resolve([
            { id: "p-1", title: "Coorg Villa", city: "Coorg", state: "Karnataka", nightly_price: 8000, status: "PUBLISHED" },
          ]);
        }
        if (q.includes("FROM bookings")) {
          return Promise.resolve([
            {
              id: "b-1",
              property_id: "p-1",
              status: "Confirmed",
              check_in: "2026-12-20",
              check_out: "2026-12-22",
              created_at: "2026-12-10T00:00:00Z",
              total_amount: 16000,
              city: "Coorg",
              state: "Karnataka",
            },
          ]);
        }
        return Promise.resolve([]);
      }) as any
    );

    const res = await analyticsGet(
      new Request("http://localhost:3000/api/admin/analytics?range=30d", {
        headers: { cookie: financeCookie },
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.summary.confirmedBookings).toBe(1);
    expect(data.summary.totalNights).toBe(2);
    expect(data.summary.adr).toBe(8000);
    expect(data.destinationYields[0].destination).toBe("Coorg");
  });

  it("enforces messages:read/write + CSRF on /api/admin/messages and persists dispatch logs", async () => {
    const getForbidden = await messagesGet(
      new Request("http://localhost:3000/api/admin/messages", {
        headers: { cookie: financeCookie },
      })
    );
    expect(getForbidden.status).toBe(403);

    const csrfFail = await messagesPost(
      new Request("https://payana.in/api/admin/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "payana.in",
          Origin: "https://evil.example.com",
          cookie: supportCookie,
        },
        body: JSON.stringify({ recipientContact: "guest@example.com", fullBody: "Hello" }),
      })
    );
    expect(csrfFail.status).toBe(403);

    const writeForbidden = await messagesPost(
      new Request("http://localhost:3000/api/admin/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          cookie: readOnlyCookie,
        },
        body: JSON.stringify({ recipientContact: "guest@example.com", fullBody: "Hello" }),
      })
    );
    expect(writeForbidden.status).toBe(403);

    let insertedDispatch = false;
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const q = strings.join(" ");
        if (q.includes("FROM sessions")) {
          return Promise.resolve([
            {
              id: "sess-2",
              user_id: "00000000-0000-0000-0000-000000000014",
              token: vals[0],
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        if (q.includes("INSERT INTO admin_dispatch_logs")) {
          insertedDispatch = true;
          return Promise.resolve([
            {
              id: "msg-1",
              booking_ref: "PYN-123",
              recipient_name: "Guest",
              recipient_role: "Guest",
              recipient_contact: "guest@example.com",
              channel: "Email",
              template_name: "Check-in Help",
              stay_title: "Payana Support Desk",
              destination: "India",
              status: "Sent",
              payload_summary: "Hello guest",
              full_body: "Hello guest",
              created_at: new Date().toISOString(),
            },
          ]);
        }
        return Promise.resolve([]);
      }) as any
    );

    const postOk = await messagesPost(
      new Request("http://localhost:3000/api/admin/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          cookie: supportCookie,
        },
        body: JSON.stringify({
          bookingRef: "PYN-123",
          recipientName: "Guest",
          recipientContact: "guest@example.com",
          channel: "Email",
          templateName: "Check-in Help",
          fullBody: "Hello guest",
        }),
      })
    );
    expect(postOk.status).toBe(200);
    expect(insertedDispatch).toBe(true);
  });

  it("removes Demo banners and DEMO_ROUTES from AdminShell, Calendar, Analytics, and Messages", () => {
    const shell = fs.readFileSync(path.join(process.cwd(), "src/components/admin/AdminShell.tsx"), "utf8");
    const calendar = fs.readFileSync(path.join(process.cwd(), "src/app/admin/calendar/page.tsx"), "utf8");
    const analytics = fs.readFileSync(path.join(process.cwd(), "src/app/admin/analytics/page.tsx"), "utf8");
    const messages = fs.readFileSync(path.join(process.cwd(), "src/app/admin/messages/page.tsx"), "utf8");

    expect(shell).toContain("const DEMO_ROUTES: string[] = [];");
    expect(calendar).not.toContain("Prototype / Demo Sandbox");
    expect(calendar).not.toContain("Demo / Simulation View");
    expect(analytics).not.toContain("Simulated Industry Benchmark");
    expect(messages).not.toContain("INITIAL_LOGS");
  });
});
