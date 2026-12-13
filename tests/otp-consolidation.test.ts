import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "crypto";
import { sql } from "@/lib/db";
import {
  createAuthOtp,
  verifyAuthOtp,
  hashOtpCode,
  verifyOtpHash,
  getOtpHmacKey,
  getMemoryAuthOtpStore,
  resetMemoryAuthOtpStore,
  AuthOtpPurpose,
} from "@/lib/otp";
import { POST as publicSendOtp } from "@/app/api/auth/send-otp/route";
import { POST as publicVerifyOtp } from "@/app/api/auth/verify-otp/route";
import { POST as adminSendOtp } from "@/app/api/admin/auth/send-otp/route";
import { POST as adminLogin, getMemoryAdminUserStore } from "@/app/api/admin/auth/login/route";
import { resetRateLimits } from "@/lib/rateLimit";
import { setInMemorySettings, resetInMemorySettings } from "@/lib/settings/store";

describe("OTP Consolidation: Unified auth_otps Table, Salted HMAC Hashing & Dedicated Admin Flow", () => {
  beforeEach(() => {
    resetRateLimits();
    resetMemoryAuthOtpStore();
    resetInMemorySettings();
    setInMemorySettings({ phone_login_enabled: false });
  });

  afterEach(() => {
    resetRateLimits();
    resetMemoryAuthOtpStore();
    resetInMemorySettings();
  });

  describe("1. Cryptographic Storage & Salted HMAC Properties", () => {
    it("ensures OTP HMAC key is dedicated and distinct from other application secrets", () => {
      const hmacKey = getOtpHmacKey();
      expect(hmacKey).toBeDefined();
      expect(hmacKey.length).toBeGreaterThanOrEqual(32);
      if (process.env.HASH_SALT) {
        expect(hmacKey).not.toBe(process.env.HASH_SALT);
      }
      if (process.env.SESSION_SECRET) {
        expect(hmacKey).not.toBe(process.env.SESSION_SECRET);
      }
    });

    it("hashes OTPs with per-row salts such that identical codes produce different hashes", () => {
      const identifier = "test@payana.in";
      const code = "123456";
      const salt1 = crypto.randomBytes(16).toString("hex");
      const salt2 = crypto.randomBytes(16).toString("hex");

      const hash1 = hashOtpCode(code, identifier, salt1);
      const hash2 = hashOtpCode(code, identifier, salt2);

      expect(hash1).not.toBe(hash2);
      expect(verifyOtpHash(code, identifier, salt1, hash1)).toBe(true);
      expect(verifyOtpHash(code, identifier, salt2, hash2)).toBe(true);
      expect(verifyOtpHash("654321", identifier, salt1, hash1)).toBe(false);
    });

    it("createAuthOtp stores code_hash and salt in database with ZERO plain text digits", async () => {
      const identifier = `traveler_${Date.now()}@payana.in`;
      const created = await createAuthOtp({
        identifier,
        purpose: "guest_auth",
        expiryMinutes: 10,
      });

      expect(created.code).toMatch(/^\d{6}$/);

      if (sql) {
        const rows = await sql`
          SELECT * FROM auth_otps WHERE identifier = ${identifier} AND purpose = 'guest_auth';
        `;
        expect(rows.length).toBe(1);
        const row = rows[0];

        // Ensure plain text code is NOT stored anywhere in the row
        expect(row.code_hash).toBeDefined();
        expect(row.salt).toBeDefined();
        expect(row.code_hash).not.toBe(created.code);
        expect(JSON.stringify(row)).not.toContain(created.code);
      } else {
        const stored = getMemoryAuthOtpStore().get(`${identifier}:guest_auth`);
        expect(stored).toBeDefined();
        expect(stored!.code_hash).toBeDefined();
        expect(stored!.salt).toBeDefined();
        expect(stored!.code_hash).not.toBe(created.code);
      }
    });
  });

  describe("2. Cryptographic Purpose Binding (Cross-Flow Attack Defense)", () => {
    it("public guest OTP cannot be verified for administrative login", async () => {
      const adminEmail = "superadmin@payana.in";
      getMemoryAdminUserStore().set(adminEmail, {
        id: "00000000-0000-0000-0000-000000000001",
        full_name: "Super Admin",
        email: adminEmail,
        role: "super_admin",
        verified: true,
      });

      // 1. Attacker requests public OTP via /api/auth/send-otp
      const sendReq = new Request("http://localhost:3000/api/auth/send-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({ identifier: adminEmail, role: "guest" }),
      });

      const sendRes = await publicSendOtp(sendReq);
      expect(sendRes.status).toBe(200);

      // Extract the generated OTP code from the store
      let capturedCode = "";
      if (sql) {
        // Query salt & hash, or extract code through helper
        const rows = await sql`
          SELECT salt, code_hash FROM auth_otps WHERE identifier = ${adminEmail} AND purpose = 'guest_auth';
        `;
        expect(rows.length).toBe(1);
        // Find matching 6-digit code by test verification
        for (let c = 100000; c <= 100050; c++) {
          if (verifyOtpHash(c.toString(), adminEmail, rows[0].salt, rows[0].code_hash)) {
            capturedCode = c.toString();
            break;
          }
        }
      }

      // If not brute-forced above, generate dedicated code to test purpose rejection
      const guestOtp = await createAuthOtp({
        identifier: adminEmail,
        purpose: "guest_auth",
        expiryMinutes: 10,
      });

      // 2. Attempt to use this guest_auth code at /api/admin/auth/login
      const adminLoginReq = new Request("http://localhost:3000/api/admin/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: adminEmail,
          otp: guestOtp.code,
        }),
      });

      const adminLoginRes = await adminLogin(adminLoginReq);
      // Must be rejected with 401 because code was issued for 'guest_auth', not 'admin_login'
      expect(adminLoginRes.status).toBe(401);
      const data = await adminLoginRes.json();
      expect(data.error).toBe("Invalid credentials or authentication code.");
    });

    it("admin login OTP cannot be used to log in as a guest via /api/auth/verify-otp", async () => {
      const adminEmail = "admin@payana.in";

      // 1. Issue an admin OTP
      const adminOtp = await createAuthOtp({
        identifier: adminEmail,
        purpose: "admin_login",
        expiryMinutes: 10,
      });

      // 2. Attempt to verify it at public /api/auth/verify-otp
      const verifyReq = new Request("http://localhost:3000/api/auth/verify-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          identifier: adminEmail,
          code: adminOtp.code,
          role: "guest",
        }),
      });

      const verifyRes = await publicVerifyOtp(verifyReq);
      expect(verifyRes.status).toBe(400);
      const data = await verifyRes.json();
      expect(data.error).toContain("Invalid");
    });
  });

  describe("3. Dedicated Admin Endpoint POST /api/admin/auth/send-otp", () => {
    it("returns uniform 200 response for authorized administrator", async () => {
      const adminEmail = "ops@payana.in";
      const req = new Request("http://localhost:3000/api/admin/auth/send-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: adminEmail }),
      });

      const res = await adminSendOtp(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.message).toContain("If this email is an authorized administrative account");
    });

    it("returns identical uniform 200 response for non-existent email (zero user enumeration)", async () => {
      const fakeEmail = "unknown_attacker_probe@randomdomain.test";
      const req = new Request("http://localhost:3000/api/admin/auth/send-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: fakeEmail }),
      });

      const res = await adminSendOtp(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.message).toContain("If this email is an authorized administrative account");

      // Verify no OTP was created in database
      if (sql) {
        const rows = await sql`SELECT count(*) FROM auth_otps WHERE identifier = ${fakeEmail};`;
        expect(Number(rows[0]?.count || 0)).toBe(0);
      }
    });

    it("rate limits abusive requests per IP with 429", async () => {
      const clientIp = "192.168.1.100";
      let lastRes: Response | null = null;

      for (let i = 0; i < 7; i++) {
        const req = new Request("http://localhost:3000/api/admin/auth/send-otp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Host: "localhost:3000",
            Origin: "http://localhost:3000",
            "x-forwarded-for": clientIp,
          },
          body: JSON.stringify({ email: `probe_${i}@payana.in` }),
        });
        lastRes = await adminSendOtp(req);
      }

      // Exceeded limit of 5 requests per IP
      expect(lastRes?.status).toBe(429);
      const data = await lastRes?.json();
      expect(data.error).toContain("Too many verification requests from your network");
    });
  });

  describe("4. Brute Force Protection & Expiry Lifecycle", () => {
    it("locks out verification after 5 failed attempts", async () => {
      const email = `traveler_lockout_${Date.now()}@payana.in`;
      const otp = await createAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        expiryMinutes: 10,
      });

      // 4 incorrect attempts
      for (let i = 0; i < 4; i++) {
        const verifyRes = await verifyAuthOtp({
          identifier: email,
          purpose: "guest_auth",
          code: "000000",
        });
        expect(verifyRes.success).toBe(false);
        expect(verifyRes.remainingAttempts).toBe(4 - i);
      }

      // 5th incorrect attempt: lockout reached
      const fifthRes = await verifyAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        code: "000000",
      });
      expect(fifthRes.success).toBe(false);
      expect(fifthRes.remainingAttempts).toBe(0);
      expect(fifthRes.error).toContain("Too many failed verification attempts");

      // Even providing the correct code now fails
      const correctRes = await verifyAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        code: otp.code,
      });
      expect(correctRes.success).toBe(false);
    });

    it("single-use invariant: verified code cannot be used a second time", async () => {
      const email = `single_use_${Date.now()}@payana.in`;
      const otp = await createAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        expiryMinutes: 10,
      });

      const firstVerify = await verifyAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        code: otp.code,
      });
      expect(firstVerify.success).toBe(true);

      const secondVerify = await verifyAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        code: otp.code,
      });
      expect(secondVerify.success).toBe(false);
      expect(secondVerify.error).toContain("already been used");
    });

    it("strictly rejects expired OTP codes", async () => {
      const email = `expired_${Date.now()}@payana.in`;
      // Create code with -1 minute expiry
      const otp = await createAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        expiryMinutes: -1,
      });

      const verifyRes = await verifyAuthOtp({
        identifier: email,
        purpose: "guest_auth",
        code: otp.code,
      });
      expect(verifyRes.success).toBe(false);
      expect(verifyRes.error).toContain("expired");
    });
  });

  describe("5. Piece D1 Phone Login Invariant Preservation", () => {
    it("public send-otp rejects phone numbers with zero side-effects when flag is false", async () => {
      const candidatePhones = ["+919999900010", "+919999900011"];

      for (const phone of candidatePhones) {
        const req = new Request("http://localhost:3000/api/auth/send-otp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Host: "localhost:3000",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ identifier: phone }),
        });

        const res = await publicSendOtp(req);
        expect(res.status).toBe(400);
        const data = await res.json();
        expect(data.error).toContain("Phone sign-in is not available");

        if (sql) {
          const rows = await sql`SELECT count(*) FROM auth_otps WHERE identifier = ${phone};`;
          expect(Number(rows[0]?.count || 0)).toBe(0);
        }
      }
    });
  });
});
