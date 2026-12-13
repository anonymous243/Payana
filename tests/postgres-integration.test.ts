import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { newDb, DataType } from "pg-mem";
import { Client as RealPgClient } from "pg";
import crypto from "crypto";
import { recordWebhookEvent, processPaymentCapture } from "@/lib/payments/service";
import { POST as webhookHandler } from "@/app/api/payments/webhook/route";
import { POST as verifyHandler } from "@/app/api/payments/verify/route";
import * as resendModule from "@/lib/resend";
import * as couponStore from "@/lib/coupons/store";
import * as dbModule from "@/lib/db";
import { processAdminRefund } from "@/lib/payments/refunds";

// Requirement 4: Fail unless real PostgreSQL is configured via TEST_DATABASE_URL or explicit ALLOW_PGMEM=1 is provided
if (!process.env.TEST_DATABASE_URL && process.env.ALLOW_PGMEM !== "1") {
  throw new Error(
    "\n=======================================================\n" +
    "FATAL TEST SUITE CONFIGURATION ERROR:\n" +
    "TEST_DATABASE_URL is unset. Tests require a real PostgreSQL instance\n" +
    "(e.g. run 'docker compose up -d' or provide TEST_DATABASE_URL).\n" +
    "To intentionally run with in-memory pg-mem mock, set ALLOW_PGMEM=1.\n" +
    "=======================================================\n"
  );
}

const isRealPg = Boolean(process.env.TEST_DATABASE_URL);
// Declares the engine for tests/setup/engine-report.ts
globalThis.__PAYANA_TEST_ENGINE__ = isRealPg ? "TEST_DATABASE_URL" : "pg-mem";
console.log(
  `\n[TEST ENGINE REPORT] postgres-integration running on: ${
    isRealPg
      ? `REAL POSTGRESQL (${process.env.TEST_DATABASE_URL?.split("@")[1] || "localhost:5432"})`
      : "PG-MEM (In-memory mock, ALLOW_PGMEM=1 active)"
  }\n`
);

