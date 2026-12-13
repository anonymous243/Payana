-- ==============================================================================
-- PAYANA INCREMENTAL DML GRANTS: NEW MIGRATION TABLES FOR APP RUNTIME ROLE
-- ==============================================================================
-- This script contains grants only. It does not alter passwords, schemas, or roles.
-- Example invocation:
-- psql -v ON_ERROR_STOP=1 "${OWNER_DATABASE_URL}" -f scripts/grant-new-tables.sql

GRANT USAGE ON SCHEMA public TO payana_app;

DO $$
BEGIN
  -- 0. room_types (migration 20261207_024): host-managed room inventory
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'room_types') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE room_types TO payana_app;
  END IF;

  -- 1. Grant DML on cancellation_policies
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'cancellation_policies') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE cancellation_policies TO payana_app;
  END IF;

  -- 2. Grant DML on cancellation_policy_tiers
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'cancellation_policy_tiers') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE cancellation_policy_tiers TO payana_app;
  END IF;

  -- 3. Grant DML on gst_slabs (Piece C1)
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'gst_slabs') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE gst_slabs TO payana_app;
  END IF;

  -- 4. Payout batches (migration 20261206_018): financial record, never deleted by the app
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payout_batches') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE payout_batches TO payana_app;
    REVOKE DELETE, TRUNCATE ON TABLE payout_batches FROM payana_app;
  END IF;

  -- 5. Payouts are cancelled with a reason, never deleted (migration 20261206_018)
  -- Admin team (migration 20261206_020): members are deactivated, never deleted by the app.
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'admin_team_members') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE admin_team_members TO payana_app;
    REVOKE DELETE, TRUNCATE ON TABLE admin_team_members FROM payana_app;
  END IF;

  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payouts') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE payouts TO payana_app;
    REVOKE DELETE, TRUNCATE ON TABLE payouts FROM payana_app;
  END IF;

  -- 6. Guest-host chat (migration 20261209_029): messages append-only, conversations never deleted
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'conversations') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE conversations TO payana_app;
    REVOKE DELETE, TRUNCATE ON TABLE conversations FROM payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'conversation_messages') THEN
    GRANT SELECT, INSERT ON TABLE conversation_messages TO payana_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE conversation_messages FROM payana_app;
  END IF;

  -- 7. Support inbox (migration 20261209_030): messages append-only, tickets never deleted
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'support_tickets') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE support_tickets TO payana_app;
    REVOKE DELETE, TRUNCATE ON TABLE support_tickets FROM payana_app;
  END IF;
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'support_ticket_messages') THEN
    GRANT SELECT, INSERT ON TABLE support_ticket_messages TO payana_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE support_ticket_messages FROM payana_app;
  END IF;

  -- 8. Saved stays (migration 20261209_031): guests add and remove their own saves
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'wishlist_items') THEN
    GRANT SELECT, INSERT, DELETE ON TABLE wishlist_items TO payana_app;
    REVOKE UPDATE, TRUNCATE ON TABLE wishlist_items FROM payana_app;
  END IF;
END
$$;
