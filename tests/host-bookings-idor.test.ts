import { describe, it, expect, beforeEach, vi } from "vitest";
import { GET as getBookings } from "@/app/api/bookings/route";
import { GET as getBookingById } from "@/app/api/bookings/[id]/route";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

describe("Host Bookings IDOR Defense & Property Owner Join (Item 4)", () => {
  const hostA = {
    id: "30000000-0000-0000-0000-000000000001",
    full_name: "Host Alice",
    role: "host",
    email: "alice@homestay.com",
    phone: "+919845011111",
    verified: true,
  };

  const hostB = {
    id: "30000000-0000-0000-0000-000000000002",
    full_name: "Host Bob",
    role: "host",
    email: "bob@estate.com",
    phone: "+919845022222",
    verified: true,
  };

  const propA = {
    id: "prop-alice-101",
    owner_id: hostA.id,
    title: "Alice's Riverbank Cottage",
  };

  const propB = {
    id: "prop-bob-202",
    owner_id: hostB.id,
    title: "Bob's Coffee Plantation",
  };

  const bookingA = {
    id: "booking-aaa-001",
    booking_ref: "PYN-ALICE-01",
    property_id: propA.id,
    guest_name: "Traveler Charlie",
    guest_email: "charlie@travel.com",
    status: "Confirmed",
    total_paid: "14000",
  };

  const bookingB = {
    id: "booking-bbb-002",
    booking_ref: "PYN-BOB-02",
    property_id: propB.id,
    guest_name: "Traveler Dave",
    guest_email: "dave@travel.com",
    status: "Confirmed",
    total_paid: "22000",
  };

  let hostACookie: string;
  let hostBCookie: string;

  function mockDbSql(handler: (queryText: string, vals: any[]) => any) {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const queryText = strings.join(" ");
        if (queryText.includes("FROM sessions") || queryText.includes("sessions")) {
          return Promise.resolve([
            {
              id: "session-uuid",
              user_id: vals[0] || hostA.id,
              token: vals[0] || "token",
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        return handler(queryText, vals);
      }) as any
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    getMemorySessionStore().clear();

    const tokenA = signSessionToken(hostA as any);
    getMemorySessionStore().set(tokenA, {
      token: tokenA,
      user_id: hostA.id,
      role: "host",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: hostA as any,
    });
    hostACookie = `${SESSION_COOKIE_NAME}=${tokenA}`;

    const tokenB = signSessionToken(hostB as any);
    getMemorySessionStore().set(tokenB, {
      token: tokenB,
      user_id: hostB.id,
      role: "host",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: hostB as any,
    });
    hostBCookie = `${SESSION_COOKIE_NAME}=${tokenB}`;
  });

  it("host A query joins properties on owner_id and returns ONLY host A's bookings", async () => {
    mockDbSql((queryText, vals) => {
      // Must join properties on owner_id or host_id
      if (queryText.includes("JOIN properties p ON b.property_id = p.id")) {
        const isHostA = vals.some((v) => v === hostA.id);
        const isHostB = vals.some((v) => v === hostB.id);

        if (isHostA) return Promise.resolve([bookingA]);
        if (isHostB) return Promise.resolve([bookingB]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/bookings", {
      method: "GET",
      headers: {
        Host: "localhost:3000",
        cookie: hostACookie,
      },
    });

    const res = await getBookings(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.bookings).toHaveLength(1);
    expect(data.bookings[0].id).toBe(bookingA.id);
    expect(data.bookings[0].booking_ref).toBe("PYN-ALICE-01");
  });

  it("strictly prevents host A from accessing host B's booking by ID in collection query (IDOR defense)", async () => {
    mockDbSql((queryText, vals) => {
      if (queryText.includes("FROM bookings") && queryText.includes("WHERE booking_ref")) {
        return Promise.resolve([bookingB]); // Bob's booking
      }
      if (queryText.includes("FROM properties")) {
        // Alice does NOT own Bob's property
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });

    const req = new Request(`http://localhost:3000/api/bookings?id=${bookingB.booking_ref}`, {
      method: "GET",
      headers: {
        Host: "localhost:3000",
        cookie: hostACookie, // Alice trying to inspect Bob's booking
      },
    });

    const res = await getBookings(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("You are not authorized to view this reservation");
  });

  it("strictly prevents host A from accessing host B's booking via GET /api/bookings/[id]", async () => {
    mockDbSql((queryText, vals) => {
      if (queryText.includes("FROM bookings") && queryText.includes("WHERE id::text")) {
        return Promise.resolve([bookingB]); // Bob's booking
      }
      if (queryText.includes("FROM properties")) {
        // Alice does not own Bob's property
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });

    const req = new Request(`http://localhost:3000/api/bookings/${bookingB.id}`, {
      method: "GET",
      headers: {
        Host: "localhost:3000",
        cookie: hostACookie, // Alice trying to inspect Bob's booking
      },
    });

    const res = await getBookingById(req, { params: Promise.resolve({ id: bookingB.id }) });
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("You are not authorized to view this booking");
  });

  it("allows host B to view their own booking via GET /api/bookings/[id]", async () => {
    mockDbSql((queryText, vals) => {
      if (queryText.includes("FROM bookings") && queryText.includes("WHERE id::text")) {
        return Promise.resolve([bookingB]);
      }
      if (queryText.includes("FROM properties")) {
        // Bob owns Bob's property
        return Promise.resolve([{ id: propB.id }]);
      }
      return Promise.resolve([]);
    });

    const req = new Request(`http://localhost:3000/api/bookings/${bookingB.id}`, {
      method: "GET",
      headers: {
        Host: "localhost:3000",
        cookie: hostBCookie, // Bob inspecting his own booking
      },
    });

    const res = await getBookingById(req, { params: Promise.resolve({ id: bookingB.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.booking.id).toBe(bookingB.id);
  });
});

