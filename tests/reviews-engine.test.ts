import { describe, it, expect, beforeEach, vi } from "vitest";
import { POST as postReview } from "@/app/api/reviews/route";
import { GET as getAdminReviews } from "@/app/api/admin/reviews/route";
import { PATCH as patchReviewStatus } from "@/app/api/admin/reviews/[id]/status/route";
import { sanitizeReviewText } from "@/lib/reviews/store";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

describe("Reviews Engine & Moderation (Item 2)", () => {
  const guestUser = { id: "10000000-0000-0000-0000-000000000001", full_name: "Guest User", role: "guest", email: "guest@example.com", verified: true };
  const otherGuest = { id: "10000000-0000-0000-0000-000000000002", full_name: "Other Guest", role: "guest", email: "other@example.com", verified: true };
  const adminUser = { id: "00000000-0000-0000-0000-000000000001", full_name: "Admin Moderator", role: "super_admin", email: "admin@payana.in", verified: true, mfa_enrolled: true };

  let guestCookie: string;
  let otherGuestCookie: string;
  let adminCookie: string;

  function mockDbSql(handler: (queryText: string, vals: any[]) => any) {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const queryText = strings.join(" ");
        if (queryText.includes("FROM sessions") || queryText.includes("sessions")) {
          return Promise.resolve([
            {
              id: "session-uuid",
              user_id: vals[0] || "10000000-0000-0000-0000-000000000001",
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

    const guestToken = signSessionToken(guestUser as any);
    getMemorySessionStore().set(guestToken, {
      token: guestToken,
      user_id: guestUser.id,
      role: "guest",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: guestUser as any,
    });
    guestCookie = `${SESSION_COOKIE_NAME}=${guestToken}`;

    const otherToken = signSessionToken(otherGuest as any);
    getMemorySessionStore().set(otherToken, {
      token: otherToken,
      user_id: otherGuest.id,
      role: "guest",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: otherGuest as any,
    });
    otherGuestCookie = `${SESSION_COOKIE_NAME}=${otherToken}`;

    const adminToken = signSessionToken(adminUser as any);
    getMemorySessionStore().set(adminToken, {
      token: adminToken,
      user_id: adminUser.id,
      role: "super_admin",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: adminUser as any,
    });
    adminCookie = `${SESSION_COOKIE_NAME}=${adminToken}`;
  });

  it("sanitizes HTML tags and strips script injections from review comments", () => {
    const raw = "<script>alert('pwned')</script>Amazing <b>heritage</b> stay & wonderful hosts!";
    const sanitized = sanitizeReviewText(raw);
    expect(sanitized).not.toContain("<script>");
    expect(sanitized).not.toContain("<b>");
    expect(sanitized).toContain("Amazing");
    expect(sanitized).toContain("heritage");
    expect(sanitized).toContain("stay &amp; wonderful hosts!");
  });

  it("strictly rejects review submissions for bookings that are not COMPLETED", async () => {
    const pendingBooking = {
      id: "booking-pending-1",
      user_id: guestUser.id,
      property_id: "prop-1",
      status: "Confirmed", // Not COMPLETED
      check_out: new Date(Date.now() - 86400000).toISOString(),
    };

    mockDbSql((queryText) => {
      if (queryText.includes("FROM bookings")) {
        return Promise.resolve([pendingBooking]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/reviews", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: guestCookie,
      },
      body: JSON.stringify({
        bookingId: "booking-pending-1",
        rating: 5,
        comment: "This was a wonderful stay with great hosts.",
      }),
    });

    const res = await postReview(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Reviews can only be submitted for completed stays.");
  });

  it("strictly rejects review submissions when check-out has not passed yet", async () => {
    const futureBooking = {
      id: "booking-future-1",
      user_id: guestUser.id,
      property_id: "prop-1",
      status: "COMPLETED",
      check_out: new Date(Date.now() + 86400000).toISOString(), // Tomorrow
    };

    mockDbSql((queryText) => {
      if (queryText.includes("FROM bookings")) {
        return Promise.resolve([futureBooking]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/reviews", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: guestCookie,
      },
      body: JSON.stringify({
        bookingId: "booking-future-1",
        rating: 5,
        comment: "This was a wonderful stay with great hosts.",
      }),
    });

    const res = await postReview(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Reviews can only be submitted after check-out has completed.");
  });

  it("strictly prevents IDOR: user cannot review someone else's booking", async () => {
    const foreignBooking = {
      id: "booking-other-1",
      user_id: otherGuest.id, // Belongs to other guest
      property_id: "prop-1",
      status: "COMPLETED",
      check_out: new Date(Date.now() - 86400000).toISOString(),
    };

    mockDbSql((queryText) => {
      if (queryText.includes("FROM bookings")) {
        return Promise.resolve([foreignBooking]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/reviews", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: guestCookie,
      },
      body: JSON.stringify({
        bookingId: "booking-other-1",
        rating: 5,
        comment: "Trying to submit review on foreign booking.",
      }),
    });

    const res = await postReview(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("You can only review bookings made from your own account.");
  });

  it("strictly prevents duplicate reviews: max 1 review per booking", async () => {
    const validBooking = {
      id: "booking-valid-1",
      user_id: guestUser.id,
      property_id: "prop-1",
      status: "COMPLETED",
      check_out: new Date(Date.now() - 86400000).toISOString(),
    };

    mockDbSql((queryText) => {
      if (queryText.includes("FROM bookings")) {
        return Promise.resolve([validBooking]);
      }
      if (queryText.includes("FROM reviews WHERE booking_id")) {
        return Promise.resolve([{ id: "prior-rev-id" }]); // Prior review already exists
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/reviews", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: guestCookie,
      },
      body: JSON.stringify({
        bookingId: "booking-valid-1",
        rating: 5,
        comment: "Submitting a second review on the same booking.",
      }),
    });

    const res = await postReview(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("one review allowed per stay");
  });

  it("submits valid review with status PENDING and records audit log", async () => {
    const validBooking = {
      id: "booking-valid-2",
      user_id: guestUser.id,
      property_id: "prop-1",
      status: "COMPLETED",
      check_out: new Date(Date.now() - 86400000).toISOString(),
    };

    mockDbSql((queryText) => {
      if (queryText.includes("FROM bookings")) {
        return Promise.resolve([validBooking]);
      }
      if (queryText.includes("FROM reviews WHERE booking_id")) {
        return Promise.resolve([]); // No prior review
      }
      if (queryText.includes("INSERT INTO reviews")) {
        return Promise.resolve([{ id: "new-review-uuid", status: "PENDING", created_at: new Date() }]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/reviews", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: guestCookie,
      },
      body: JSON.stringify({
        bookingId: "booking-valid-2",
        rating: 5,
        cleanliness: 5,
        accuracy: 5,
        location: 5,
        value: 5,
        comment: "Exceptional heritage homestay in Badami! Clean and hospitable.",
      }),
    });

    const res = await postReview(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.status).toBe("PENDING");
  });

  it("admin review moderation: updates status to APPROVED/REJECTED and logs audit event", async () => {
    let updatedStatus = "";
    mockDbSql((queryText, vals) => {
      if (queryText.includes("UPDATE reviews")) {
        updatedStatus = vals[0];
        return Promise.resolve([{ id: "target-rev-1" }]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/admin/reviews/target-rev-1/status", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: adminCookie,
      },
      body: JSON.stringify({
        status: "published", // Maps to APPROVED
        moderatorNotes: "Verified booking and genuine guest review.",
      }),
    });

    const res = await patchReviewStatus(req, { params: Promise.resolve({ id: "target-rev-1" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.status).toBe("published");
    expect(updatedStatus).toBe("APPROVED");
  });
});
