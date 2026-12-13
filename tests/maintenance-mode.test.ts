import { describe, it, expect, beforeEach, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { POST as createOrder } from "@/app/api/payments/create-order/route";
import { POST as createBooking } from "@/app/api/bookings/route";
import { GET as maintenanceGet, POST as maintenancePost } from "@/app/api/admin/maintenance/route";
import { POST as settingsPost } from "@/app/api/admin/settings/route";
import { GET as statusGet } from "@/app/api/status/route";
import { createTransactionalBooking } from "@/lib/bookings/service";
import { BookingsPausedError, sanitizePausedMessage } from "@/lib/settings/maintenance";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/settings/store";
import { getMemoryAuditLogs, clearMemoryAuditLogs } from "@/lib/auditLog";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";

function makeCookie(payload: Parameters<typeof signSessionToken>[0]) {
  const token = signSessionToken(payload);
  getMemorySessionStore().set(token, {
    userId: String(payload.id || ""),
    expiresAt: Date.now() + 3600000,
    created_at: Date.now(),
    last_active_at: Date.now(),
    step_up_verified_at:
      typeof payload.step_up_verified_at === "number" ? payload.step_up_verified_at : null,
    revoked: false,
    user: payload as any,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const superAdmin = makeCookie({
  id: "00000000-0000-0000-0000-0000000000a1",
  email: "superadmin@payana.in",
  full_name: "Super Admin",
  role: "super_admin",
  verified: true,
  mfa_enrolled: true,
  step_up_verified_at: Date.now(),
});
const superAdminNoStepUp = makeCookie({
  id: "00000000-0000-0000-0000-0000000000a2",
  email: "superadmin2@payana.in",
  full_name: "Super Admin 2",
  role: "super_admin",
  verified: true,
  mfa_enrolled: true,
});
const finance = makeCookie({
  id: "00000000-0000-0000-0000-0000000000a3",
  email: "finance@payana.in",
  full_name: "Finance",
  role: "finance",
  verified: true,
  mfa_enrolled: true,
  step_up_verified_at: Date.now(),
});
const guest = makeCookie({
  id: "30000000-0000-0000-0000-0000000000a4",
  email: "guest@example.com",
  full_name: "Guest",
  role: "guest",
  verified: true,
});

function req(url: string, cookie: string, body?: unknown, extra: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "localhost:3000",
      Origin: "http://localhost:3000",
      cookie,
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function setPaused(paused: boolean) {
  await updatePlatformSettings(
    {
      bookings_paused: paused,
      bookings_paused_message: paused ? "Back in 10 minutes." : null,
      bookings_paused_at: paused ? new Date().toISOString() : null,
      bookings_paused_by: paused ? "test" : null,
    },
    "test"
  );
}

describe("Maintenance mode: pause new bookings", () => {
  beforeEach(async () => {
    clearMemoryAuditLogs();
    await setPaused(false);
  });

  afterAll(async () => {
    await setPaused(false);
  });

  it("create-order refuses with 503 BOOKINGS_PAUSED while paused", async () => {
    await setPaused(true);
    const res = await createOrder(
      req("/api/payments/create-order", guest, {
        stayId: "1",
        checkIn: "2027-03-01",
        checkOut: "2027-03-03",
        guests: 2,
      })
    );
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.code).toBe("BOOKINGS_PAUSED");
    expect(data.error).toBe("Back in 10 minutes.");
  });

  it("legacy POST /api/bookings refuses with 503 while paused", async () => {
    await setPaused(true);
    const res = await createBooking(
      req("/api/bookings", guest, { checkIn: "2027-03-01", checkOut: "2027-03-03" })
    );
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("BOOKINGS_PAUSED");
  });

  it("the booking service itself refuses while paused (defence in depth)", async () => {
    await setPaused(true);
    await expect(
      createTransactionalBooking({
        property_id: "00000000-0000-0000-0000-00000000beef",
        check_in: "2027-03-01",
        check_out: "2027-03-03",
      } as any)
    ).rejects.toBeInstanceOf(BookingsPausedError);
  });

  it("payment verify and webhook are never blocked by maintenance mode", () => {
    for (const rel of ["src/app/api/payments/verify/route.ts", "src/app/api/payments/webhook/route.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(src).not.toMatch(/maintenance|bookingsPaused|assertBookingsOpen/);
    }
  });

  it("public /api/status exposes only the pause flag and message", async () => {
    let data = await (await statusGet()).json();
    expect(data).toEqual({ bookingsPaused: false, message: null });

    await setPaused(true);
    data = await (await statusGet()).json();
    expect(data).toEqual({ bookingsPaused: true, message: "Back in 10 minutes." });
  });

  it("only settings:manage can toggle (finance gets 403)", async () => {
    const res = await maintenancePost(
      req("/api/admin/maintenance", finance, { paused: true, reason: "Razorpay outage" })
    );
    expect(res.status).toBe(403);
    expect((await getPlatformSettings()).bookings_paused).toBe(false);
  });

  it("requires a fresh step-up code", async () => {
    const res = await maintenancePost(
      req(
        "/api/admin/maintenance",
        superAdminNoStepUp,
        { paused: true, reason: "Razorpay outage" },
        { "x-require-stepup": "1" }
      )
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("STEP_UP_REQUIRED");
    expect((await getPlatformSettings()).bookings_paused).toBe(false);
  });

  it("requires a reason and a boolean flag", async () => {
    let res = await maintenancePost(req("/api/admin/maintenance", superAdmin, { paused: true }));
    expect(res.status).toBe(400);
    res = await maintenancePost(req("/api/admin/maintenance", superAdmin, { paused: "yes", reason: "outage" }));
    expect(res.status).toBe(400);
  });

  it("super admin with step-up pauses and resumes, each audited with before/after", async () => {
    let res = await maintenancePost(
      req(
        "/api/admin/maintenance",
        superAdmin,
        { paused: true, reason: "Razorpay outage", message: "Short <b>break</b>" },
        { "x-require-stepup": "1" }
      )
    );
    expect(res.status).toBe(200);
    let data = await res.json();
    expect(data.paused).toBe(true);
    expect(data.message).toBe("Short b break /b");
    expect(data.pausedBy).toBe("superadmin@payana.in");

    const getRes = await maintenanceGet(req("/api/admin/maintenance", finance));
    expect((await getRes.json()).paused).toBe(true);

    res = await maintenancePost(
      req("/api/admin/maintenance", superAdmin, { paused: false, reason: "Outage over" }, { "x-require-stepup": "1" })
    );
    data = await res.json();
    expect(data.paused).toBe(false);
    expect(data.pausedAt).toBeNull();

    const events = getMemoryAuditLogs().filter((e: any) =>
      ["BOOKINGS_PAUSED", "BOOKINGS_RESUMED"].includes(e.eventType)
    );
    expect(events.map((e: any) => e.eventType)).toEqual(["BOOKINGS_PAUSED", "BOOKINGS_RESUMED"]);
    expect(events[0].metadata.before.bookings_paused).toBe(false);
    expect(events[0].metadata.after.bookings_paused).toBe(true);
    expect(events[0].metadata.reason).toBe("Razorpay outage");
  });

  it("the general settings save cannot flip maintenance mode", async () => {
    const res = await settingsPost(req("/api/admin/settings", superAdmin, { bookings_paused: true }));
    expect(res.status).toBe(200);
    expect((await getPlatformSettings()).bookings_paused).toBe(false);
  });

  it("a partial settings update keeps other stored values", async () => {
    await updatePlatformSettings({ hostFeeRate: 4 }, "test");
    await setPaused(true);
    const s = await getPlatformSettings();
    expect(s.hostFeeRate).toBe(4);
    expect(s.bookings_paused).toBe(true);
  });

  it("sanitizes the guest message", () => {
    expect(sanitizePausedMessage("  ")).toBeNull();
    expect(sanitizePausedMessage(42)).toBeNull();
    expect(sanitizePausedMessage("x".repeat(400))!.length).toBe(280);
  });
});
