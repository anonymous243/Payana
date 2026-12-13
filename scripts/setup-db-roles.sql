-- ==============================================================================
-- PAYANA DATABASE PERMISSION HARDENING: LEAST-PRIVILEGE APP RUNTIME ROLE
-- ==============================================================================
-- Reads password dynamically from PostgreSQL session variable app.db_password
-- Preserves existing password unless app.force_password_change is set to 'true'
-- Example invocation (create/preserve):
-- psql -v ON_ERROR_STOP=1 -c "SET app.db_password = '${APP_DB_PASSWORD}';" -f scripts/setup-db-roles.sql
-- Example invocation (force password rotation):
-- psql -v ON_ERROR_STOP=1 -c "SET app.db_password = '${APP_DB_PASSWORD}'; SET app.force_password_change = 'true';" -f scripts/setup-db-roles.sql

DO $$
DECLARE
  app_pw text := current_setting('app.db_password', true);
  force_change text := current_setting('app.force_password_change', true);
  role_exists boolean;
BEGIN
  SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'payana_app') INTO role_exists;

  IF NOT role_exists THEN
    IF app_pw IS NULL OR app_pw = '' THEN
      RAISE EXCEPTION 'Role payana_app does not exist. Configuration app.db_password must be provided to create it. Run: SET app.db_password = ''your_password'';';
    END IF;
    EXECUTE format('CREATE ROLE payana_app WITH LOGIN PASSWORD %L', app_pw);
    RAISE NOTICE 'Role payana_app created with specified password.';
  ELSE
    IF force_change = 'true' THEN
      IF app_pw IS NULL OR app_pw = '' THEN
        RAISE EXCEPTION 'Password change requested (app.force_password_change = true) but app.db_password is empty.';
      END IF;
      EXECUTE format('ALTER ROLE payana_app WITH PASSWORD %L', app_pw);
      RAISE NOTICE 'Role payana_app password updated (force flag set).';
    ELSE
      RAISE NOTICE 'Role payana_app already exists. Existing password preserved (set app.force_password_change = true to alter).';
    END IF;
  END IF;
END
$$;

-- 1. Grant Schema Usage and Revoke Schema Mutation Privileges
GRANT USAGE ON SCHEMA public TO payana_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM payana_app;

-- 2. Dynamic DML Grants from information_schema for all existing operational tables
-- Excludes immutable audit_logs and migration ledger schema_migrations
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name NOT IN ('audit_logs', 'schema_migrations')
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO payana_app', t);
  END LOOP;
END
$$;

-- 3. Grant sequence usage from information_schema for all sequences
DO $$
DECLARE
  s text;
BEGIN
  FOR s IN
    SELECT sequence_name
    FROM information_schema.sequences
    WHERE sequence_schema = 'public'
  LOOP
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO payana_app', s);
  END LOOP;
END
$$;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO payana_app;

-- 4. Set future table privileges for migrations executed by owner
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO payana_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO payana_app;

-- Explicit grants for catalog and host flow tables (Requirement 9)
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'reviews') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE reviews TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'host_profiles') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE host_profiles TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'property_calendar_overrides') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE property_calendar_overrides TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'auth_otps') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE auth_otps TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'gst_slabs') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE gst_slabs TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'cancellation_policies') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE cancellation_policies TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'cancellation_policy_tiers') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE cancellation_policy_tiers TO payana_app;
  END IF;
  -- Payout records are cancelled with a reason, never deleted by the app (migration 20261206_018)
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payouts') THEN
    REVOKE DELETE, TRUNCATE ON TABLE payouts FROM payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payout_batches') THEN
    REVOKE DELETE, TRUNCATE ON TABLE payout_batches FROM payana_app;
  END IF;
  -- Guest-host chat (migration 20261209_029): messages are append-only, conversations never deleted
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'conversation_messages') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE conversation_messages FROM payana_app;
    GRANT SELECT, INSERT ON TABLE conversation_messages TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'conversations') THEN
    REVOKE DELETE, TRUNCATE ON TABLE conversations FROM payana_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE conversations TO payana_app;
  END IF;
  -- Support inbox (migration 20261209_030): messages append-only, tickets never deleted
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'support_ticket_messages') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE support_ticket_messages FROM payana_app;
    GRANT SELECT, INSERT ON TABLE support_ticket_messages TO payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'support_tickets') THEN
    REVOKE DELETE, TRUNCATE ON TABLE support_tickets FROM payana_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE support_tickets TO payana_app;
  END IF;
  -- Saved stays (migration 20261209_031)
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'wishlist_items') THEN
    REVOKE UPDATE, TRUNCATE ON TABLE wishlist_items FROM payana_app;
    GRANT SELECT, INSERT, DELETE ON TABLE wishlist_items TO payana_app;
  END IF;
END
$$;

-- ==============================================================================
-- 5. AUDIT LOGS IMMUTABILITY: INSERT & SELECT ONLY FOR APP ROLE
-- ==============================================================================
REVOKE ALL ON TABLE audit_logs FROM payana_app;
GRANT INSERT, SELECT ON TABLE audit_logs TO payana_app;

-- Ensure Statement-Level BEFORE TRUNCATE Trigger exists
CREATE OR REPLACE FUNCTION block_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Mutation prohibited on immutable table audit_logs (only INSERT is permitted).';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_block_audit_log_truncate ON audit_logs;
CREATE TRIGGER trg_block_audit_log_truncate
BEFORE TRUNCATE ON audit_logs
FOR EACH STATEMENT
EXECUTE FUNCTION block_audit_log_mutation();