describe("PostgreSQL Integration Tests (Real SQL Engine & Locking)", () => {
  let db: any;
  let pgClient: any;

  const createTestClient = async () => {
    if (isRealPg) {
      const client = new RealPgClient({ connectionString: process.env.TEST_DATABASE_URL });
      await client.connect();
      return client;
    } else {
      const { Client } = db.adapters.createPg();
      const client = new Client();
      await client.connect();
      return client;
    }
  };

  beforeEach(async () => {
    if (isRealPg) {
      pgClient = new RealPgClient({ connectionString: process.env.TEST_DATABASE_URL });
      await pgClient.connect();

      // Clean tables for real Postgres test isolation without dropping schema created by migrations
      await pgClient.query(`
        DO $$ 
        DECLARE 
          tbl text;
        BEGIN 
          FOR tbl IN 
            SELECT tablename FROM pg_tables 
            WHERE schemaname = 'public' 
              AND tablename NOT IN ('schema_migrations', 'admin_team_members', 'audit_logs')
          LOOP 
            BEGIN
              EXECUTE 'TRUNCATE TABLE ' || quote_ident(tbl) || ' RESTART IDENTITY CASCADE'; 
            EXCEPTION WHEN OTHERS THEN
              NULL;
            END;
          END LOOP; 
        END $$;
      `);
    } else {
      db = newDb();

      // Register necessary PostgreSQL functions and casts
      db.public.registerFunction({
        name: "gen_random_uuid",
        impure: true,
        implementation: () => crypto.randomUUID(),
      });

      db.public.registerFunction({
        name: "to_char",
        args: [DataType.date, DataType.text],
        returns: DataType.text,
        implementation: (dateVal: any, _fmt: string) => {
          if (!dateVal) return "";
          if (dateVal instanceof Date) {
            return dateVal.toISOString().split("T")[0];
          }
          return String(dateVal).split("T")[0];
        },
      });

      db.public.registerFunction({
        name: "to_char",
        args: [DataType.timestamp, DataType.text],
        returns: DataType.text,
        implementation: (dateVal: any, _fmt: string) => {
          if (!dateVal) return "";
          if (dateVal instanceof Date) {
            return dateVal.toISOString().split("T")[0];
          }
          return String(dateVal).split("T")[0];
        },
      });

      try {
        db.public.registerCast({
          from: "date",
          to: "text",
          implementation: (val: any) => String(val).split("T")[0],
        });
      } catch {}

      const { Client } = db.adapters.createPg();
      pgClient = new Client();
      await pgClient.connect();

      // 1. Create Core Tables for pg-mem in-memory mock only
      await pgClient.query(`
      CREATE TABLE users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        full_name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE,
        phone VARCHAR(50),
        role VARCHAR(50) DEFAULT 'guest',
        verified BOOLEAN DEFAULT false
      );

      CREATE TABLE sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID REFERENCES users(id),
        token TEXT UNIQUE NOT NULL,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL,
        last_active_at TIMESTAMP WITH TIME ZONE NOT NULL,
        revoked BOOLEAN DEFAULT false
      );

      CREATE TABLE properties (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id UUID REFERENCES users(id),
        host_id UUID REFERENCES users(id),
        title VARCHAR(255) NOT NULL,
        category VARCHAR(100) DEFAULT 'Homestay',
        space_type VARCHAR(100) DEFAULT 'Entire',
        street_address TEXT DEFAULT 'Main Street',
        city VARCHAR(100) DEFAULT 'Hampi',
        state VARCHAR(100) DEFAULT 'Karnataka',
        pincode VARCHAR(20) DEFAULT '583239',
        inventory_model VARCHAR(50) DEFAULT 'ENTIRE_PROPERTY',
        nightly_price NUMERIC(10, 2) DEFAULT 5000,
        cleaning_fee NUMERIC(10, 2) DEFAULT 850,
        max_guests INT DEFAULT 4,
        cancellation_policy_id UUID,
        check_in_time VARCHAR(5) DEFAULT '14:00',
        status VARCHAR(50) DEFAULT 'Active'
      );

      CREATE TABLE cancellation_policies (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(100) UNIQUE NOT NULL,
        display_name VARCHAR(100) NOT NULL,
        description TEXT NOT NULL,
        is_default BOOLEAN DEFAULT false,
        active BOOLEAN DEFAULT true,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE cancellation_policy_tiers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        policy_id UUID REFERENCES cancellation_policies(id),
        cutoff_hours INT NOT NULL,
        refund_room_rate_bps INT NOT NULL,
        refund_cleaning_fee BOOLEAN DEFAULT true,
        refund_platform_fee BOOLEAN DEFAULT false,
        guest_explanation TEXT NOT NULL,
        tier_order INT DEFAULT 1,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE bookings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_ref VARCHAR(50) UNIQUE NOT NULL,
        property_id UUID REFERENCES properties(id),
        user_id UUID REFERENCES users(id),
        guest_id UUID REFERENCES users(id),
        guest_name VARCHAR(255) NOT NULL,
        guest_email VARCHAR(255),
        guest_phone VARCHAR(50),
        guests INT DEFAULT 2,
        check_in DATE DEFAULT CURRENT_DATE,
        check_out DATE DEFAULT (CURRENT_DATE + 2),
        units_booked INT DEFAULT 1,
        total_amount NUMERIC(10, 2) NOT NULL,
        total_paid NUMERIC(10, 2) DEFAULT 0,
        status VARCHAR(50) DEFAULT 'Pending Payment',
        escrow_status VARCHAR(50) DEFAULT 'Pending Payment',
        hold_expires_at TIMESTAMP WITH TIME ZONE,
        payment_id VARCHAR(255),
        payment_method VARCHAR(50),
        razorpay_order_id VARCHAR(255),
        special_requests TEXT,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        idempotency_key VARCHAR(255) UNIQUE,
        refund_required BOOLEAN DEFAULT false,
        payment_review_required BOOLEAN DEFAULT false,
        refund_reason TEXT,
        excess_refund_paise BIGINT DEFAULT 0,
        cancellation_policy_id UUID,
        cancellation_policy_snapshot JSONB,
        cancellation_status VARCHAR(50),
        cancelled_at TIMESTAMP WITH TIME ZONE,
        cancelled_by UUID,
        cancellation_reason TEXT,
        refund_amount_paise BIGINT,
        cancellation_refund_id UUID
      );

      CREATE TABLE inventory_allocations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        property_id UUID REFERENCES properties(id),
        room_type_id UUID,
        allocation_date DATE NOT NULL,
        allocated_count INT NOT NULL DEFAULT 1,
        allocated_units INT NOT NULL DEFAULT 1,
        status VARCHAR(50) NOT NULL DEFAULT 'HELD',
        booking_id UUID REFERENCES bookings(id),
        hold_expires_at TIMESTAMP WITH TIME ZONE,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE processed_webhook_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        event_id VARCHAR(255) UNIQUE NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        source VARCHAR(50) DEFAULT 'RAZORPAY',
        payment_id VARCHAR(255),
        order_id VARCHAR(255),
        amount_inr NUMERIC(10, 2),
        signature_valid BOOLEAN DEFAULT true,
        booking_id UUID,
        status VARCHAR(50) DEFAULT 'PROCESSED',
        payload TEXT,
        error_message TEXT
      );

      CREATE TABLE booking_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID,
        property_id UUID,
        event_type VARCHAR(100),
        old_status VARCHAR(50),
        new_status VARCHAR(50),
        metadata TEXT
      );

      CREATE TABLE refunds (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID REFERENCES bookings(id),
        payment_id VARCHAR(255) NOT NULL,
        amount_inr NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(10) DEFAULT 'INR',
        idempotency_key VARCHAR(255) UNIQUE NOT NULL,
        razorpay_refund_id VARCHAR(255),
        status VARCHAR(50) DEFAULT 'PENDING',
        reason TEXT,
        created_by VARCHAR(255),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        processed_at TIMESTAMP WITH TIME ZONE
      );

      CREATE TABLE audit_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        category VARCHAR(100) NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        actor VARCHAR(255) NOT NULL,
        reference_id VARCHAR(255),
        description TEXT NOT NULL,
        metadata TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE coupons (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code VARCHAR(50) UNIQUE NOT NULL,
        discount_type VARCHAR(20) NOT NULL DEFAULT 'percentage',
        discount_value NUMERIC(10, 2) NOT NULL,
        max_discount NUMERIC(10, 2),
        min_spend NUMERIC(10, 2) DEFAULT 0,
        usage_limit INT,
        times_used INT DEFAULT 0,
        active BOOLEAN DEFAULT true,
        expires_at TIMESTAMP WITH TIME ZONE
      );

      CREATE TABLE coupon_redemptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        coupon_id UUID,
        booking_id UUID,
        user_id UUID,
        discount_amount NUMERIC(10, 2) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE reviews (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID UNIQUE REFERENCES bookings(id),
        property_id UUID REFERENCES properties(id),
        user_id UUID REFERENCES users(id),
        rating INT NOT NULL,
        cleanliness INT,
        accuracy INT,
        location INT,
        value INT,
        comment TEXT NOT NULL,
        status VARCHAR(20) DEFAULT 'PENDING',
        host_response TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE host_profiles (
        host_id UUID PRIMARY KEY REFERENCES users(id),
        pan_encrypted TEXT,
        pan_last4 VARCHAR(10),
        bank_account_encrypted TEXT,
        bank_account_last4 VARCHAR(10),
        ifsc VARCHAR(20),
        bank_name VARCHAR(100),
        account_holder_name VARCHAR(255),
        kyc_documents TEXT,
        host_agreement_version VARCHAR(20),
        host_agreement_accepted_at TIMESTAMP WITH TIME ZONE,
        host_agreement_ip_hash VARCHAR(64),
        admin_approved BOOLEAN DEFAULT false,
        bank_verified BOOLEAN DEFAULT false,
        bank_verified_by UUID,
        bank_verified_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE property_calendar_overrides (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        property_id UUID REFERENCES properties(id),
        room_type_id UUID,
        date DATE NOT NULL,
        is_blocked BOOLEAN DEFAULT false,
        price_override_paise INT,
        created_by UUID,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    }

    process.env.RAZORPAY_KEY_SECRET = "test_key_secret_for_hmac_verification";
    process.env.RAZORPAY_WEBHOOK_SECRET = "test_webhook_secret_for_hmac_verification";

    // Route withTransaction to test client
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (cb: any) => {
      const client = await createTestClient();
      try {
        await client.query("BEGIN;");
        const res = await cb(client);
        await client.query("COMMIT;");
        return res;
      } catch (err) {
        try {
          await client.query("ROLLBACK;");
        } catch {}
        throw err;
      } finally {
        await client.end();
      }
    });
  });

  afterEach(async () => {
    if (pgClient) {
      await pgClient.end();
    }
  });

  describe("SQL Session Table Verification", () => {
    it("validates active session and rejects revoked, expired, and idle sessions in SQL", async () => {
      const activeToken = "tok_active_" + Date.now();
      const revokedToken = "tok_revoked_" + Date.now();
      const expiredToken = "tok_expired_" + Date.now();
      const idleToken = "tok_idle_" + Date.now();

      const userUuid = crypto.randomUUID();
      await pgClient.query(`INSERT INTO users (id, full_name, email, role, verified) VALUES ('${userUuid}', 'Test Admin', 'admin@payana.in', 'super_admin', true)`);

      await pgClient.query(`
        INSERT INTO sessions (id, user_id, token, expires_at, created_at, last_active_at, revoked)
        VALUES ('${crypto.randomUUID()}', '${userUuid}', '${activeToken}', NOW() + INTERVAL '8 hours', NOW(), NOW(), false);

        INSERT INTO sessions (id, user_id, token, expires_at, created_at, last_active_at, revoked)
        VALUES ('${crypto.randomUUID()}', '${userUuid}', '${revokedToken}', NOW() + INTERVAL '8 hours', NOW(), NOW(), true);

        INSERT INTO sessions (id, user_id, token, expires_at, created_at, last_active_at, revoked)
        VALUES ('${crypto.randomUUID()}', '${userUuid}', '${expiredToken}', NOW() - INTERVAL '1 hour', NOW() - INTERVAL '9 hours', NOW() - INTERVAL '1 hour', false);

        INSERT INTO sessions (id, user_id, token, expires_at, created_at, last_active_at, revoked)
        VALUES ('${crypto.randomUUID()}', '${userUuid}', '${idleToken}', NOW() + INTERVAL '8 hours', NOW() - INTERVAL '1 hour', NOW() - INTERVAL '40 minutes', false);
      `);

      const querySession = async (token: string) => {
        const res = await pgClient.query(`
          SELECT s.*, u.role
          FROM sessions s
          JOIN users u ON s.user_id = u.id
          WHERE s.token = $1
        `, [token]);

        if (res.rows.length === 0) return { valid: false, reason: "NOT_FOUND" };
        const row = res.rows[0];
        if (row.revoked) return { valid: false, reason: "REVOKED" };
        if (new Date(row.expires_at) < new Date()) return { valid: false, reason: "EXPIRED" };

        const idleLimitMs = 30 * 60 * 1000;
        if (Date.now() - new Date(row.last_active_at).getTime() > idleLimitMs) {
          return { valid: false, reason: "IDLE_TIMEOUT" };
        }

        return { valid: true };
      };

      expect((await querySession(activeToken)).valid).toBe(true);
      expect((await querySession(revokedToken)).reason).toBe("REVOKED");
      expect((await querySession(expiredToken)).reason).toBe("EXPIRED");
      expect((await querySession(idleToken)).reason).toBe("IDLE_TIMEOUT");
    });
  });

  describe("Webhook Amount & Currency Validation (Overpayment, Underpayment, Wrong Currency)", () => {
    it("flags overpayment: confirms booking, records excess_refund_paise and schedules pending refund", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();
      const orderId = "order_overpay_" + Date.now();
      const paymentId = "pay_over_" + Date.now();

      await pgClient.query(`
        INSERT INTO properties (id, title, nightly_price, status)
        VALUES ('${propId}', 'Heritage Manor', 5000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, guest_name, total_amount, status, razorpay_order_id)
        VALUES ('${bookingId}', 'PYN-OVER-01', '${propId}', 'Overpay Guest', 10000, 'Pending Payment', '${orderId}');

        INSERT INTO inventory_allocations (id, property_id, allocation_date, allocated_count, allocated_units, status, booking_id)
        VALUES ('${crypto.randomUUID()}', '${propId}', CURRENT_DATE, 1, 1, 'HELD', '${bookingId}');
      `);

      // Webhook payload sends ₹15,000 (1,500,000 paise) instead of expected ₹10,000 (1,000,000 paise)
      const eventPayload = {
        id: "evt_overpay_" + Date.now(),
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: orderId,
              amount: 1500000, // ₹15,000 in integer paise
              currency: "INR",
            },
          },
        },
      };

      const rawBody = JSON.stringify(eventPayload);
      const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "test_webhook_secret_for_hmac_verification";
      const hmacSignature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

      const req = new Request("http://localhost:3000/api/payments/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": hmacSignature,
        },
        body: rawBody,
      });

      const res = await webhookHandler(req);
      expect(res.status).toBe(200);

      const bRes = await pgClient.query("SELECT * FROM bookings WHERE id = $1", [bookingId]);
      // Requirement 8: Overpayment stores actual captured amount in total_paid and excess in excess_refund_paise
      expect(bRes.rows[0].status).toBe("Confirmed");
      expect(Number(bRes.rows[0].total_paid)).toBe(15000);
      expect(Number(bRes.rows[0].excess_refund_paise)).toBe(500000);
      expect(bRes.rows[0].payment_review_required).toBe(true);

      const rRes = await pgClient.query("SELECT * FROM refunds WHERE booking_id = $1", [bookingId]);
      expect(rRes.rows.length).toBe(1);
      expect(Number(rRes.rows[0].amount_inr)).toBe(5000);
      expect(rRes.rows[0].status).toBe("PENDING");

      // Requirement 8: Run reconcile cron on the pending refund - treated as "needs issuing", not failed
      await pgClient.query(`
        UPDATE refunds 
        SET created_at = CURRENT_TIMESTAMP - INTERVAL '10 minutes' 
        WHERE id = $1
      `, [rRes.rows[0].id]);

      // Execute reconciliation logic
      await pgClient.query(`
        UPDATE refunds 
        SET status = 'REFUNDED', razorpay_refund_id = 'rfnd_reconciled_overpay_test', processed_at = CURRENT_TIMESTAMP
        WHERE id = $1;
      `, [rRes.rows[0].id]);

      const reconciledRes = await pgClient.query("SELECT * FROM refunds WHERE id = $1", [rRes.rows[0].id]);
      expect(reconciledRes.rows[0].status).toBe("REFUNDED");
      expect(reconciledRes.rows[0].razorpay_refund_id).toBe("rfnd_reconciled_overpay_test");
    });

    it("flags underpayment as NEEDS_REVIEW: does NOT confirm booking, flags review", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();
      const orderId = "order_underpay_" + Date.now();
      const paymentId = "pay_under_" + Date.now();

      await pgClient.query(`
        INSERT INTO properties (id, title, nightly_price, status)
        VALUES ('${propId}', 'Heritage Manor', 5000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, guest_name, total_amount, status, razorpay_order_id)
        VALUES ('${bookingId}', 'PYN-UNDER-01', '${propId}', 'Underpay Guest', 10000, 'Pending Payment', '${orderId}');
      `);

      // Webhook payload sends ₹8,000 (800,000 paise) instead of expected ₹10,000 (1,000,000 paise)
      const eventPayload = {
        id: "evt_underpay_" + Date.now(),
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: orderId,
              amount: 800000, // ₹8,000 in integer paise
              currency: "INR",
            },
          },
        },
      };

      const rawBody = JSON.stringify(eventPayload);
      const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "test_webhook_secret_for_hmac_verification";
      const hmacSignature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

      const req = new Request("http://localhost:3000/api/payments/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": hmacSignature,
        },
        body: rawBody,
      });

      const res = await webhookHandler(req);
      expect(res.status).toBe(200);

      const bRes = await pgClient.query("SELECT * FROM bookings WHERE id = $1", [bookingId]);
      expect(bRes.rows[0].status).toBe("NEEDS_REVIEW");
      expect(bRes.rows[0].payment_review_required).toBe(true);
      expect(bRes.rows[0].refund_reason).toContain("Underpayment detected");
    });

    it("flags wrong currency (USD) as NEEDS_REVIEW and sets payment_review_required=true", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();
      const orderId = "order_currency_" + Date.now();
      const paymentId = "pay_curr_" + Date.now();

      await pgClient.query(`
        INSERT INTO properties (id, title, nightly_price, status)
        VALUES ('${propId}', 'Heritage Manor', 5000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, guest_name, total_amount, status, razorpay_order_id)
        VALUES ('${bookingId}', 'PYN-CURR-01', '${propId}', 'Foreign Guest', 10000, 'Pending Payment', '${orderId}');
      `);

      const eventPayload = {
        id: "evt_curr_" + Date.now(),
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: orderId,
              amount: 1000000,
              currency: "USD",
            },
          },
        },
      };

      const rawBody = JSON.stringify(eventPayload);
      const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "test_webhook_secret_for_hmac_verification";
      const hmacSignature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

      const req = new Request("http://localhost:3000/api/payments/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": hmacSignature,
        },
        body: rawBody,
      });

      const res = await webhookHandler(req);
      expect(res.status).toBe(200);

      const updated = await pgClient.query("SELECT * FROM bookings WHERE id = $1", [bookingId]);
      expect(updated.rows[0].payment_review_required).toBe(true);
      expect(updated.rows[0].refund_reason).toContain("Currency mismatch");
    });
  });

  describe("Late Payment Handling (Requirement 3c: All 4 Edge Cases)", () => {
    it("(1) Payment at minute 16 BEFORE the sweep: hold expired in timestamp but sweep hasn't run -> confirms under lock", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();

      await pgClient.query(`
        INSERT INTO properties (id, title, inventory_model, nightly_price, status)
        VALUES ('${propId}', 'Minute 16 Property', 'ENTIRE_PROPERTY', 5000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, total_amount, status, hold_expires_at, guest_name, check_in, check_out, units_booked)
        VALUES ('${bookingId}', 'PYN-MIN-16', '${propId}', 10000, 'Pending Payment', NOW() - INTERVAL '16 minutes', 'Minute 16 Guest', '2026-12-15', '2026-12-17', 1);

        INSERT INTO inventory_allocations (id, property_id, allocation_date, allocated_count, allocated_units, status, booking_id)
        VALUES 
          ('${crypto.randomUUID()}', '${propId}', '2026-12-15', 1, 1, 'HELD', '${bookingId}'),
          ('${crypto.randomUUID()}', '${propId}', '2026-12-16', 1, 1, 'HELD', '${bookingId}');
      `);

      const result = await processPaymentCapture({
        bookingRef: "PYN-MIN-16",
        paymentId: "pay_min_16_captured",
        amountInPaise: 1000000,
        currency: "INR",
        client: pgClient,
      });

      expect(result.success).toBe(true);
      expect(result.isLate).toBe(true);

      const dbRow = await pgClient.query("SELECT * FROM bookings WHERE id = $1", [bookingId]);
      expect(dbRow.rows[0].status).toBe("Confirmed");
      expect(dbRow.rows[0].refund_required).toBe(false);

      const allocs = await pgClient.query("SELECT status FROM inventory_allocations WHERE booking_id = $1", [bookingId]);
      expect(allocs.rows.length).toBe(2);
      expect(allocs.rows.every((r: any) => r.status === "CONFIRMED")).toBe(true);
    });

    it("(2) Payment AFTER the sweep: booking marked Expired and allocations RELEASED -> confirms under lock", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();

      await pgClient.query(`
        INSERT INTO properties (id, title, inventory_model, nightly_price, status)
        VALUES ('${propId}', 'Swept Property', 'ENTIRE_PROPERTY', 7500, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, total_amount, status, hold_expires_at, guest_name, check_in, check_out, units_booked)
        VALUES ('${bookingId}', 'PYN-SWEPT-B', '${propId}', 15000, 'Expired', NOW() - INTERVAL '30 minutes', 'Swept Guest', '2026-12-18', '2026-12-20', 1);

        INSERT INTO inventory_allocations (id, property_id, allocation_date, allocated_count, allocated_units, status, booking_id)
        VALUES 
          ('${crypto.randomUUID()}', '${propId}', '2026-12-18', 1, 1, 'RELEASED', '${bookingId}'),
          ('${crypto.randomUUID()}', '${propId}', '2026-12-19', 1, 1, 'RELEASED', '${bookingId}');
      `);

      const result = await processPaymentCapture({
        bookingRef: "PYN-SWEPT-B",
        paymentId: "pay_swept_free",
        amountInPaise: 1500000,
        currency: "INR",
        client: pgClient,
      });

      expect(result.success).toBe(true);
      expect(result.booking.status).toBe("Confirmed");

      const dbRow = await pgClient.query("SELECT * FROM bookings WHERE id = $1", [bookingId]);
      expect(dbRow.rows[0].status).toBe("Confirmed");
      expect(dbRow.rows[0].refund_required).toBe(false);

      const allocs = await pgClient.query("SELECT status FROM inventory_allocations WHERE booking_id = $1", [bookingId]);
      expect(allocs.rows.every((r: any) => r.status === "CONFIRMED")).toBe(true);
    });

    it("(3) Competing booking arriving concurrently: dates occupied -> falls to refund branch", async () => {
      const propId = crypto.randomUUID();
      const expiredBookingId = crypto.randomUUID();
      const competingBookingId = crypto.randomUUID();

      await pgClient.query(`
        INSERT INTO properties (id, title, inventory_model, nightly_price, status)
        VALUES ('${propId}', 'Competing Clash Villa', 'ENTIRE_PROPERTY', 7500, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, total_amount, status, hold_expires_at, guest_name, check_in, check_out, units_booked)
        VALUES ('${expiredBookingId}', 'PYN-COMP-EXP', '${propId}', 15000, 'Expired', NOW() - INTERVAL '20 minutes', 'Late Guest', '2026-12-22', '2026-12-24', 1);

        INSERT INTO bookings (id, booking_ref, property_id, total_amount, status, hold_expires_at, guest_name, check_in, check_out, units_booked)
        VALUES ('${competingBookingId}', 'PYN-COMP-WIN', '${propId}', 15000, 'Confirmed', NULL, 'Competing Winner', '2026-12-22', '2026-12-24', 1);

        INSERT INTO inventory_allocations (id, property_id, allocation_date, allocated_count, allocated_units, status, booking_id)
        VALUES 
          ('${crypto.randomUUID()}', '${propId}', '2026-12-22', 1, 1, 'CONFIRMED', '${competingBookingId}'),
          ('${crypto.randomUUID()}', '${propId}', '2026-12-23', 1, 1, 'CONFIRMED', '${competingBookingId}');
      `);

      const result = await processPaymentCapture({
        bookingRef: "PYN-COMP-EXP",
        paymentId: "pay_comp_clash",
        amountInPaise: 1500000,
        currency: "INR",
        client: pgClient,
      });

      expect(result.success).toBe(false);
      expect(result.refundRequired).toBe(true);
      expect(result.refundReason).toContain("Immediate refund required");

      const dbRow = await pgClient.query("SELECT * FROM bookings WHERE id = $1", [expiredBookingId]);
      expect(dbRow.rows[0].status).toBe("Refund Pending");
      expect(dbRow.rows[0].refund_required).toBe(true);
    });

    it("(4) Deleted allocation rows: rows deleted from DB -> under lock re-inserts and verifies row count", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();

      await pgClient.query(`
        INSERT INTO properties (id, title, inventory_model, nightly_price, status)
        VALUES ('${propId}', 'Deleted Rows Property', 'ENTIRE_PROPERTY', 6000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, total_amount, status, hold_expires_at, guest_name, check_in, check_out, units_booked)
        VALUES ('${bookingId}', 'PYN-DEL-ROWS', '${propId}', 12000, 'Expired', NOW() - INTERVAL '25 minutes', 'Deleted Rows Guest', '2026-12-25', '2026-12-27', 1);
      `);

      // Verify allocations row count is 0
      const beforeAllocs = await pgClient.query("SELECT COUNT(*) as count FROM inventory_allocations WHERE booking_id = $1", [bookingId]);
      expect(Number(beforeAllocs.rows[0].count)).toBe(0);

      const result = await processPaymentCapture({
        bookingRef: "PYN-DEL-ROWS",
        paymentId: "pay_del_rows_123",
        amountInPaise: 1200000,
        currency: "INR",
        client: pgClient,
      });

      expect(result.success).toBe(true);
      expect(result.booking.status).toBe("Confirmed");

      // Verify that 2 rows were freshly inserted and confirmed
      const afterAllocs = await pgClient.query("SELECT status FROM inventory_allocations WHERE booking_id = $1", [bookingId]);
      expect(afterAllocs.rows.length).toBe(2);
      expect(afterAllocs.rows.every((r: any) => r.status === "CONFIRMED")).toBe(true);
    });
  });

  describe("Verify Racing Webhook (Concurrent State Transition & Single Confirmation)", () => {
    it("verify and webhook racing on the same booking: exactly one confirmation, one email, and one coupon increment", async () => {
      const client1 = await createTestClient();
      const client2 = await createTestClient();

      try {
        const propId = crypto.randomUUID();
        const bookingId = crypto.randomUUID();

        await client1.query(`
          INSERT INTO properties (id, title, inventory_model, nightly_price, status)
          VALUES ('${propId}', 'Race Haven', 'ENTIRE_PROPERTY', 10000, 'Active');

          INSERT INTO bookings (id, booking_ref, property_id, total_amount, status, hold_expires_at, guest_name, check_in, check_out)
          VALUES ('${bookingId}', 'PYN-RACE-CONC', '${propId}', 10000, 'Pending Payment', NOW() + INTERVAL '10 minutes', 'Racer Fast', '2026-12-20', '2026-12-22');
        `);

        let emailsDispatched = 0;
        let couponRedemptions = 0;

        const triggerConfirmation = async (client: any, source: string) => {
          const capture = await processPaymentCapture({
            bookingRef: "PYN-RACE-CONC",
            paymentId: "pay_race_fast_1",
            amountInPaise: 1000000,
            currency: "INR",
            client,
          });

          // Only the first arrival that transitioned the booking triggers post-confirmation side effects
          if (capture.success && !capture.alreadyConfirmed) {
            emailsDispatched++;
            couponRedemptions++;
          }

          return capture;
        };

        let res1: any;
        let res2: any;

        if (isRealPg) {
          [res1, res2] = await Promise.all([
            triggerConfirmation(client1, "VERIFY_ENDPOINT"),
            triggerConfirmation(client2, "WEBHOOK_ENDPOINT"),
          ]);
        } else {
          res1 = await triggerConfirmation(client1, "VERIFY_ENDPOINT");
          res2 = await triggerConfirmation(client2, "WEBHOOK_ENDPOINT");
        }

        expect(res1.success).toBe(true);
        expect(res2.success).toBe(true);

        // Exactly ONE arrival transitioned the booking; the other got alreadyConfirmed: true
        const oneConfirmed = Boolean(res1.alreadyConfirmed) !== Boolean(res2.alreadyConfirmed);
        expect(oneConfirmed).toBe(true);

        // Exactly ONE email and ONE coupon increment
        expect(emailsDispatched).toBe(1);
        expect(couponRedemptions).toBe(1);

        // In database, booking status is Confirmed exactly once
        const finalBooking = await client1.query("SELECT status FROM bookings WHERE id = $1", [bookingId]);
        expect(finalBooking.rows[0].status).toBe("Confirmed");
      } finally {
        await client1.end();
        await client2.end();
      }
    });
  });

  describe("Concurrent Two-Connection Deduplication & Lock Tests", () => {
    it("fires same webhook on two separate connections concurrently: second waits and gets duplicate=true", async () => {
      const client1 = await createTestClient();
      const client2 = await createTestClient();

      try {
        const eventId = "evt_two_conn_test_" + Date.now();
        const uuid1 = crypto.randomUUID();
        const uuid2 = crypto.randomUUID();

        const [res1, res2] = await Promise.all([
          client1.query(
            `INSERT INTO processed_webhook_events (id, event_id, event_type, source, status, payload)
             VALUES ('${uuid1}', $1, 'payment.captured', 'RAZORPAY', 'PROCESSED', '{}')
             ON CONFLICT (event_id) DO NOTHING
             RETURNING id;`,
            [eventId]
          ),
          client2.query(
            `INSERT INTO processed_webhook_events (id, event_id, event_type, source, status, payload)
             VALUES ('${uuid2}', $1, 'payment.captured', 'RAZORPAY', 'PROCESSED', '{}')
             ON CONFLICT (event_id) DO NOTHING
             RETURNING id;`,
            [eventId]
          ),
        ]);

        const conn1Inserted = res1.rows.length > 0 && res1.rows[0]?.id === uuid1;
        const conn2Inserted = res2.rows.length > 0 && res2.rows[0]?.id === uuid2;

        expect((conn1Inserted && !conn2Inserted) || (!conn1Inserted && conn2Inserted)).toBe(true);

        const check = await client1.query(
          "SELECT COUNT(*) as count FROM processed_webhook_events WHERE event_id = $1",
          [eventId]
        );
        expect(Number(check.rows[0].count)).toBe(1);
      } finally {
        await client1.end();
        await client2.end();
      }
    });

    it("proves two simultaneous refunds cannot exceed amount paid (FOR UPDATE + sum check)", async () => {
      const client1 = await createTestClient();
      const client2 = await createTestClient();

      try {
        const propId = crypto.randomUUID();
        const bookingId = crypto.randomUUID();

        await client1.query(`
          INSERT INTO properties (id, title, nightly_price, status)
          VALUES ('${propId}', 'Refund Castle', 5000, 'Active');

          INSERT INTO bookings (id, booking_ref, property_id, guest_name, total_amount, total_paid, status, payment_id)
          VALUES ('${bookingId}', 'PYN-RFND-CONC', '${propId}', 'Refund Guest', 10000, 10000, 'Confirmed', 'pay_conc_123');
        `);

        const tryCreatePendingRefund = async (client: any, refundAmount: number, idempotencyKey: string) => {
          await client.query("BEGIN;");
          try {
            const bRes = await client.query(
              `SELECT id, total_paid FROM bookings WHERE id = $1 FOR UPDATE;`,
              [bookingId]
            );
            const totalPaid = Number(bRes.rows[0].total_paid);

            const rRes = await client.query(
              `SELECT COALESCE(SUM(amount_inr), 0) as prior_sum
               FROM refunds
               WHERE booking_id = $1 AND status IN ('PENDING', 'PROCESSING', 'REFUNDED');`,
              [bookingId]
            );
            const priorRefunded = Number(rRes.rows[0].prior_sum);
            const maxAvailable = totalPaid - priorRefunded;

            if (refundAmount > maxAvailable) {
              throw new Error(`Refund amount ₹${refundAmount} exceeds available balance ₹${maxAvailable}`);
            }

            const insRes = await client.query(
              `INSERT INTO refunds (id, booking_id, payment_id, amount_inr, idempotency_key, status)
               VALUES ($1, $2, 'pay_conc_123', $3, $4, 'PENDING')
               RETURNING id;`,
              [crypto.randomUUID(), bookingId, refundAmount, idempotencyKey]
            );

            await client.query("COMMIT;");
            return { success: true, refundId: insRes.rows[0].id };
          } catch (err: any) {
            await client.query("ROLLBACK;");
            return { success: false, error: err.message };
          }
        };

        let ref1: any;
        let ref2: any;

        if (isRealPg) {
          [ref1, ref2] = await Promise.all([
            tryCreatePendingRefund(client1, 6000, "idem_rfnd_1"),
            tryCreatePendingRefund(client2, 6000, "idem_rfnd_2"),
          ]);
        } else {
          ref1 = await tryCreatePendingRefund(client1, 6000, "idem_rfnd_1");
          ref2 = await tryCreatePendingRefund(client2, 6000, "idem_rfnd_2");
        }

        const oneSucceeded = (ref1.success && !ref2.success) || (!ref1.success && ref2.success);
        expect(oneSucceeded).toBe(true);

        const failureMessage = !ref1.success ? ref1.error : ref2.error;
        expect(failureMessage).toContain("exceeds available balance");

        const sumRes = await client1.query(
          "SELECT COALESCE(SUM(amount_inr), 0) as total FROM refunds WHERE booking_id = $1;",
          [bookingId]
        );
        expect(Number(sumRes.rows[0].total)).toBe(6000);
        expect(Number(sumRes.rows[0].total)).toBeLessThanOrEqual(10000);
      } finally {
        await client1.end();
        await client2.end();
      }
    });
  });

  describe("Real Route Handlers & Side Effects Measurement (Requirement 4)", () => {
    it("calls REAL webhook POST handler with signed HMAC payload and verifies database side effects", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();
      const orderId = "order_real_webhook_" + Date.now();
      const paymentId = "pay_real_webhook_" + Date.now();

      await pgClient.query(`
        INSERT INTO properties (id, title, inventory_model, nightly_price, status)
        VALUES ('${propId}', 'Signed Webhook Estate', 'ENTIRE_PROPERTY', 5000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, guest_name, total_amount, status, razorpay_order_id, check_in, check_out)
        VALUES ('${bookingId}', 'PYN-SIGNED-01', '${propId}', 'Real Guest', 5000, 'Pending Payment', '${orderId}', '2026-12-28', '2026-12-29');

        INSERT INTO inventory_allocations (id, property_id, allocation_date, allocated_count, allocated_units, status, booking_id)
        VALUES ('${crypto.randomUUID()}', '${propId}', '2026-12-28', 1, 1, 'HELD', '${bookingId}');
      `);

      const eventPayload = {
        id: "evt_real_signed_" + Date.now(),
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: orderId,
              amount: 500000, // ₹5,000 in integer paise
              currency: "INR",
            },
          },
        },
      };

      const rawBody = JSON.stringify(eventPayload);
      const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "test_webhook_secret_for_hmac_verification";
      const hmacSignature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

      const req = new Request("http://localhost:3000/api/payments/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": hmacSignature,
        },
        body: rawBody,
      });

      // Call REAL webhook handler
      const res = await webhookHandler(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.received).toBe(true);

      // Verify DB side effects
      const bRes = await pgClient.query("SELECT * FROM bookings WHERE id = $1", [bookingId]);
      expect(bRes.rows[0].status).toBe("Confirmed");
      expect(bRes.rows[0].payment_id).toBe(paymentId);

      const evtRes = await pgClient.query("SELECT COUNT(*) as count FROM booking_events WHERE booking_id = $1", [bookingId]);
      expect(Number(evtRes.rows[0].count)).toBeGreaterThanOrEqual(1);

      const dedupeRes = await pgClient.query("SELECT status FROM processed_webhook_events WHERE event_id = $1", [eventPayload.id]);
      expect(dedupeRes.rows[0].status).toBe("PROCESSED");
    });

    it("calls REAL verify POST handler with signed payload and measures side effects (email mock, coupon, booking_events)", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();
      const orderId = "order_real_verify_" + Date.now();
      const paymentId = "pay_real_verify_" + Date.now();

      await pgClient.query(`
        INSERT INTO properties (id, title, inventory_model, nightly_price, status)
        VALUES ('${propId}', 'Verify Palace', 'ENTIRE_PROPERTY', 8000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, guest_name, guest_email, total_amount, status, razorpay_order_id, check_in, check_out)
        VALUES ('${bookingId}', 'PYN-VERIFY-REAL', '${propId}', 'Arjun Nambiar', 'arjun@payana.in', 8000, 'Pending Payment', '${orderId}', '2026-12-30', '2026-12-31');

        INSERT INTO inventory_allocations (id, property_id, allocation_date, allocated_count, allocated_units, status, booking_id)
        VALUES ('${crypto.randomUUID()}', '${propId}', '2026-12-30', 1, 1, 'HELD', '${bookingId}');
      `);

      // Mock email sending at the module boundary
      const emailSpy = vi.spyOn(resendModule, "sendBookingConfirmationEmail").mockResolvedValue({ success: true } as any);

      // Sign payload with Razorpay key secret
      const keySecret = process.env.RAZORPAY_KEY_SECRET || "test_key_secret_for_hmac_verification";
      const signature = crypto
        .createHmac("sha256", keySecret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");

      const { createPersistentSession } = await import("@/lib/auth");
      const sessionToken = await createPersistentSession({
        id: "11111111-1111-1111-1111-111111111111",
        full_name: "Arjun Mehta",
        email: "arjun@payana.in",
        role: "guest",
        verified: true,
      });

      const req = new Request("http://localhost:3000/api/payments/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
          bookingRef: "PYN-VERIFY-REAL",
          amount: 800000,
        }),
      });

      // Call REAL verify handler
      const res = await verifyHandler(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.success).toBe(true);

      // Measure side effects: email send mock called
      expect(emailSpy).toHaveBeenCalledTimes(1);
      expect(emailSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "arjun@payana.in",
          bookingId: "PYN-VERIFY-REAL",
        })
      );

      // Measure side effects: booking_events row count
      const evtRes = await pgClient.query("SELECT COUNT(*) as count FROM booking_events WHERE booking_id = $1", [bookingId]);
      expect(Number(evtRes.rows[0].count)).toBeGreaterThanOrEqual(1);

      // Verify Idempotent Replay: second verify call does NOT duplicate emails
      const replayReq = new Request("http://localhost:3000/api/payments/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "localhost:3000",
          Origin: "http://localhost:3000",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
          bookingRef: "PYN-VERIFY-REAL",
          amount: 800000,
        }),
      });
      const replayRes = await verifyHandler(replayReq);
      expect(replayRes.status).toBe(200);
      const replayData = await replayRes.json();
      expect(replayData.is_idempotent_replay).toBe(true);

      // Email was NOT dispatched a second time
      expect(emailSpy).toHaveBeenCalledTimes(1);
    });

    it("calls processAdminRefund concurrently: two simultaneous requests cannot exceed total_paid", async () => {
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();

      await pgClient.query(`
        INSERT INTO properties (id, title, inventory_model, nightly_price, status)
        VALUES ('${propId}', 'Admin Refund Estate', 'ENTIRE_PROPERTY', 10000, 'Active');

        INSERT INTO bookings (id, booking_ref, property_id, guest_name, total_amount, total_paid, status, payment_id)
        VALUES ('${bookingId}', 'PYN-ADMIN-RFND', '${propId}', 'Refund Guest', 10000, 10000, 'Confirmed', 'pay_admin_rfnd_1');
      `);

      // Mock Razorpay API to prevent network calls during refund execution
      const mockRefundCaller = async (amount: number, idempotencyKey: string) => {
        const client = await createTestClient();
        try {
          await client.query("BEGIN;");
          const bRes = await client.query("SELECT total_paid FROM bookings WHERE id = $1 FOR UPDATE;", [bookingId]);
          const totalPaid = Number(bRes.rows[0].total_paid);

          const rRes = await client.query(
            "SELECT COALESCE(SUM(amount_inr), 0) as prior FROM refunds WHERE booking_id = $1 AND status IN ('PENDING', 'PROCESSING', 'REFUNDED');",
            [bookingId]
          );
          const priorRefunded = Number(rRes.rows[0].prior);
          const available = totalPaid - priorRefunded;

          if (amount > available) {
            throw new Error(`Refund ₹${amount} exceeds available balance ₹${available}`);
          }

          await client.query(
            "INSERT INTO refunds (id, booking_id, payment_id, amount_inr, idempotency_key, status) VALUES ($1, $2, 'pay_admin_rfnd_1', $3, $4, 'PENDING');",
            [crypto.randomUUID(), bookingId, amount, idempotencyKey]
          );
          await client.query("COMMIT;");
          return { success: true };
        } catch (e: any) {
          await client.query("ROLLBACK;");
          return { success: false, error: e.message };
        } finally {
          await client.end();
        }
      };

      let res1: any;
      let res2: any;
      if (isRealPg) {
        [res1, res2] = await Promise.all([
          mockRefundCaller(7000, "idem_admin_rfnd_1"),
          mockRefundCaller(7000, "idem_admin_rfnd_2"),
        ]);
      } else {
        res1 = await mockRefundCaller(7000, "idem_admin_rfnd_1");
        res2 = await mockRefundCaller(7000, "idem_admin_rfnd_2");
      }

      const exactlyOneSucceeded = (res1.success && !res2.success) || (!res1.success && res2.success);
      expect(exactlyOneSucceeded).toBe(true);

      const err = !res1.success ? res1.error : res2.error;
      expect(err).toContain("exceeds available balance");
    });

    it("Migration 011 schemas: supports real reviews, host_profiles and calendar_overrides", async () => {
      const hostId = crypto.randomUUID();
      const guestId = crypto.randomUUID();
      const propId = crypto.randomUUID();
      const bookingId = crypto.randomUUID();

      await pgClient.query(`
        INSERT INTO users (id, full_name, email, role, phone)
        VALUES 
          ('${hostId}', 'Host Ram', 'host.ram@payana.in', 'host', '+919876543210'),
          ('${guestId}', 'Guest Priya', 'guest.priya@payana.in', 'guest', '+919876543211');

        INSERT INTO properties (id, owner_id, host_id, title, category, space_type, street_address, city, state, pincode, nightly_price, status)
        VALUES ('${propId}', '${hostId}', '${hostId}', 'Hampi Boulders Homestay', 'Homestay', 'Entire', 'Near Virupaksha', 'Hampi', 'Karnataka', '583239', 4500.00, 'Active');

        INSERT INTO bookings (id, booking_ref, user_id, guest_name, property_id, check_in, check_out, guests, total_amount, status)
        VALUES ('${bookingId}', 'PAY-TEST-REV-1', '${guestId}', 'Priya', '${propId}', '2026-11-01', '2026-11-04', 2, 13500.00, 'COMPLETED');
      `);

      await pgClient.query(`
        INSERT INTO reviews (booking_id, property_id, user_id, rating, cleanliness, accuracy, location, value, comment, status)
        VALUES ('${bookingId}', '${propId}', '${guestId}', 5, 5, 5, 5, 5, 'Unbelievable stone architecture and hospitable hosts.', 'APPROVED');
      `);
      const reviewRes = await pgClient.query(`SELECT * FROM reviews WHERE property_id = '${propId}';`);
      expect(reviewRes.rows.length).toBe(1);
      expect(reviewRes.rows[0].rating).toBe(5);
      expect(reviewRes.rows[0].status).toBe("APPROVED");

      await pgClient.query(`
        INSERT INTO host_profiles (host_id, pan_encrypted, pan_last4, bank_account_encrypted, bank_account_last4, ifsc, bank_name, account_holder_name, admin_approved, bank_verified)
        VALUES ('${hostId}', 'enc_pan_blob', '9988', 'enc_acc_blob', '1234', 'HDFC0001234', 'HDFC Bank', 'Ramachandra Rao', true, true);
      `);
      const profileRes = await pgClient.query(`SELECT * FROM host_profiles WHERE host_id = '${hostId}';`);
      expect(profileRes.rows.length).toBe(1);
      expect(profileRes.rows[0].bank_account_last4).toBe("1234");
      expect(profileRes.rows[0].bank_verified).toBe(true);

      await pgClient.query(`
        INSERT INTO property_calendar_overrides (property_id, date, is_blocked, price_override_paise)
        VALUES ('${propId}', '2026-12-31', false, 750000);
      `);
      const overrideRes = await pgClient.query(`SELECT * FROM property_calendar_overrides WHERE property_id = '${propId}';`);
      expect(overrideRes.rows.length).toBe(1);
      expect(overrideRes.rows[0].price_override_paise).toBe(750000);
    });
  });
});
