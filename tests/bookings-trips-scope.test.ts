import { describe, it, expect, beforeEach, vi } from "vitest";
import { GET as getBookings } from "@/app/api/bookings/route";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

// A host's "My Trips" must list the host's own stays as a guest, not the bookings at their properties.
describe("GET /api/bookings?scope=trips", () => {
  const host = {
    id: "50000000-0000-0000-0000-000000000001",
    full_name: "Test Host",
    role: "host",
    email: "host-trips@example.com",
    phone: null,
    verified: true,
  };
  let cookie = "";
  let queries: string[] = [];

  beforeEach(() => {
    vi.restoreAllMocks();
    getMemorySessionStore().clear();
    const token = signSessionToken(host as any);
    getMemorySessionStore().set(token, {
      token,
      user_id: host.id,
      role: "host",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: host as any,
    });
    cookie = `${SESSION_COOKIE_NAME}=${token}`;
    queries = [];
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any) => {
        const text = strings.join(" ");
        if (text.includes("sessions")) {
          return Promise.resolve([
            {
              id: "s",
              user_id: host.id,
              token: "t",
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        if (text.includes("FROM bookings")) queries.push(text);
        return Promise.resolve([]);
      }) as any
    );
  });

  const call = (qs: string) =>
    getBookings(
      new Request(`http://localhost:3000/api/bookings${qs}`, {
        headers: { Host: "localhost:3000", cookie },
      }) as any
    );

  it("with scope=trips a host gets their own guest bookings", async () => {
    const res = await call("?scope=trips");
    expect(res.status).toBe(200);
    expect(queries.some((q) => q.includes("b.guest_id::text"))).toBe(true);
    expect(queries.some((q) => q.includes("WHERE p.owner_id"))).toBe(false);
  });

  it("without scope a host still gets the bookings at their properties (host dashboard)", async () => {
    const res = await call("");
    expect(res.status).toBe(200);
    expect(queries.some((q) => q.includes("WHERE p.owner_id"))).toBe(true);
  });
});
