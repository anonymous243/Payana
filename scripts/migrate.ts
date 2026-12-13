import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("railway.internal") || process.env.DATABASE_URL?.includes("localhost")
    ? false
    : { rejectUnauthorized: false },
});

interface Migration {
  version: string;
  name: string;
  up: (client: any) => Promise<void>;
}

const MIGRATIONS: Migration[] = [
  {
    version: "20261108_001",
    name: "core_schema",
    up: async (client) => {
      await client.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto";`);

      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          full_name VARCHAR(255) NOT NULL,
          email VARCHAR(255) UNIQUE,
          phone VARCHAR(50) UNIQUE,
          role VARCHAR(50) DEFAULT 'guest',
          verified BOOLEAN DEFAULT false,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          last_login_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
        CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS sessions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          token TEXT UNIQUE NOT NULL,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          last_active_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          step_up_verified_at TIMESTAMP WITH TIME ZONE,
          revoked BOOLEAN DEFAULT false
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS otps (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          identifier VARCHAR(255) NOT NULL,
          code VARCHAR(100) NOT NULL,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          verified BOOLEAN DEFAULT false,
          attempts INT DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_otps_identifier ON otps(identifier);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS properties (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL,
          category VARCHAR(100) NOT NULL DEFAULT 'Homestay',
          space_type VARCHAR(100) NOT NULL DEFAULT 'Entire',
          inventory_model VARCHAR(50) DEFAULT 'ENTIRE_PROPERTY',
          inventory_type VARCHAR(50) DEFAULT 'entire',
          street_address TEXT NOT NULL DEFAULT 'Main Street',
          city VARCHAR(100) NOT NULL DEFAULT 'Hampi',
          state VARCHAR(100) NOT NULL DEFAULT 'Karnataka',
          pincode VARCHAR(20) NOT NULL DEFAULT '583239',
          nightly_price NUMERIC(10, 2) NOT NULL DEFAULT 5000.00,
          cleaning_fee NUMERIC(10, 2) DEFAULT 850.00,
          max_guests INT NOT NULL DEFAULT 4,
          bedrooms INT NOT NULL DEFAULT 1,
          beds INT NOT NULL DEFAULT 1,
          bathrooms INT NOT NULL DEFAULT 1,
          amenities TEXT[] DEFAULT '{}',
          cover_photo TEXT,
          photos TEXT[] DEFAULT '{}',
          description TEXT,
          status VARCHAR(50) DEFAULT 'Active',
          owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
          host_id UUID REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS bookings (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_ref VARCHAR(50) UNIQUE NOT NULL,
          property_id UUID REFERENCES properties(id) ON DELETE CASCADE,
          guest_id UUID REFERENCES users(id) ON DELETE SET NULL,
          user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          guest_name VARCHAR(255) NOT NULL,
          guest_email VARCHAR(255),
          guest_phone VARCHAR(50),
          check_in DATE DEFAULT CURRENT_DATE,
          check_out DATE DEFAULT (CURRENT_DATE + 2),
          units_booked INT DEFAULT 1,
          guests INT NOT NULL DEFAULT 2,
          total_amount NUMERIC(10, 2) NOT NULL,
          total_paid NUMERIC(10, 2) DEFAULT 0,
          status VARCHAR(50) DEFAULT 'Pending Payment',
          escrow_status VARCHAR(50) DEFAULT 'Pending Payment',
          hold_expires_at TIMESTAMP WITH TIME ZONE,
          payment_id VARCHAR(255),
          payment_method VARCHAR(50),
          razorpay_order_id VARCHAR(255),
          idempotency_key VARCHAR(255) UNIQUE,
          refund_required BOOLEAN DEFAULT false,
          refund_reason TEXT,
          payment_review_required BOOLEAN DEFAULT false,
          special_requests TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_ref VARCHAR(50);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS total_paid NUMERIC(10, 2) DEFAULT 0;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_id VARCHAR(255);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(255);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_required BOOLEAN DEFAULT false;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_reason TEXT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_review_required BOOLEAN DEFAULT false;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS excess_refund_paise BIGINT DEFAULT 0;
        CREATE INDEX IF NOT EXISTS idx_bookings_ref ON bookings(booking_ref);
        CREATE INDEX IF NOT EXISTS idx_bookings_guest_id ON bookings(guest_id);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS inventory_allocations (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          property_id UUID REFERENCES properties(id) ON DELETE CASCADE,
          room_type_id UUID,
          allocation_date DATE NOT NULL,
          allocated_count INT NOT NULL DEFAULT 1,
          allocated_units INT NOT NULL DEFAULT 1,
          status VARCHAR(50) NOT NULL DEFAULT 'HELD',
          booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
          hold_expires_at TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_property_date_booking UNIQUE (property_id, allocation_date, booking_id)
        );
        CREATE INDEX IF NOT EXISTS idx_allocations_prop_date ON inventory_allocations(property_id, allocation_date);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS booking_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
          property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
          actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
          event_type VARCHAR(100) NOT NULL,
          old_status VARCHAR(50),
          new_status VARCHAR(50),
          reason TEXT,
          notes TEXT,
          metadata TEXT,
          payload JSONB,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    version: "20261108_002",
    name: "finance_and_webhooks",
    up: async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS processed_webhook_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          event_id VARCHAR(255) UNIQUE NOT NULL,
          event_type VARCHAR(100) NOT NULL,
          source VARCHAR(50) DEFAULT 'RAZORPAY',
          booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
          payment_id VARCHAR(255),
          order_id VARCHAR(255),
          amount_inr NUMERIC(12, 2) DEFAULT 0,
          signature_valid BOOLEAN DEFAULT false,
          payload JSONB NOT NULL,
          status VARCHAR(50) DEFAULT 'PROCESSED',
          error_message TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_webhook_events_id ON processed_webhook_events(event_id);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS payouts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          payout_batch_id VARCHAR(100) NOT NULL,
          host_id UUID REFERENCES users(id) ON DELETE CASCADE,
          booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
          amount_inr NUMERIC(10, 2) NOT NULL,
          status VARCHAR(50) DEFAULT 'SCHEDULED',
          created_by UUID REFERENCES users(id) ON DELETE SET NULL,
          approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
          approved_at TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT chk_maker_checker CHECK (created_by IS DISTINCT FROM approved_by)
        );
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS coupons (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          code VARCHAR(50) UNIQUE NOT NULL,
          discount_type VARCHAR(20) NOT NULL, -- PERCENTAGE or FIXED
          discount_value NUMERIC(10, 2) NOT NULL,
          min_booking_amount NUMERIC(10, 2) DEFAULT 0,
          max_discount_amount NUMERIC(10, 2),
          valid_until TIMESTAMP WITH TIME ZONE,
          usage_limit INT,
          used_count INT DEFAULT 0,
          active BOOLEAN DEFAULT true,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS coupon_redemptions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          coupon_id UUID REFERENCES coupons(id) ON DELETE CASCADE,
          booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
          user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          discount_amount NUMERIC(10, 2) NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    version: "20261108_003",
    name: "audit_immutability",
    up: async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          category VARCHAR(100) NOT NULL,
          event_type VARCHAR(100) NOT NULL,
          actor VARCHAR(255) NOT NULL,
          actor_role VARCHAR(50) DEFAULT 'admin',
          reference_id VARCHAR(255),
          description TEXT NOT NULL,
          ip_address VARCHAR(100),
          user_agent TEXT,
          metadata JSONB,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_audit_category ON audit_logs(category);
        CREATE INDEX IF NOT EXISTS idx_audit_event_type ON audit_logs(event_type);
        CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at DESC);
      `);

      // Trigger blocking any UPDATE or DELETE on audit_logs
      await client.query(`
        CREATE OR REPLACE FUNCTION block_audit_log_mutation()
        RETURNS TRIGGER AS $$
        BEGIN
          RAISE EXCEPTION 'audit_logs is an immutable append-only ledger. UPDATE and DELETE statements are strictly forbidden.';
        END;
        $$ LANGUAGE plpgsql;

        DROP TRIGGER IF EXISTS trg_block_audit_log_mutation ON audit_logs;
        CREATE TRIGGER trg_block_audit_log_mutation
        BEFORE UPDATE OR DELETE ON audit_logs
        FOR EACH ROW
        EXECUTE FUNCTION block_audit_log_mutation();
      `);
    },
  },
  {
    version: "20261108_004",
    name: "refunds_ledger",
    up: async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS refunds (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
          payment_id VARCHAR(255) NOT NULL,
          amount_inr NUMERIC(10, 2) NOT NULL,
          currency VARCHAR(10) DEFAULT 'INR',
          idempotency_key VARCHAR(255) UNIQUE NOT NULL,
          razorpay_refund_id VARCHAR(255) UNIQUE,
          status VARCHAR(50) DEFAULT 'PENDING',
          reason TEXT,
          created_by VARCHAR(255),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          processed_at TIMESTAMP WITH TIME ZONE
        );
        CREATE INDEX IF NOT EXISTS idx_refunds_booking ON refunds(booking_id);
        CREATE INDEX IF NOT EXISTS idx_refunds_idempotency ON refunds(idempotency_key);
        CREATE INDEX IF NOT EXISTS idx_refunds_rzp_id ON refunds(razorpay_refund_id);
      `);
    },
  },
  {
    version: "20261108_005",
    name: "rate_limits_ledger",
    up: async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS rate_limits (
          key VARCHAR(255) PRIMARY KEY,
          count INT NOT NULL DEFAULT 1,
          reset_at TIMESTAMP WITH TIME ZONE NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);
      `);
    },
  },
  {
    version: "20261108_006",
    name: "sessions_token_text",
    up: async (client) => {
      await client.query(`
        ALTER TABLE sessions ALTER COLUMN token TYPE TEXT;
      `);
    },
  },
  {
    version: "20261108_007",
    name: "hardening_review_stepup_triggers",
    up: async (client) => {
      // 1. Add payment_review_required on bookings
      await client.query(`
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_review_required BOOLEAN DEFAULT false;
      `);

      // 2. Add step_up_verified_at on sessions
      await client.query(`
        ALTER TABLE sessions ADD COLUMN IF NOT EXISTS step_up_verified_at TIMESTAMP WITH TIME ZONE;
      `);

      // 3. Statement-level BEFORE TRUNCATE trigger on audit_logs
      await client.query(`
        DROP TRIGGER IF EXISTS trg_block_audit_log_truncate ON audit_logs;
        CREATE TRIGGER trg_block_audit_log_truncate
        BEFORE TRUNCATE ON audit_logs
        FOR EACH STATEMENT
        EXECUTE FUNCTION block_audit_log_mutation();
      `);
    },
  },
  {
    version: "20261108_008",
    name: "user_mfa_totp_ledger",
    up: async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS user_mfa (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID REFERENCES users(id) ON DELETE CASCADE UNIQUE,
          totp_secret_encrypted TEXT NOT NULL,
          iv TEXT NOT NULL,
          auth_tag TEXT NOT NULL,
          recovery_hashes TEXT[] DEFAULT '{}',
          last_used_step BIGINT DEFAULT 0,
          verified BOOLEAN DEFAULT false,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_user_mfa_user_id ON user_mfa(user_id);
      `);
    },
  },
  {
    version: "20261109_009",
    name: "migrate_legacy_admin_role",
    up: async (client) => {
      // Requirement 8a: only SUPER_ADMIN_EMAILS become super_admin; others become 'support'. Print old/new roles.
      const superAdminEmails = (process.env.SUPER_ADMIN_EMAILS || "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);

      const legacyUsers = await client.query(`SELECT id, email, role FROM users WHERE role = 'admin'`);
      for (const row of legacyUsers.rows) {
        const email = (row.email || "").toLowerCase();
        const newRole = superAdminEmails.includes(email) ? "super_admin" : "support";
        await client.query(`UPDATE users SET role = $1 WHERE id = $2`, [newRole, row.id]);
        console.log(`[Migration 009] User ${email}: old role '${row.role}' -> new role '${newRole}'`);
      }

      // admin_team_members may not exist yet (created lazily by /api/admin/team route)
      const teamTableExists = await client.query(
        `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'admin_team_members') AS exists`
      );
      if (teamTableExists.rows[0]?.exists) {
        const legacyTeam = await client.query(`SELECT id, email, admin_role FROM admin_team_members WHERE admin_role ILIKE 'admin'`);
        for (const row of legacyTeam.rows) {
          const email = (row.email || "").toLowerCase();
          const newRole = superAdminEmails.includes(email) ? "SUPER_ADMIN" : "SUPPORT_AGENT";
          await client.query(`UPDATE admin_team_members SET admin_role = $1 WHERE id = $2`, [newRole, row.id]);
          console.log(`[Migration 009] Team member ${email}: old role '${row.admin_role}' -> new role '${newRole}'`);
        }
      } else {
        console.log(`[Migration 009] admin_team_members table does not exist yet, skipping team role migration.`);
      }
    },
  },
  {
    version: "20261112_010",
    name: "add_attempts_to_otps_and_excess_paise",
    up: async (client) => {
      await client.query(`
        ALTER TABLE otps ADD COLUMN IF NOT EXISTS attempts INT DEFAULT 0;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS excess_refund_paise BIGINT DEFAULT 0;
      `);
    },
  },
  {
    version: "20261113_011",
    name: "catalog_and_host_flow",
    up: async (client) => {
      // 1. Ensure owner_id & host_id consistency on properties
      await client.query(`
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE SET NULL;
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS host_id UUID REFERENCES users(id) ON DELETE SET NULL;
        UPDATE properties SET owner_id = host_id WHERE owner_id IS NULL AND host_id IS NOT NULL;
        UPDATE properties SET host_id = owner_id WHERE host_id IS NULL AND owner_id IS NOT NULL;
      `);

      // 2. Reviews table for verified completed bookings
      await client.query(`
        CREATE TABLE IF NOT EXISTS reviews (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_id UUID UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
          property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
          cleanliness INT CHECK (cleanliness >= 1 AND cleanliness <= 5),
          accuracy INT CHECK (accuracy >= 1 AND accuracy <= 5),
          location INT CHECK (location >= 1 AND location <= 5),
          value INT CHECK (value >= 1 AND value <= 5),
          comment TEXT NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
          host_response TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reviews_property_status ON reviews (property_id, status);
      `);

      // 3. Host profiles with encrypted KYC, PAN, Bank Details & Agreement records
      await client.query(`
        CREATE TABLE IF NOT EXISTS host_profiles (
          host_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          pan_encrypted TEXT,
          pan_last4 VARCHAR(10),
          bank_account_encrypted TEXT,
          bank_account_last4 VARCHAR(10),
          ifsc VARCHAR(20),
          bank_name VARCHAR(100),
          account_holder_name VARCHAR(255),
          kyc_documents JSONB DEFAULT '[]'::jsonb,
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
      `);

      // 4. Property calendar overrides (blocks and price overrides)
      await client.query(`
        CREATE TABLE IF NOT EXISTS property_calendar_overrides (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          room_type_id UUID,
          date DATE NOT NULL,
          is_blocked BOOLEAN DEFAULT false,
          price_override_paise INT,
          created_by UUID REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_property_calendar_override UNIQUE (property_id, room_type_id, date)
        );
        CREATE INDEX IF NOT EXISTS idx_calendar_overrides_lookup ON property_calendar_overrides (property_id, date);
      `);
    },
  },
  {
    version: "20261114_012",
    name: "host_profiles_and_evidence_hardening",
    up: async (client: Client) => {
      await client.query(`
        ALTER TABLE host_profiles
          ADD COLUMN IF NOT EXISTS last_edited_by UUID,
          ADD COLUMN IF NOT EXISTS document_reference TEXT,
          ADD COLUMN IF NOT EXISTS name_match_score INT,
          ADD COLUMN IF NOT EXISTS name_match_status VARCHAR(50),
          ADD COLUMN IF NOT EXISTS verification_evidence JSONB DEFAULT '{}'::jsonb;
      `);
    },
  },
  {
    version: "20261115_013",
    name: "align_schema_defaults_and_columns",
    up: async (client: Client) => {
      await client.query(`
        ALTER TABLE properties ALTER COLUMN category SET DEFAULT 'Homestay';
        ALTER TABLE properties ALTER COLUMN space_type SET DEFAULT 'Entire';
        ALTER TABLE properties ALTER COLUMN street_address SET DEFAULT 'Main Street';
        ALTER TABLE properties ALTER COLUMN city SET DEFAULT 'Hampi';
        ALTER TABLE properties ALTER COLUMN state SET DEFAULT 'Karnataka';
        ALTER TABLE properties ALTER COLUMN pincode SET DEFAULT '583239';
        ALTER TABLE properties ALTER COLUMN nightly_price SET DEFAULT 5000.00;
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS host_id UUID REFERENCES users(id) ON DELETE SET NULL;

        ALTER TABLE bookings ALTER COLUMN check_in SET DEFAULT CURRENT_DATE;
        ALTER TABLE bookings ALTER COLUMN check_out SET DEFAULT (CURRENT_DATE + 2);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;

        ALTER TABLE booking_events ADD COLUMN IF NOT EXISTS property_id UUID REFERENCES properties(id) ON DELETE SET NULL;
        ALTER TABLE booking_events ADD COLUMN IF NOT EXISTS actor_id UUID REFERENCES users(id) ON DELETE SET NULL;
        ALTER TABLE booking_events ADD COLUMN IF NOT EXISTS old_status VARCHAR(50);
        ALTER TABLE booking_events ADD COLUMN IF NOT EXISTS new_status VARCHAR(50);
        ALTER TABLE booking_events ADD COLUMN IF NOT EXISTS reason TEXT;
        ALTER TABLE booking_events ADD COLUMN IF NOT EXISTS metadata TEXT;
      `);
    },
  },
  {
    version: "20261115_014",
    name: "consolidate_auth_otps_table",
    up: async (client: Client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS auth_otps (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          identifier VARCHAR(255) NOT NULL,
          purpose VARCHAR(50) NOT NULL CHECK (purpose IN ('guest_auth', 'host_auth', 'admin_login', 'step_up', 'data_export')),
          code_hash VARCHAR(255) NOT NULL,
          salt VARCHAR(64) NOT NULL,
          attempts INT DEFAULT 0,
          verified BOOLEAN DEFAULT false,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          metadata JSONB DEFAULT '{}'::jsonb
        );
        CREATE INDEX IF NOT EXISTS idx_auth_otps_lookup 
          ON auth_otps(identifier, purpose, verified, expires_at);
      `);
    },
  },
  {
    version: "20261115_015",
    name: "gst_slabs_and_price_breakdown",
    up: async (client: Client) => {
      // 1. Create gst_slabs table
      await client.query(`
        CREATE TABLE IF NOT EXISTS gst_slabs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          slab_name VARCHAR(100) NOT NULL,
          min_paise BIGINT NOT NULL,
          max_paise BIGINT,
          rate_bps INT NOT NULL,
          itc_allowed BOOLEAN NOT NULL DEFAULT false,
          confirmed_by_ca BOOLEAN NOT NULL DEFAULT false,
          ca_confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
          ca_confirmed_at TIMESTAMP WITH TIME ZONE,
          ca_reference JSONB,
          effective_from TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_gst_slabs_effective 
          ON gst_slabs(effective_from DESC, min_paise ASC);

        -- Seed default hospitality GST slabs (all unconfirmed by CA)
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM gst_slabs LIMIT 1) THEN
            INSERT INTO gst_slabs (slab_name, min_paise, max_paise, rate_bps, itc_allowed, confirmed_by_ca, effective_from)
            VALUES 
              ('Exempt / Nil Rated (TODO CA)', 0, 100000, 0, false, false, CURRENT_TIMESTAMP),
              ('Economy Tier (5% No ITC)', 100001, 750000, 500, false, false, CURRENT_TIMESTAMP),
              ('Luxury Tier (18% With ITC)', 750001, NULL, 1800, true, false, CURRENT_TIMESTAMP);
          END IF;
        END $$;
      `);

      // 2. Add GSTIN and tax status columns to host_profiles
      await client.query(`
        ALTER TABLE host_profiles
          ADD COLUMN IF NOT EXISTS gstin VARCHAR(15),
          ADD COLUMN IF NOT EXISTS gst_registered BOOLEAN DEFAULT false,
          ADD COLUMN IF NOT EXISTS composite_scheme BOOLEAN DEFAULT false;
      `);

      // 3. Add price_breakdown JSONB to bookings
      await client.query(`
        ALTER TABLE bookings
          ADD COLUMN IF NOT EXISTS price_breakdown JSONB;
      `);
    },
  },
  {
    version: "20261115_016",
    name: "cancellation_policies_and_snapshots",
    up: async (client: any) => {
      // 1. Create cancellation_policies Table
      await client.query(`
        CREATE TABLE IF NOT EXISTS cancellation_policies (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(100) UNIQUE NOT NULL,
          display_name VARCHAR(100) NOT NULL,
          description TEXT NOT NULL,
          is_default BOOLEAN NOT NULL DEFAULT false,
          active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_cancellation_policies_default 
          ON cancellation_policies (is_default) 
          WHERE is_default = true;
      `);

      // 2. Create cancellation_policy_tiers Table with ON DELETE RESTRICT
      await client.query(`
        CREATE TABLE IF NOT EXISTS cancellation_policy_tiers (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          policy_id UUID NOT NULL REFERENCES cancellation_policies(id) ON DELETE RESTRICT,
          cutoff_hours INT NOT NULL CHECK (cutoff_hours >= 0),
          refund_room_rate_bps INT NOT NULL CHECK (refund_room_rate_bps >= 0 AND refund_room_rate_bps <= 10000),
          refund_cleaning_fee BOOLEAN NOT NULL DEFAULT true,
          refund_platform_fee BOOLEAN NOT NULL DEFAULT false,
          guest_explanation TEXT NOT NULL,
          tier_order INT NOT NULL DEFAULT 1,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_policy_tier_cutoff UNIQUE (policy_id, cutoff_hours)
        );
        CREATE INDEX IF NOT EXISTS idx_cancellation_policy_tiers_policy 
          ON cancellation_policy_tiers(policy_id, cutoff_hours DESC);
      `);

      // 3. Add Property Columns (with check_in_time regex check)
      // Existing properties leave cancellation_policy_id NULL until business default confirmation
      await client.query(`
        ALTER TABLE properties
          ADD COLUMN IF NOT EXISTS cancellation_policy_id UUID REFERENCES cancellation_policies(id) ON DELETE RESTRICT,
          ADD COLUMN IF NOT EXISTS check_in_time VARCHAR(5) NOT NULL DEFAULT '14:00';

        ALTER TABLE properties ALTER COLUMN check_in_time SET DEFAULT '14:00';
        -- check_out_time was never created by any migration; on a fresh database the
        -- SET DEFAULT below failed. IF NOT EXISTS keeps this a no-op where it already exists.
        -- VARCHAR(20): the app stores values such as '11:00 AM'.
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS check_out_time VARCHAR(20) DEFAULT '11:00';
        ALTER TABLE properties ALTER COLUMN check_out_time SET DEFAULT '11:00';

        UPDATE properties
        SET check_in_time = '13:00'
        WHERE check_in_time IN ('01:00 PM', '1:00 PM', '13:00:00');

        UPDATE properties
        SET check_in_time = '14:00'
        WHERE check_in_time IS NULL OR check_in_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';

        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_property_check_in_time') THEN
            ALTER TABLE properties ADD CONSTRAINT chk_property_check_in_time CHECK (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
          END IF;
        END $$;
      `);

      // 4. Add Booking Snapshot and Cancellation Tracking Columns
      await client.query(`
        ALTER TABLE bookings
          ADD COLUMN IF NOT EXISTS cancellation_policy_id UUID REFERENCES cancellation_policies(id) ON DELETE RESTRICT,
          ADD COLUMN IF NOT EXISTS cancellation_policy_snapshot JSONB,
          ADD COLUMN IF NOT EXISTS cancellation_status VARCHAR(50),
          ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITH TIME ZONE,
          ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL,
          ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
          ADD COLUMN IF NOT EXISTS refund_amount_paise BIGINT,
          ADD COLUMN IF NOT EXISTS cancellation_refund_id UUID REFERENCES refunds(id) ON DELETE SET NULL;

        CREATE INDEX IF NOT EXISTS idx_bookings_cancellation_policy ON bookings(cancellation_policy_id);
        CREATE INDEX IF NOT EXISTS idx_bookings_cancellation_status ON bookings(cancellation_status);
      `);

      // 5. Seed Four Preset Cancellation Policies (clean guest explanations without TODO text)
      await client.query(`
        DO $$
        DECLARE
          flex_id UUID;
          mod_id UUID;
          strict_id UUID;
          nonref_id UUID;
        BEGIN
          -- Preset 1: FLEXIBLE (Default)
          INSERT INTO cancellation_policies (name, display_name, description, is_default, active)
          VALUES (
            'FLEXIBLE',
            'Flexible',
            'Full refund up to 24 hours before check-in. Non-refundable within 24 hours of check-in.',
            true,
            true
          )
          ON CONFLICT (name) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            description = EXCLUDED.description
          RETURNING id INTO flex_id;

          IF flex_id IS NULL THEN
            SELECT id INTO flex_id FROM cancellation_policies WHERE name = 'FLEXIBLE';
          END IF;

          INSERT INTO cancellation_policy_tiers (policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee, refund_platform_fee, guest_explanation, tier_order)
          VALUES 
            (flex_id, 24, 10000, true, true, 'Full refund of room tariff, cleaning fee, and platform fee if cancelled at least 24 hours before check-in.', 1),
            (flex_id, 0, 0, true, false, 'Non-refundable for cancellations made within 24 hours of check-in. Cleaning fee is refunded if cancelled prior to check-in.', 2)
          ON CONFLICT (policy_id, cutoff_hours) DO NOTHING;

          -- Preset 2: MODERATE
          INSERT INTO cancellation_policies (name, display_name, description, is_default, active)
          VALUES (
            'MODERATE',
            'Moderate',
            'Full refund up to 5 days before check-in. 50% refund up to 24 hours before check-in. Non-refundable within 24 hours.',
            false,
            true
          )
          ON CONFLICT (name) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            description = EXCLUDED.description
          RETURNING id INTO mod_id;

          IF mod_id IS NULL THEN
            SELECT id INTO mod_id FROM cancellation_policies WHERE name = 'MODERATE';
          END IF;

          INSERT INTO cancellation_policy_tiers (policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee, refund_platform_fee, guest_explanation, tier_order)
          VALUES 
            (mod_id, 120, 10000, true, true, 'Full refund of room tariff, cleaning fee, and platform fee if cancelled at least 5 days (120 hours) before check-in.', 1),
            (mod_id, 24, 5000, true, false, '50% refund of room tariff and full cleaning fee if cancelled between 5 days and 24 hours before check-in. Platform fee is non-refundable.', 2),
            (mod_id, 0, 0, true, false, 'Non-refundable within 24 hours of check-in. Cleaning fee is refunded if cancelled prior to check-in.', 3)
          ON CONFLICT (policy_id, cutoff_hours) DO NOTHING;

          -- Preset 3: STRICT
          INSERT INTO cancellation_policies (name, display_name, description, is_default, active)
          VALUES (
            'STRICT',
            'Strict',
            'Full refund up to 14 days before check-in. 50% refund up to 7 days before check-in. Non-refundable within 7 days.',
            false,
            true
          )
          ON CONFLICT (name) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            description = EXCLUDED.description
          RETURNING id INTO strict_id;

          IF strict_id IS NULL THEN
            SELECT id INTO strict_id FROM cancellation_policies WHERE name = 'STRICT';
          END IF;

          INSERT INTO cancellation_policy_tiers (policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee, refund_platform_fee, guest_explanation, tier_order)
          VALUES 
            (strict_id, 336, 10000, true, true, 'Full refund if cancelled at least 14 days (336 hours) before check-in.', 1),
            (strict_id, 168, 5000, true, false, '50% refund of room tariff and full cleaning fee if cancelled between 14 days and 7 days before check-in. Platform fee is non-refundable.', 2),
            (strict_id, 0, 0, true, false, 'Non-refundable within 7 days of check-in. Cleaning fee is refunded if cancelled prior to check-in.', 3)
          ON CONFLICT (policy_id, cutoff_hours) DO NOTHING;

          -- Preset 4: NON_REFUNDABLE
          INSERT INTO cancellation_policies (name, display_name, description, is_default, active)
          VALUES (
            'NON_REFUNDABLE',
            'Non-refundable',
            'Non-refundable reservation. Room rate and cleaning fee are non-refundable. Flagged business decision: cleaning fee default no refund.',
            false,
            true
          )
          ON CONFLICT (name) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            description = EXCLUDED.description
          RETURNING id INTO nonref_id;

          IF nonref_id IS NULL THEN
            SELECT id INTO nonref_id FROM cancellation_policies WHERE name = 'NON_REFUNDABLE';
          END IF;

          INSERT INTO cancellation_policy_tiers (policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee, refund_platform_fee, guest_explanation, tier_order)
          VALUES 
            (nonref_id, 0, 0, false, false, 'This reservation is non-refundable. No refund of room rate or fees upon cancellation.', 1)
          ON CONFLICT (policy_id, cutoff_hours) DO NOTHING;

        END $$;
      `);
    },
  },
  {
    version: "20261116_001",
    name: "tax_documents_and_dpdp",
    up: async (client) => {
      // 1. Collision-Safe Document Sequences
      await client.query(`
        CREATE TABLE IF NOT EXISTS tax_document_sequences (
          document_type VARCHAR(50) NOT NULL,
          financial_year VARCHAR(20) NOT NULL,
          last_sequence INT NOT NULL DEFAULT 0,
          PRIMARY KEY (document_type, financial_year)
        );
      `);

      // 2. Tax Documents Ledger (Invoices, Credit Notes, Settlement Slips)
      await client.query(`
        CREATE TABLE IF NOT EXISTS tax_documents (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
          document_type VARCHAR(50) NOT NULL CHECK (document_type IN ('TAX_INVOICE', 'CREDIT_NOTE', 'HOST_SETTLEMENT')),
          document_number VARCHAR(50) NOT NULL UNIQUE,
          financial_year VARCHAR(20) NOT NULL,
          sequence_number INT NOT NULL,
          issue_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          currency VARCHAR(10) DEFAULT 'INR',
          taxable_amount_paise BIGINT NOT NULL DEFAULT 0,
          cgst_paise BIGINT NOT NULL DEFAULT 0,
          sgst_paise BIGINT NOT NULL DEFAULT 0,
          igst_paise BIGINT NOT NULL DEFAULT 0,
          total_tax_paise BIGINT NOT NULL DEFAULT 0,
          total_amount_paise BIGINT NOT NULL DEFAULT 0,
          place_of_supply VARCHAR(100),
          recipient_name VARCHAR(255),
          recipient_email VARCHAR(255),
          recipient_phone VARCHAR(50),
          financial_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
          pdf_hash VARCHAR(64),
          metadata JSONB DEFAULT '{}'::jsonb,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_tax_documents_booking ON tax_documents(booking_id);
        CREATE INDEX IF NOT EXISTS idx_tax_documents_type ON tax_documents(document_type);
        CREATE INDEX IF NOT EXISTS idx_tax_documents_number ON tax_documents(document_number);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_tax_doc_type_seq ON tax_documents(document_type, financial_year, sequence_number);
      `);

      // 3. DPDP Requests Ledger
      await client.query(`
        CREATE TABLE IF NOT EXISTS dpdp_requests (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          request_type VARCHAR(50) NOT NULL CHECK (request_type IN ('ACCESS_EXPORT', 'ERASURE', 'RECTIFICATION', 'GRIEVANCE')),
          status VARCHAR(50) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'REJECTED')),
          verification_method VARCHAR(50) DEFAULT 'SESSION_AUTH',
          rejection_reason TEXT,
          legal_retention_notes TEXT,
          requested_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          processed_at TIMESTAMP WITH TIME ZONE,
          processed_by UUID REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_dpdp_requests_user ON dpdp_requests(user_id);
        CREATE INDEX IF NOT EXISTS idx_dpdp_requests_status ON dpdp_requests(status);
      `);

      // 4. DPDP Consents Ledger
      await client.query(`
        CREATE TABLE IF NOT EXISTS dpdp_consents (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          purpose VARCHAR(100) NOT NULL,
          consent_version VARCHAR(20) NOT NULL DEFAULT 'v2026.1',
          granted BOOLEAN NOT NULL DEFAULT true,
          ip_address VARCHAR(100),
          user_agent TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_dpdp_consents_user ON dpdp_consents(user_id);
      `);
    },
  },
  {
    version: "20261118_001",
    name: "multilingual_localization",
    up: async (client: Client) => {
      await client.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(10) DEFAULT 'en';
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS translations JSONB DEFAULT '{}'::jsonb;
      `);
    },
  },
  {
    version: "20261118_002",
    name: "fix_property_time_defaults",
    up: async (client: Client) => {
      await client.query(`
        ALTER TABLE properties ALTER COLUMN check_in_time SET DEFAULT '14:00';
        -- check_out_time was never created by any migration; on a fresh database the
        -- SET DEFAULT below failed. IF NOT EXISTS keeps this a no-op where it already exists.
        -- VARCHAR(20): the app stores values such as '11:00 AM'.
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS check_out_time VARCHAR(20) DEFAULT '11:00';
        ALTER TABLE properties ALTER COLUMN check_out_time SET DEFAULT '11:00';
      `);
    },
  },
  {
    version: "20261130_001",
    name: "legacy_otps_attempts_column",
    up: async (client: Client) => {
      await client.query(`
        ALTER TABLE otps ADD COLUMN IF NOT EXISTS attempts INT DEFAULT 0;
      `);
    },
  },
  {
    version: "20261202_015",
    name: "cron_runs_heartbeat",
    up: async (client: Client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS cron_runs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          job_name VARCHAR(100) NOT NULL,
          status VARCHAR(32) NOT NULL,
          duration_ms INT,
          records_processed INT DEFAULT 0,
          error_message TEXT,
          ran_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_cron_runs_job_ran ON cron_runs(job_name, ran_at DESC);
      `);
    },
  },
  {
    // Re-runs the 009 remap for any legacy 'admin' rows created after 009 was applied.
    // Data-only (no DDL). After the owner confirms this ran in production, the "admin" role is
    // removed from code (LEGACY_ADMIN_PERMISSIONS in src/lib/permissions.ts and friends).
    version: "20261205_017",
    name: "remap_remaining_legacy_admin_roles",
    up: async (client: any) => {
      await remapLegacyAdminRoles(client, process.env.SUPER_ADMIN_EMAILS || "", console.log);
    },
  },
  {
    // Payout lifecycle: SCHEDULED -> IN_BATCH -> PAID (or ON_HOLD / CANCELLED).
    // Additive only. The status/UTR checks are NOT VALID so legacy rows are never rewritten;
    // they still apply to every new or updated row. Payout rows are never deleted.
    version: "20261206_018",
    name: "payout_lifecycle_and_batches",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE payouts
          ADD COLUMN IF NOT EXISTS amount_paise BIGINT,
          ADD COLUMN IF NOT EXISTS utr VARCHAR(30),
          ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP WITH TIME ZONE,
          ADD COLUMN IF NOT EXISTS paid_by UUID REFERENCES users(id) ON DELETE RESTRICT,
          ADD COLUMN IF NOT EXISTS hold_reason TEXT,
          ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITH TIME ZONE,
          ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE RESTRICT,
          ADD COLUMN IF NOT EXISTS cancel_reason TEXT,
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;

        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payouts_status') THEN
            ALTER TABLE payouts ADD CONSTRAINT chk_payouts_status
              CHECK (status IN ('SCHEDULED', 'IN_BATCH', 'PAID', 'ON_HOLD', 'CANCELLED')) NOT VALID;
          END IF;
          -- The original maker-checker check (created_by IS DISTINCT FROM approved_by) rejects rows
          -- where both are NULL, i.e. every payout the system schedules before a maker batches it.
          -- Same rule (maker <> approver), but NULL allowed while a role is not yet filled.
          -- Every row the old check accepted is accepted by the new one.
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payouts_maker_checker') THEN
            ALTER TABLE payouts ADD CONSTRAINT chk_payouts_maker_checker
              CHECK (created_by IS NULL OR approved_by IS NULL OR created_by <> approved_by);
          END IF;
          ALTER TABLE payouts DROP CONSTRAINT IF EXISTS chk_maker_checker;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payouts_paid_has_utr') THEN
            ALTER TABLE payouts ADD CONSTRAINT chk_payouts_paid_has_utr
              CHECK (status <> 'PAID' OR (utr IS NOT NULL AND paid_at IS NOT NULL)) NOT VALID;
          END IF;
        END $$;

        CREATE UNIQUE INDEX IF NOT EXISTS uq_payouts_utr ON payouts (utr) WHERE utr IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_payouts_active_booking
          ON payouts (booking_id) WHERE status <> 'CANCELLED' AND booking_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_payouts_status ON payouts (status);
        CREATE INDEX IF NOT EXISTS idx_payouts_batch ON payouts (payout_batch_id);

        CREATE TABLE IF NOT EXISTS payout_batches (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          batch_ref VARCHAR(40) UNIQUE NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'PENDING_APPROVAL'
            CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
          bank_format VARCHAR(20) NOT NULL,
          transfer_mode VARCHAR(10) NOT NULL,
          payout_count INT NOT NULL,
          total_paise BIGINT NOT NULL,
          created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
          approved_at TIMESTAMP WITH TIME ZONE,
          rejected_by UUID REFERENCES users(id) ON DELETE RESTRICT,
          rejected_at TIMESTAMP WITH TIME ZONE,
          reject_reason TEXT,
          file_sha256 VARCHAR(64),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT chk_batch_maker_checker CHECK (approved_by IS NULL OR approved_by <> created_by)
        );
        CREATE INDEX IF NOT EXISTS idx_payout_batches_status ON payout_batches (status, created_at DESC);
      `);
    },
  },
  {
    // Guest dispute fields used by PATCH /api/bookings and the admin disputes page. No earlier
    // migration created them, so raising a dispute failed on every migrated database.
    // Additive; IF NOT EXISTS keeps it a no-op where they were added by hand.
    version: "20261206_019",
    name: "booking_dispute_columns",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE bookings
          ADD COLUMN IF NOT EXISTS dispute_reason VARCHAR(200),
          ADD COLUMN IF NOT EXISTS dispute_ticket VARCHAR(20),
          ADD COLUMN IF NOT EXISTS dispute_notes TEXT,
          ADD COLUMN IF NOT EXISTS dispute_opened_at TIMESTAMP WITH TIME ZONE;
      `);
    },
  },
  {
    // admin_team_members is the only source of admin identity/role. It was previously created
    // lazily by /api/admin/team (DDL from the app role) and auto-seeded with ACTIVE admins.
    // Same columns as that lazy definition; IF NOT EXISTS keeps an existing table and its rows.
    // NO seed rows: add the first super admin with scripts/seed-super-admin.ts.
    version: "20261206_020",
    name: "admin_team_members_table",
    up: async (client: any) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS admin_team_members (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          email VARCHAR(255) UNIQUE NOT NULL,
          phone VARCHAR(50),
          admin_role VARCHAR(50) NOT NULL DEFAULT 'OPS_INSPECTOR',
          status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
          department VARCHAR(100) DEFAULT 'Operations',
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          last_active_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    // Check-in confirmation: the host (or an admin) records the real arrival time. A host payout
    // becomes eligible 24h after checked_in_at (or at check-out if nobody confirms arrival).
    // Also settles the status spelling on 'Checked-in' (some code wrote 'CheckedIn').
    version: "20261206_021",
    name: "booking_check_in_confirmation",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE bookings
          ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMP WITH TIME ZONE,
          ADD COLUMN IF NOT EXISTS checked_in_by UUID REFERENCES users(id) ON DELETE RESTRICT,
          ADD COLUMN IF NOT EXISTS check_in_source VARCHAR(10),
          ADD COLUMN IF NOT EXISTS no_show_reported_at TIMESTAMP WITH TIME ZONE,
          ADD COLUMN IF NOT EXISTS no_show_reported_by UUID REFERENCES users(id) ON DELETE RESTRICT;
        DO $$ BEGIN
          ALTER TABLE bookings ADD CONSTRAINT chk_bookings_check_in_source
            CHECK (check_in_source IS NULL OR check_in_source IN ('HOST', 'ADMIN'));
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;
        UPDATE bookings SET status = 'Checked-in' WHERE status IN ('CheckedIn', 'checked_in', 'Checked-In');
        CREATE INDEX IF NOT EXISTS idx_bookings_checked_in_at ON bookings (checked_in_at) WHERE status = 'Checked-in';
      `);
    },
  },
  {
    // KYC review queue: identity/document review status per host, reviewed by an admin (step-up,
    // maker-checker). Also removes full ID numbers ("docNumber") that hosts' browsers stored inside
    // kyc_documents: only the masked last 4 ("docNumberMasked") may be kept (CLAUDE.md §6, §16).
    version: "20261207_022",
    name: "host_kyc_review_status",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE host_profiles
          ADD COLUMN IF NOT EXISTS kyc_status VARCHAR(20) NOT NULL DEFAULT 'NOT_SUBMITTED',
          ADD COLUMN IF NOT EXISTS kyc_submitted_at TIMESTAMP WITH TIME ZONE,
          ADD COLUMN IF NOT EXISTS kyc_reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
          ADD COLUMN IF NOT EXISTS kyc_reviewed_at TIMESTAMP WITH TIME ZONE,
          ADD COLUMN IF NOT EXISTS kyc_rejection_reason VARCHAR(500);
        DO $$ BEGIN
          ALTER TABLE host_profiles ADD CONSTRAINT chk_host_profiles_kyc_status
            CHECK (kyc_status IN ('NOT_SUBMITTED', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'));
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;
        UPDATE host_profiles
        SET kyc_status = CASE
              WHEN admin_approved THEN 'APPROVED'
              WHEN jsonb_typeof(kyc_documents) = 'array' AND jsonb_array_length(kyc_documents) > 0 THEN 'PENDING_REVIEW'
              ELSE 'NOT_SUBMITTED'
            END,
            kyc_submitted_at = COALESCE(kyc_submitted_at, updated_at)
        WHERE kyc_status = 'NOT_SUBMITTED';
        UPDATE host_profiles
        SET kyc_documents = (
          SELECT COALESCE(jsonb_agg(
                   (elem - 'docNumber') || CASE
                     WHEN elem ? 'docNumber' AND length(regexp_replace(elem->>'docNumber', '[^A-Za-z0-9]', '', 'g')) > 0
                     THEN jsonb_build_object('docNumberMasked',
                            '••••' || right(regexp_replace(elem->>'docNumber', '[^A-Za-z0-9]', '', 'g'), 4))
                     ELSE '{}'::jsonb
                   END), '[]'::jsonb)
          FROM jsonb_array_elements(kyc_documents) AS elem
        )
        WHERE jsonb_typeof(kyc_documents) = 'array'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(kyc_documents) AS e WHERE e ? 'docNumber');
        CREATE INDEX IF NOT EXISTS idx_host_profiles_kyc_status ON host_profiles (kyc_status, kyc_submitted_at);
      `);
    },
  },
  {
    version: "20261207_023",
    name: "admin_dispatch_logs_table",
    up: async (client: any) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS admin_dispatch_logs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_ref VARCHAR(64),
          recipient_name VARCHAR(255) NOT NULL,
          recipient_role VARCHAR(32) NOT NULL DEFAULT 'Guest',
          recipient_contact VARCHAR(255) NOT NULL,
          channel VARCHAR(32) NOT NULL DEFAULT 'Email',
          template_name VARCHAR(255) NOT NULL DEFAULT 'Direct Support Communication',
          stay_title VARCHAR(255),
          destination VARCHAR(255),
          status VARCHAR(32) NOT NULL DEFAULT 'Sent',
          payload_summary TEXT,
          full_body TEXT NOT NULL,
          dispatched_by VARCHAR(255),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_admin_dispatch_logs_created ON admin_dispatch_logs(created_at DESC);
      `);
    },
  },  {
    // The booking engine (src/lib/bookings/service.ts) writes these columns, but they were only
    // ever created by scripts/phase2-migration.mjs and earlier ad-hoc scripts, which were deleted.
    // Production (checked 2026-12-07) lacks them, so every checkout hold insert failed.
    // Additive only: new nullable columns + room_types table. Nothing existing is changed.
    version: "20261207_024",
    name: "restore_booking_engine_columns",
    up: async (client: any) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS room_types (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          name VARCHAR(255) NOT NULL,
          description TEXT,
          max_occupancy INT NOT NULL DEFAULT 2,
          adult_capacity INT NOT NULL DEFAULT 2,
          child_capacity INT NOT NULL DEFAULT 1,
          total_inventory INT NOT NULL DEFAULT 1,
          base_price NUMERIC(10, 2) NOT NULL,
          cleaning_fee NUMERIC(10, 2) DEFAULT 0.00,
          amenities TEXT[] DEFAULT '{}',
          photos TEXT[] DEFAULT '{}',
          active BOOLEAN DEFAULT true,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_room_types_property_id ON room_types(property_id);
        CREATE INDEX IF NOT EXISTS idx_room_types_active ON room_types(active);

        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS room_type_id UUID REFERENCES room_types(id) ON DELETE SET NULL;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS stay_id VARCHAR(100);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS property_title VARCHAR(255);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS stay_name VARCHAR(255);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS category VARCHAR(100);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS city VARCHAR(100);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS state VARCHAR(100);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS address TEXT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS landmark TEXT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cover_image TEXT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS guest_avatar TEXT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS host_name VARCHAR(255);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS host_avatar TEXT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS host_phone VARCHAR(50);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS nights INT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS base_price NUMERIC(10, 2);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cleaning_fee NUMERIC(10, 2) DEFAULT 0.00;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS guest_fee NUMERIC(10, 2);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS guest_fee_gst NUMERIC(10, 2);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS host_fee NUMERIC(10, 2);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS host_fee_gst NUMERIC(10, 2);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS net_host_payout NUMERIC(10, 2);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS escrow_settles_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS meal_plan TEXT;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS aadhaar_verified BOOLEAN DEFAULT false;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS id_type VARCHAR(100);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS id_number VARCHAR(100);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS price_snapshot JSONB;
        CREATE INDEX IF NOT EXISTS idx_bookings_razorpay_order_id ON bookings(razorpay_order_id);
      `);
    },
  },
  {
    // Admin can suspend a host or block a guest. Additive: new columns with safe defaults.
    version: "20261208_025",
    name: "user_account_suspension",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_by VARCHAR(255);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS suspension_reason TEXT;
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_account_status') THEN
            ALTER TABLE users ADD CONSTRAINT chk_users_account_status
              CHECK (account_status IN ('ACTIVE', 'SUSPENDED'));
          END IF;
        END $$;
        CREATE INDEX IF NOT EXISTS idx_users_account_status ON users(account_status);

        -- Listing status before an admin suspended the host, so reinstating restores it.
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS status_before_suspension VARCHAR(50);
      `);
    },
  },
  {
    // Host declares whether the property is also on other booking sites (Airbnb, Booking.com ...).
    // Payana has no channel manager: properties listed elsewhere can be double-booked unless the
    // host blocks those dates here. Admin records that they checked before approving.
    // Additive; NULL = listing created before this question existed.
    version: "20261208_026",
    name: "property_other_listings_declaration",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS listed_elsewhere BOOLEAN;
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS other_listing_urls TEXT[] NOT NULL DEFAULT '{}';
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS other_listings_checked_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS other_listings_checked_by VARCHAR(255);
      `);
    },
  },
  {
    // POST /api/properties (host "Submit for review"), the calendar blocks route and the host
    // listings query use these columns, but no earlier migration created them: on a database
    // built only from this file, creating a listing failed with "column does not exist".
    // Additive and IF NOT EXISTS, so it is a no-op where they already exist.
    version: "20261208_027",
    name: "properties_listing_form_columns",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS landmark TEXT;
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS wifi_speed_mbps INT;
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS zero_chore_guarantee BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS host_name VARCHAR(255);
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS host_phone VARCHAR(50);
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS cancellation_policy TEXT;
      `);
    },
  },
  {
    // Host calendar blocks store their reason in inventory_allocations.notes (POST and GET
    // /api/properties/[id]/blocks), but the column was never created: blocking a date failed and
    // the host calendar could not load blocks. Additive; no-op where it exists.
    version: "20261208_028",
    name: "inventory_allocations_notes",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE inventory_allocations ADD COLUMN IF NOT EXISTS notes TEXT;
      `);
    },
  },
  {
    // Guest-host chat, one conversation per booking. Messages are a permanent record (disputes):
    // a trigger refuses UPDATE, DELETE and TRUNCATE for every role, including the owner.
    // Retention: kept indefinitely for now. TODO(counsel): retention period for chat messages.
    // Additive only.
    version: "20261209_029",
    name: "guest_host_chat",
    up: async (client: any) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS conversations (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE RESTRICT,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
          last_message_at TIMESTAMP WITH TIME ZONE,
          guest_last_read_at TIMESTAMP WITH TIME ZONE,
          host_last_read_at TIMESTAMP WITH TIME ZONE,
          guest_notified_at TIMESTAMP WITH TIME ZONE,
          host_notified_at TIMESTAMP WITH TIME ZONE,
          reported_at TIMESTAMP WITH TIME ZONE,
          reported_by UUID,
          reported_by_role VARCHAR(10),
          report_reason TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_conversations_reported ON conversations(reported_at) WHERE reported_at IS NOT NULL;

        CREATE TABLE IF NOT EXISTS conversation_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
          sender_id UUID NOT NULL,
          sender_role VARCHAR(10) NOT NULL CHECK (sender_role IN ('guest', 'host')),
          body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_conversation_messages_conv ON conversation_messages(conversation_id, created_at);

        CREATE OR REPLACE FUNCTION block_chat_message_mutation() RETURNS TRIGGER AS $$
        BEGIN
          RAISE EXCEPTION 'Chat messages are a permanent record (only INSERT is permitted).';
        END;
        $$ LANGUAGE plpgsql;

        DROP TRIGGER IF EXISTS trg_block_chat_message_change ON conversation_messages;
        CREATE TRIGGER trg_block_chat_message_change
          BEFORE UPDATE OR DELETE ON conversation_messages
          FOR EACH ROW EXECUTE FUNCTION block_chat_message_mutation();

        DROP TRIGGER IF EXISTS trg_block_chat_message_truncate ON conversation_messages;
        CREATE TRIGGER trg_block_chat_message_truncate
          BEFORE TRUNCATE ON conversation_messages
          FOR EACH STATEMENT EXECUTE FUNCTION block_chat_message_mutation();
      `);
    },
  },
  {
    // Support inbox: guests and hosts open tickets, staff reply (with internal notes).
    // Ticket messages are a permanent record (trigger refuses UPDATE/DELETE/TRUNCATE).
    // Retention: kept indefinitely for now. TODO(counsel): retention period for support tickets.
    // Additive only.
    version: "20261209_030",
    name: "support_inbox",
    up: async (client: any) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS support_tickets (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          ticket_ref VARCHAR(20) NOT NULL UNIQUE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          user_role VARCHAR(10) NOT NULL CHECK (user_role IN ('guest', 'host')),
          booking_id UUID REFERENCES bookings(id) ON DELETE RESTRICT,
          category VARCHAR(30) NOT NULL,
          subject VARCHAR(150) NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'WAITING_ON_USER', 'RESOLVED')),
          assigned_to UUID,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
          last_user_message_at TIMESTAMP WITH TIME ZONE,
          last_staff_reply_at TIMESTAMP WITH TIME ZONE,
          user_last_read_at TIMESTAMP WITH TIME ZONE,
          resolved_at TIMESTAMP WITH TIME ZONE
        );
        CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS support_ticket_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE RESTRICT,
          author_id UUID NOT NULL,
          author_kind VARCHAR(10) NOT NULL CHECK (author_kind IN ('user', 'staff')),
          internal_note BOOLEAN NOT NULL DEFAULT false,
          body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
          CHECK (NOT internal_note OR author_kind = 'staff')
        );
        CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket ON support_ticket_messages(ticket_id, created_at);

        CREATE OR REPLACE FUNCTION block_support_message_mutation() RETURNS TRIGGER AS $$
        BEGIN
          RAISE EXCEPTION 'Support messages are a permanent record (only INSERT is permitted).';
        END;
        $$ LANGUAGE plpgsql;

        DROP TRIGGER IF EXISTS trg_block_support_message_change ON support_ticket_messages;
        CREATE TRIGGER trg_block_support_message_change
          BEFORE UPDATE OR DELETE ON support_ticket_messages
          FOR EACH ROW EXECUTE FUNCTION block_support_message_mutation();

        DROP TRIGGER IF EXISTS trg_block_support_message_truncate ON support_ticket_messages;
        CREATE TRIGGER trg_block_support_message_truncate
          BEFORE TRUNCATE ON support_ticket_messages
          FOR EACH STATEMENT EXECUTE FUNCTION block_support_message_mutation();
      `);
    },
  },
  {
    // Saved stays (wishlist) on the server, so they follow the guest to any device.
    // Not a financial record: removing a stay or an account removes its saves.
    // Additive only.
    version: "20261209_031",
    name: "wishlist_items",
    up: async (client: any) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS wishlist_items (
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
          PRIMARY KEY (user_id, property_id)
        );
        CREATE INDEX IF NOT EXISTS idx_wishlist_items_user ON wishlist_items(user_id, created_at DESC);
      `);
    },
  },
  {
    // Guest lifecycle emails (pre-arrival reminder, review request): when each was sent,
    // so every booking gets each email at most once. Additive only.
    version: "20261209_032",
    name: "booking_guest_email_markers",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pre_arrival_email_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS review_request_email_at TIMESTAMP WITH TIME ZONE;
      `);
    },
  },
  {
    version: "20261210_035",
    name: "google_place_id_on_properties",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE properties ADD COLUMN IF NOT EXISTS google_place_id VARCHAR(255);
      `);
    },
  },
  {
    version: "20261212_036",
    name: "users_avatar_url",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
      `);
    },
  },
  {
    // Password sign-in (guests, hosts, and admins as first factor before TOTP).
    // One scrypt hash per user (src/lib/password.ts); NULL = no password set yet,
    // the account keeps signing in with an email code. Additive only.
    version: "20261212_037",
    name: "users_password_hash",
    up: async (client: any) => {
      await client.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMP WITH TIME ZONE;
      `);
    },
  },
];
/** Masks an email for migration output: "s****@payana.in". Never prints the full address. */
export function maskEmailForLog(email: string | null | undefined): string {
  const value = String(email || "");
  const at = value.indexOf("@");
  if (at <= 0) return "(no email)";
  return `${value[0]}****${value.slice(at)}`;
}

