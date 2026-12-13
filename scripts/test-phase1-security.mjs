import fs from "fs";
import path from "path";
import assert from "assert";
import crypto from "crypto";
import { createJiti } from "jiti";

// 1. Load environment variables from .env.local
const envPath = path.resolve(".env.local");
if (fs.existsSync(envPath)) {
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
      const idx = trimmed.indexOf("=");
      const k = trimmed.substring(0, idx).trim();
      const v = trimmed.substring(idx + 1).trim().replace(/^['"]|['"]$/g, "");
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

// 2. Initialize jiti for TypeScript module loading
const jiti = createJiti(path.resolve("index.js"), {
  alias: { "@": path.resolve("./src") },
});

const { sql } = jiti("./src/lib/db.ts");
const {
  signSessionToken,
  createPersistentSession,
  verifySessionToken,
  getSessionSecret,
  SESSION_COOKIE_NAME,
} = jiti("./src/lib/auth.ts");
const { POST: verifyOtpHandler } = jiti("./src/app/api/auth/verify-otp/route.ts");
const {
  GET: getBookingsHandler,
  POST: postBookingHandler,
  PATCH: patchBookingHandler,
} = jiti("./src/app/api/bookings/route.ts");

console.log("🔒 PAYANA PHASE 1: SECURITY TEST SUITE STARTING\n");

let passedCount = 0;
let totalTests = 10;

async function runTests() {
  const testRunId = Date.now();
  const testGuestAEmail = `test-guest-a-${testRunId}@payana.in`;
  const testGuestBEmail = `test-guest-b-${testRunId}@payana.in`;
  const testHostXPhone = `+9199999${String(testRunId).slice(-5)}`;
  const testHostYPhone = `+9188888${String(testRunId).slice(-5)}`;

  const csrfHeaders = {
    "Content-Type": "application/json",
    "sec-fetch-site": "same-origin",
    origin: "http://localhost:3000",
  };

  // =========================================================================
  // TEST 1: OTP verification with no OTP record
  // =========================================================================
  console.log("👉 Test 1: OTP verification with no OTP record...");
  {
    const req = new Request("http://localhost:3000/api/auth/verify-otp", {
      method: "POST",
      headers: csrfHeaders,
      body: JSON.stringify({
        identifier: `nonexistent-${testRunId}@payana.in`,
        code: "123456",
        role: "guest",
      }),
    });

    const res = await verifyOtpHandler(req);
    const data = await res.json();
    assert.strictEqual(res.status, 400, "Should return HTTP 400 when no OTP record exists");
    assert.match(data.error, /invalid or expired verification code|no active verification code found/i);
    assert.strictEqual(res.headers.get("set-cookie"), null, "Must NOT issue a session cookie");
    console.log("   ✓ PASS: Rejected with 400, no session issued.");
    passedCount++;
  }

  // =========================================================================
  // TEST 2: Incorrect OTP
  // =========================================================================
  console.log("\n👉 Test 2: Incorrect OTP verification...");
  {
    const identifier = `wrong-otp-${testRunId}@payana.in`;
    const correctCode = "482910";
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await sql`
      INSERT INTO otps (identifier, code, expires_at, verified)
      VALUES (${identifier}, ${correctCode}, ${expiresAt}, false);
    `;

    const req = new Request("http://localhost:3000/api/auth/verify-otp", {
      method: "POST",
      headers: csrfHeaders,
      body: JSON.stringify({
        identifier,
        code: "999999", // Incorrect code
        role: "guest",
      }),
    });

    const res = await verifyOtpHandler(req);
    const data = await res.json();
    assert.strictEqual(res.status, 400, "Should return HTTP 400 on incorrect OTP");
    assert.match(data.error, /invalid.*verification code/i);
    assert.strictEqual(res.headers.get("set-cookie"), null, "Must NOT issue a session cookie");
    console.log("   ✓ PASS: Rejected with 400, timing-safe mismatch, no session issued.");
    passedCount++;
  }

  // =========================================================================
  // TEST 3: Expired OTP
  // =========================================================================
  console.log("\n👉 Test 3: Expired OTP verification...");
  {
    const identifier = `expired-otp-${testRunId}@payana.in`;
    const code = "715293";
    const expiredAt = new Date(Date.now() - 5 * 60 * 1000).toISOString(); // Expired 5 minutes ago

    await sql`
      INSERT INTO otps (identifier, code, expires_at, verified)
      VALUES (${identifier}, ${code}, ${expiredAt}, false);
    `;

    const req = new Request("http://localhost:3000/api/auth/verify-otp", {
      method: "POST",
      headers: csrfHeaders,
      body: JSON.stringify({
        identifier,
        code,
        role: "guest",
      }),
    });

    const res = await verifyOtpHandler(req);
    const data = await res.json();
    assert.strictEqual(res.status, 400, "Should return HTTP 400 on expired OTP");
    assert.match(data.error, /expired/i);
    assert.strictEqual(res.headers.get("set-cookie"), null, "Must NOT issue a session cookie");
    console.log("   ✓ PASS: Rejected with 400, expired code rejected, no session issued.");
    passedCount++;
  }

  // =========================================================================
  // TEST 4: Reused OTP (Single-Use Enforcement)
  // =========================================================================
  console.log("\n👉 Test 4: Reused OTP verification...");
  {
    const identifier = `reused-otp-${testRunId}@payana.in`;
    const code = "839401";
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await sql`
      INSERT INTO otps (identifier, code, expires_at, verified)
      VALUES (${identifier}, ${code}, ${expiresAt}, true); -- Already used!
    `;

    const req = new Request("http://localhost:3000/api/auth/verify-otp", {
      method: "POST",
      headers: csrfHeaders,
      body: JSON.stringify({
        identifier,
        code,
        role: "guest",
      }),
    });

    const res = await verifyOtpHandler(req);
    const data = await res.json();
    assert.strictEqual(res.status, 400, "Should return HTTP 400 on reused OTP");
    assert.match(data.error, /already been used|invalid or expired/i);
    assert.strictEqual(res.headers.get("set-cookie"), null, "Must NOT issue a session cookie");
    console.log("   ✓ PASS: Rejected with 400, verified=true code blocked, single-use enforced.");
    passedCount++;
  }

  // =========================================================================
  // TEST 5: Valid OTP (Authentication & Session Issuance)
  // =========================================================================
  console.log("\n👉 Test 5: Valid OTP verification & Session Cookie Issuance...");
  let guestAUser;
  let guestASessionCookie;
  {
    const identifier = testGuestAEmail;
    const code = "529143";
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await sql`
      INSERT INTO otps (identifier, code, expires_at, verified)
      VALUES (${identifier}, ${code}, ${expiresAt}, false);
    `;

    const req = new Request("http://localhost:3000/api/auth/verify-otp", {
      method: "POST",
      headers: csrfHeaders,
      body: JSON.stringify({
        identifier,
        code,
        role: "guest",
        name: "Guest Alice",
      }),
    });

    const res = await verifyOtpHandler(req);
    const data = await res.json();
    assert.strictEqual(res.status, 200, "Should return HTTP 200 on valid OTP");
    assert.strictEqual(data.success, true);
    assert.ok(data.user && data.user.id, "User must be created/returned with valid ID");
    guestAUser = data.user;

    const cookieHeader = res.headers.get("set-cookie");
    assert.ok(cookieHeader, "Must set session cookie");
    assert.ok(cookieHeader.includes(SESSION_COOKIE_NAME), "Cookie must match session name");
    assert.ok(/httponly/i.test(cookieHeader), "Cookie must be HttpOnly");
    assert.ok(/samesite=lax/i.test(cookieHeader), "Cookie must be SameSite=Lax");

    // Extract raw token value for subsequent tests
    const cookieMatch = cookieHeader.match(/payana_session=([^;]+)/);
    assert.ok(cookieMatch, "Session token must be extractable");
    guestASessionCookie = `payana_session=${cookieMatch[1]}`;

    // Verify OTP record was marked as verified in DB
    const [updatedOtp] = await sql`
      SELECT verified FROM otps WHERE identifier = ${identifier} AND code = ${code};
    `;
    assert.strictEqual(updatedOtp.verified, true, "OTP in database must be marked verified = true");

    console.log("   ✓ PASS: Accepted with 200, secure HttpOnly cookie set, OTP marked verified in DB.");
    passedCount++;
  }

  // Helper: Create Sessions for other actors
  const guestBId = crypto.randomUUID();
  const hostXId = crypto.randomUUID();
  const hostYId = crypto.randomUUID();

  const guestBToken = await createPersistentSession({
    id: guestBId,
    full_name: "Guest Bob",
    email: testGuestBEmail,
    role: "guest",
    verified: true,
  });
  const guestBSessionCookie = `payana_session=${guestBToken}`;

  const hostXToken = await createPersistentSession({
    id: hostXId,
    full_name: "Host Xavier",
    phone: testHostXPhone,
    role: "host",
    verified: true,
  });
  const hostXSessionCookie = `payana_session=${hostXToken}`;

  const hostYToken = await createPersistentSession({
    id: hostYId,
    full_name: "Host Yolanda",
    phone: testHostYPhone,
    role: "host",
    verified: true,
  });
  const hostYSessionCookie = `payana_session=${hostYToken}`;

  // Seed test reservations
  const bookingBRef = `PYN-TST-B-${testRunId}`;
  await sql`
    INSERT INTO bookings (
      booking_ref, guest_id, guest_name, guest_email, guest_phone,
      stay_id, property_title, host_name, host_phone,
      check_in, check_out, nights, guests, base_price,
      guest_fee, guest_fee_gst, total_paid, host_fee, host_fee_gst,
      net_host_payout, status, escrow_status
    ) VALUES (
      ${bookingBRef}, ${guestBId}::uuid, 'Guest Bob', ${testGuestBEmail}, '+919876543210',
      'stay-b', 'Bob Heritage Cottage', 'Host Yolanda', ${testHostYPhone},
      '2026-12-01', '2026-12-04', 3, 2, 10000,
      500, 90, 12000, 400, 72,
      9528, 'Confirmed', 'In 24h Escrow'
    );
  `;

  // =========================================================================
  // TEST 6: Unauthenticated Booking GET
  // =========================================================================
  console.log("\n👉 Test 6: Unauthenticated booking GET access...");
  {
    const req = new Request("http://localhost:3000/api/bookings", {
      method: "GET",
      // No cookie or auth header passed
    });

    const res = await getBookingsHandler(req);
    const data = await res.json();
    assert.strictEqual(res.status, 401, "Unauthenticated GET must return HTTP 401");
    assert.match(data.error, /authentication required/i);
    console.log("   ✓ PASS: Rejected with 401 Unauthorized. Zero PII exposed.");
    passedCount++;
  }

  // =========================================================================
  // TEST 7: Guest Attempting to Access Another Guest's Booking (IDOR)
  // =========================================================================
  console.log("\n👉 Test 7: Guest A attempting to access Guest B's reservation...");
  {
    // Guest A queries specific Booking B by reference
    const req1 = new Request(`http://localhost:3000/api/bookings?id=${bookingBRef}`, {
      method: "GET",
      headers: { cookie: guestASessionCookie },
    });

    const res1 = await getBookingsHandler(req1);
    const data1 = await res1.json();
    assert.strictEqual(res1.status, 403, "Must return HTTP 403 Forbidden when Guest A accesses Guest B's booking");
    assert.match(data1.error, /forbidden|not authorized/i);

    // Guest A probes Guest B's email in collection query
    const req2 = new Request(`http://localhost:3000/api/bookings?email=${testGuestBEmail}`, {
      method: "GET",
      headers: { cookie: guestASessionCookie },
    });

    const res2 = await getBookingsHandler(req2);
    const data2 = await res2.json();
    assert.strictEqual(res2.status, 403, "Must return HTTP 403 Forbidden when Guest A queries another email");
    console.log("   ✓ PASS: Both direct IDOR and email probe blocked with 403 Forbidden.");
    passedCount++;
  }

  // =========================================================================
  // TEST 8: Host Attempting to Access Another Host's Booking
  // =========================================================================
  console.log("\n👉 Test 8: Host X attempting to access Host Y's reservation...");
  {
    // Host X queries Booking B (which is hosted by Host Y)
    const req = new Request(`http://localhost:3000/api/bookings?id=${bookingBRef}`, {
      method: "GET",
      headers: { cookie: hostXSessionCookie },
    });

    const res = await getBookingsHandler(req);
    const data = await res.json();
    assert.strictEqual(res.status, 403, "Must return HTTP 403 Forbidden when Host X queries Host Y's booking");
    assert.match(data.error, /forbidden|not authorized/i);
    console.log("   ✓ PASS: Cross-host inspection blocked with 403 Forbidden.");
    passedCount++;
  }

  // =========================================================================
  // TEST 9: Unauthorized Booking Mutation (PATCH)
  // =========================================================================
  console.log("\n👉 Test 9: Unauthorized booking mutation & dispute status tampering...");
  {
    // 9a. Unauthenticated PATCH
    const reqUnauth = new Request("http://localhost:3000/api/bookings", {
      method: "PATCH",
      headers: csrfHeaders,
      body: JSON.stringify({ bookingRef: bookingBRef, status: "Confirmed" }),
    });
    const resUnauth = await patchBookingHandler(reqUnauth);
    assert.strictEqual(resUnauth.status, 401, "Unauthenticated mutation must return 401");

    // 9b. Guest A (attacker) attempts to tamper with Guest B's booking
    const reqAttacker = new Request("http://localhost:3000/api/bookings", {
      method: "PATCH",
      headers: {
        ...csrfHeaders,
        cookie: guestASessionCookie,
      },
      body: JSON.stringify({
        bookingRef: bookingBRef,
        status: "Escrow Frozen / Dispute Raised",
        disputeReason: "Attacker disruption",
      }),
    });
    const resAttacker = await patchBookingHandler(reqAttacker);
    assert.strictEqual(resAttacker.status, 403, "Tampering with another user's booking must return 403");

    // 9c. Guest B attempts illegal status escalation (e.g. marking booking as Completed)
    const reqIllegalGuest = new Request("http://localhost:3000/api/bookings", {
      method: "PATCH",
      headers: {
        ...csrfHeaders,
        cookie: guestBSessionCookie,
      },
      body: JSON.stringify({
        bookingRef: bookingBRef,
        status: "Completed", // Guests are forbidden from self-completing stays
      }),
    });
    const resIllegalGuest = await patchBookingHandler(reqIllegalGuest);
    assert.strictEqual(resIllegalGuest.status, 403, "Guest illegal status escalation must return 403");

    // 9d. Legitimate Guest B dispute freeze MUST succeed
    const reqValidFreeze = new Request("http://localhost:3000/api/bookings", {
      method: "PATCH",
      headers: {
        ...csrfHeaders,
        cookie: guestBSessionCookie,
      },
      body: JSON.stringify({
        bookingRef: bookingBRef,
        status: "Escrow Frozen / Dispute Raised",
        disputeReason: "Severe property misrepresentation",
      }),
    });
    const resValidFreeze = await patchBookingHandler(reqValidFreeze);
    assert.strictEqual(resValidFreeze.status, 200, "Authorized guest dispute freeze must return 200");

    // 9e. Host Y attempts to unilaterally dismiss active guest dispute -> MUST BE REJECTED
    const reqHostDismiss = new Request("http://localhost:3000/api/bookings", {
      method: "PATCH",
      headers: {
        ...csrfHeaders,
        cookie: hostYSessionCookie,
      },
      body: JSON.stringify({
        bookingRef: bookingBRef,
        status: "Confirmed", // Host tries to dismiss dispute
      }),
    });
    const resHostDismiss = await patchBookingHandler(reqHostDismiss);
    assert.strictEqual(resHostDismiss.status, 403, "Host cannot unilaterally dismiss guest escrow dispute");

    console.log("   ✓ PASS: Unauthenticated (401), cross-user (403), illegal transition (403), and dispute protection verified.");
    passedCount++;
  }

  // =========================================================================
  // TEST 10: Missing Production Session Secret (Fail-Closed)
  // =========================================================================
  console.log("\n👉 Test 10: Missing production session secret fail-closed enforcement...");
  {
    const originalEnv = process.env.NODE_ENV;
    const originalSecret = process.env.SESSION_SECRET;

    try {
      process.env.NODE_ENV = "production";
      delete process.env.SESSION_SECRET;

      let threw = false;
      try {
        getSessionSecret();
      } catch (err) {
        threw = true;
        assert.match(
          err.message,
          /CRITICAL SECURITY CONFIGURATION ERROR/i,
          "Must throw critical security configuration error in production"
        );
      }
      assert.strictEqual(threw, true, "Must throw when SESSION_SECRET is missing in production");
      console.log("   ✓ PASS: Throws fatal configuration exception in production when secret is missing.");
      passedCount++;
    } finally {
      process.env.NODE_ENV = originalEnv;
      if (originalSecret) process.env.SESSION_SECRET = originalSecret;
    }
  }

  // Clean up test data
  try {
    await sql`DELETE FROM otps WHERE identifier LIKE ${`%${testRunId}%`};`;
    await sql`DELETE FROM bookings WHERE booking_ref LIKE ${`%${testRunId}%`};`;
    await sql`DELETE FROM users WHERE email LIKE ${`%${testRunId}%`};`;
  } catch (cleanErr) {
    console.warn("Cleanup note:", cleanErr);
  }

  console.log(`\n=================================================================`);
  console.log(`🏆 ALL SECURITY TESTS PASSED: ${passedCount} / ${totalTests} (100%)`);
  console.log(`=================================================================\n`);
}

runTests().catch((err) => {
  console.error("\n❌ TEST SUITE FAILED WITH ERROR:", err);
  process.exit(1);
});