/**
 * Maps every users.role = 'admin' (any casing) to an explicit named role:
 * 'super_admin' only for emails listed exactly in SUPER_ADMIN_EMAILS, otherwise 'support'.
 * Same for admin_team_members.admin_role ('SUPER_ADMIN' / 'SUPPORT_AGENT').
 * Revokes the remapped users' sessions (their session tokens still carry the old role).
 * Prints old → new role per row with masked emails. Refuses to run if legacy rows exist but
 * SUPER_ADMIN_EMAILS is empty, so the owner cannot be silently downgraded.
 */
export async function remapLegacyAdminRoles(
  client: { query: (text: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number | null }> },
  superAdminEmailsRaw: string,
  log: (line: string) => void
): Promise<{ users: number; teamMembers: number; sessionsRevoked: number }> {
  const superAdminEmails = superAdminEmailsRaw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const legacyUsers = await client.query(
    `SELECT id, email, role FROM users WHERE LOWER(TRIM(role)) = 'admin' ORDER BY created_at NULLS LAST, id`
  );

  const teamTableExists = await client.query(
    `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'admin_team_members') AS exists`
  );
  const legacyTeam = teamTableExists.rows[0]?.exists
    ? await client.query(
        `SELECT id, email, admin_role FROM admin_team_members WHERE LOWER(TRIM(admin_role)) = 'admin' ORDER BY id`
      )
    : { rows: [] as any[] };

  const total = legacyUsers.rows.length + legacyTeam.rows.length;
  log(`[Migration 20261205_017] legacy 'admin' rows found: users=${legacyUsers.rows.length}, admin_team_members=${legacyTeam.rows.length}`);

  if (total > 0 && superAdminEmails.length === 0) {
    throw new Error(
      "SUPER_ADMIN_EMAILS is empty but legacy 'admin' rows exist. Set SUPER_ADMIN_EMAILS (comma-separated) for this " +
        "migration run so super admins are not downgraded to 'support'. Nothing was changed."
    );
  }

  let sessionsRevoked = 0;
  for (const row of legacyUsers.rows) {
    const email = String(row.email || "").trim().toLowerCase();
    const newRole = superAdminEmails.includes(email) ? "super_admin" : "support";
    await client.query(`UPDATE users SET role = $1 WHERE id = $2`, [newRole, row.id]);
    const revoked = await client.query(
      `UPDATE sessions SET revoked = true WHERE user_id::text = $1 AND revoked IS DISTINCT FROM true`,
      [String(row.id)]
    );
    sessionsRevoked += revoked.rowCount || 0;
    log(`[Migration 20261205_017] user ${row.id} (${maskEmailForLog(email)}): role '${row.role}' -> '${newRole}'`);
  }

  for (const row of legacyTeam.rows) {
    const email = String(row.email || "").trim().toLowerCase();
    const newRole = superAdminEmails.includes(email) ? "SUPER_ADMIN" : "SUPPORT_AGENT";
    await client.query(`UPDATE admin_team_members SET admin_role = $1 WHERE id = $2`, [newRole, row.id]);
    log(`[Migration 20261205_017] team member ${row.id} (${maskEmailForLog(email)}): admin_role '${row.admin_role}' -> '${newRole}'`);
  }

  log(`[Migration 20261205_017] remapped users=${legacyUsers.rows.length}, team members=${legacyTeam.rows.length}, sessions revoked=${sessionsRevoked}`);
  return { users: legacyUsers.rows.length, teamMembers: legacyTeam.rows.length, sessionsRevoked };
}

export async function runMigrations() {
  if (!process.env.DATABASE_URL) {
    console.warn("DATABASE_URL is not set. Skipping migrations.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        applied_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    for (const migration of MIGRATIONS) {
      const check = await client.query(
        `SELECT version FROM schema_migrations WHERE version = $1`,
        [migration.version]
      );

      if (check.rows.length === 0) {
        console.log(`Running migration: ${migration.version} - ${migration.name}...`);
        await client.query("BEGIN");
        try {
          await migration.up(client);
          await client.query(
            `INSERT INTO schema_migrations (version, name) VALUES ($1, $2)`,
            [migration.version, migration.name]
          );
          await client.query("COMMIT");
          console.log(`✓ Applied migration ${migration.version}`);
        } catch (err) {
          await client.query("ROLLBACK");
          console.error(`✗ Migration ${migration.version} failed:`, err);
          throw err;
        }
      } else {
        console.log(`- Migration ${migration.version} already applied.`);
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  runMigrations()
    .then(() => {
      console.log("All migrations finished successfully.");
      process.exit(0);
    })
    .catch((err) => {
      console.error("Migration error:", err);
      process.exit(1);
    });
}

