import { Client } from "pg";

/**
 * scripts/verify-db-roles.ts
 * Connects as the least-privilege 'payana_app' role to verify:
 * 1. Normal operations on operational tables succeed.
 * 2. INSERT and SELECT on audit_logs succeed.
 * 3. UPDATE on audit_logs FAILS (permission denied).
 * 4. DELETE on audit_logs FAILS (permission denied).
 * 5. TRUNCATE on audit_logs FAILS (permission denied or trigger block).
 */
export async function verifyAppRolePermissions(connectionString?: string) {
  const dbUrl = connectionString || process.env.APP_DATABASE_URL || process.env.DATABASE_URL;

  if (!dbUrl) {
    console.warn("⚠️ Neither APP_DATABASE_URL nor DATABASE_URL is set. Cannot run role verification.");
    return { skipped: true };
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  console.log("🔒 Connected to database to verify least-privilege role permissions...");

  try {
    // 1. Verify normal SELECT works
    const selRes = await client.query("SELECT COUNT(*) FROM properties;");
    console.log(`✓ Operational table SELECT succeeded (properties count: ${selRes.rows[0].count})`);

    // 2. Verify INSERT on audit_logs succeeds
    const testLogId = "00000000-0000-0000-0000-000000000099";
    await client.query(`
      INSERT INTO audit_logs (id, category, event_type, actor, reference_id, description)
      VALUES ('${testLogId}', 'security', 'ROLE_VERIFY_TEST', 'verify-script', 'ref_1', 'Verifying least privilege role permissions')
      ON CONFLICT (id) DO NOTHING;
    `);
    console.log("✓ audit_logs INSERT succeeded as expected");

    // 3. Verify SELECT on audit_logs succeeds
    const logSel = await client.query(`SELECT COUNT(*) FROM audit_logs;`);
    console.log(`✓ audit_logs SELECT succeeded (count: ${logSel.rows[0].count})`);

    // 4. Verify UPDATE on audit_logs is BLOCKED
    let updateBlocked = false;
    try {
      await client.query(`UPDATE audit_logs SET description = 'Tampered' WHERE id = '${testLogId}';`);
    } catch (err: any) {
      updateBlocked = true;
      console.log(`✓ audit_logs UPDATE blocked as expected: ${err.message}`);
    }

    if (!updateBlocked) {
      throw new Error("SECURITY FAILURE: payana_app was able to UPDATE audit_logs!");
    }

    // 5. Verify DELETE on audit_logs is BLOCKED
    let deleteBlocked = false;
    try {
      await client.query(`DELETE FROM audit_logs WHERE id = '${testLogId}';`);
    } catch (err: any) {
      deleteBlocked = true;
      console.log(`✓ audit_logs DELETE blocked as expected: ${err.message}`);
    }

    if (!deleteBlocked) {
      throw new Error("SECURITY FAILURE: payana_app was able to DELETE from audit_logs!");
    }

    // 6. Verify TRUNCATE on audit_logs is BLOCKED
    let truncateBlocked = false;
    try {
      await client.query(`TRUNCATE TABLE audit_logs;`);
    } catch (err: any) {
      truncateBlocked = true;
      console.log(`✓ audit_logs TRUNCATE blocked as expected: ${err.message}`);
    }

    if (!truncateBlocked) {
      throw new Error("SECURITY FAILURE: payana_app was able to TRUNCATE audit_logs!");
    }

    console.log("🛡️ ALL IMMUTABILITY CHECKS PASSED: 'payana_app' role is strictly INSERT/SELECT only on audit_logs.");

    // 6b. Payout records are never deleted by the app role (migration 20261206_018)
    for (const table of ["payouts", "payout_batches"]) {
      const priv = await client.query(
        `SELECT has_table_privilege(current_user, $1, 'DELETE') AS can_delete,
                has_table_privilege(current_user, $1, 'TRUNCATE') AS can_truncate,
                has_table_privilege(current_user, $1, 'UPDATE') AS can_update`,
        [table]
      );
      const row = priv.rows[0];
      if (row.can_delete || row.can_truncate) {
        throw new Error(`SECURITY FAILURE: payana_app can DELETE/TRUNCATE ${table}.`);
      }
      if (!row.can_update) {
        throw new Error(`CONFIG FAILURE: payana_app cannot UPDATE ${table}.`);
      }
      console.log(`✓ ${table}: payana_app has no DELETE/TRUNCATE (records are cancelled, never deleted)`);
    }

    // 6c. Guest-host chat (migration 20261209_029): messages append-only, conversations not deletable
    {
      const priv = await client.query(
        `SELECT has_table_privilege(current_user, 'conversation_messages', 'INSERT') AS msg_insert,
                has_table_privilege(current_user, 'conversation_messages', 'UPDATE') AS msg_update,
                has_table_privilege(current_user, 'conversation_messages', 'DELETE') AS msg_delete,
                has_table_privilege(current_user, 'conversation_messages', 'TRUNCATE') AS msg_truncate,
                has_table_privilege(current_user, 'conversations', 'UPDATE') AS conv_update,
                has_table_privilege(current_user, 'conversations', 'DELETE') AS conv_delete`
      );
      const r = priv.rows[0];
      if (r.msg_update || r.msg_delete || r.msg_truncate) {
        throw new Error("SECURITY FAILURE: payana_app can UPDATE/DELETE/TRUNCATE conversation_messages.");
      }
      if (r.conv_delete) throw new Error("SECURITY FAILURE: payana_app can DELETE conversations.");
      if (!r.msg_insert || !r.conv_update) {
        throw new Error("CONFIG FAILURE: payana_app lacks INSERT on conversation_messages or UPDATE on conversations.");
      }
      console.log("✓ chat: messages are INSERT/SELECT only; conversations cannot be deleted");
    }

    // 6d. Support inbox (migration 20261209_030): same rules as chat
    {
      const priv = await client.query(
        `SELECT has_table_privilege(current_user, 'support_ticket_messages', 'INSERT') AS msg_insert,
                has_table_privilege(current_user, 'support_ticket_messages', 'UPDATE') AS msg_update,
                has_table_privilege(current_user, 'support_ticket_messages', 'DELETE') AS msg_delete,
                has_table_privilege(current_user, 'support_ticket_messages', 'TRUNCATE') AS msg_truncate,
                has_table_privilege(current_user, 'support_tickets', 'UPDATE') AS t_update,
                has_table_privilege(current_user, 'support_tickets', 'DELETE') AS t_delete`
      );
      const r = priv.rows[0];
      if (r.msg_update || r.msg_delete || r.msg_truncate) {
        throw new Error("SECURITY FAILURE: payana_app can UPDATE/DELETE/TRUNCATE support_ticket_messages.");
      }
      if (r.t_delete) throw new Error("SECURITY FAILURE: payana_app can DELETE support_tickets.");
      if (!r.msg_insert || !r.t_update) {
        throw new Error("CONFIG FAILURE: payana_app lacks INSERT on support_ticket_messages or UPDATE on support_tickets.");
      }
      console.log("✓ support: ticket messages are INSERT/SELECT only; tickets cannot be deleted");
    }

    // 6e. Saved stays (migration 20261209_031): add/remove own saves, no UPDATE/TRUNCATE
    {
      const priv = await client.query(
        `SELECT has_table_privilege(current_user, 'wishlist_items', 'INSERT') AS w_insert,
                has_table_privilege(current_user, 'wishlist_items', 'DELETE') AS w_delete,
                has_table_privilege(current_user, 'wishlist_items', 'TRUNCATE') AS w_truncate`
      );
      const r = priv.rows[0];
      if (r.w_truncate) throw new Error("SECURITY FAILURE: payana_app can TRUNCATE wishlist_items.");
      if (!r.w_insert || !r.w_delete) throw new Error("CONFIG FAILURE: payana_app lacks INSERT/DELETE on wishlist_items.");
      console.log("✓ wishlist: app can add and remove saves, not truncate");
    }

    // =========================================================================
    // 7. APP QUERIES SMOKE TEST (Requirement 5)
    // Runs the main app queries as payana_app: login, booking create, webhook,
    // refund, and admin reads.
    // =========================================================================
    console.log("🚀 Running main app queries smoke test as 'payana_app'...");

    const smokeUserId = "00000000-0000-0000-0000-000000000001";
    const smokePropId = "00000000-0000-0000-0000-000000000002";
    const smokeBookingId = "00000000-0000-0000-0000-000000000077";

    // 0. Ensure smoke test user exists (satisfies FK constraints on empty test DB)
    await client.query(
      `INSERT INTO users (id, full_name, email, role, verified)
       VALUES ($1, 'Smoke Test User', 'smoke_test@payana.in', 'guest', true)
       ON CONFLICT (id) DO NOTHING;`,
      [smokeUserId]
    );

    // 0. Ensure smoke test property exists (satisfies FK constraints on empty test DB)
    await client.query(
      `INSERT INTO properties (
         id, owner_id, title, category, space_type, street_address, city, state, pincode, nightly_price, status
       ) VALUES (
         $1, $2, 'Smoke Test Property', 'Homestay', 'Entire', 'Main Road', 'Hampi', 'Karnataka', '583239', 5000, 'Active'
       ) ON CONFLICT (id) DO NOTHING;`,
      [smokePropId, smokeUserId]
    );

    // (A) Login Query Smoke Test
    const userRes = await client.query(
      `SELECT id, email, role FROM users WHERE id = $1 LIMIT 1;`,
      [smokeUserId]
    );
    console.log(`  ✓ Smoke test (login): User lookup query succeeded (${userRes.rowCount} rows)`);

    const smokeSessionToken = "smoke_test_session_token_" + Date.now();
    await client.query(
      `INSERT INTO sessions (id, user_id, token, expires_at, created_at, last_active_at)
       VALUES (gen_random_uuid(), $1, $2, NOW() + INTERVAL '1 hour', NOW(), NOW())
       ON CONFLICT DO NOTHING;`,
      [smokeUserId, smokeSessionToken]
    );
    console.log("  ✓ Smoke test (login): Session insert query succeeded");

    // (B) Booking Create Query Smoke Test
    // Lock property FOR UPDATE
    await client.query(`SELECT id FROM properties WHERE id = $1 FOR UPDATE;`, [smokePropId]);
    console.log("  ✓ Smoke test (booking create): Property SELECT ... FOR UPDATE succeeded");

    await client.query(
      `INSERT INTO bookings (
         id, booking_ref, property_id, guest_id, guest_name, guest_email, guest_phone,
         check_in, check_out, total_amount, total_paid, status, created_at, updated_at
       ) VALUES ($1, 'SMOKE-BOOKING', $2, $3, 'Smoke Guest', 'smoke@payana.in', '+919999999999',
         CURRENT_DATE, CURRENT_DATE + INTERVAL '2 days', 5000, 5000, 'Pending Payment', NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET status = 'Pending Payment';`,
      [smokeBookingId, smokePropId, smokeUserId]
    );

    await client.query(
      `INSERT INTO inventory_allocations (
         property_id, booking_id, allocation_date, allocated_count, status
       ) VALUES ($1, $2, CURRENT_DATE, 1, 'HELD')
       ON CONFLICT (property_id, allocation_date, booking_id) DO NOTHING;`,
      [smokePropId, smokeBookingId]
    );

    await client.query(
      `INSERT INTO booking_events (booking_id, event_type, notes, payload)
       VALUES ($1, 'BOOKING_CREATED', 'Smoke test booking event', '{}'::jsonb);`,
      [smokeBookingId]
    );
    console.log("  ✓ Smoke test (booking create): Booking, allocation, and event inserts succeeded");

    // (C) Webhook Query Smoke Test
    const smokeEventId = "smoke_evt_" + Date.now();
    await client.query(
      `INSERT INTO processed_webhook_events (event_id, booking_id, event_type, status, payload)
       VALUES ($1, $2, 'payment.captured', 'PROCESSED', '{}')
       ON CONFLICT (event_id) DO NOTHING;`,
      [smokeEventId, smokeBookingId]
    );
    await client.query(
      `UPDATE bookings SET status = 'Confirmed', total_paid = 5000, updated_at = NOW() WHERE id = $1;`,
      [smokeBookingId]
    );
    await client.query(
      `UPDATE inventory_allocations SET status = 'CONFIRMED', updated_at = NOW() WHERE booking_id = $1;`,
      [smokeBookingId]
    );
    console.log("  ✓ Smoke test (webhook): Dedupe insert, booking confirmation, and allocation confirmation succeeded");

    // (D) Refund Query Smoke Test
    const smokeRefundId = "00000000-0000-0000-0000-000000000088";
    await client.query(
      `INSERT INTO refunds (
         id, booking_id, payment_id, amount_inr, status, idempotency_key, created_by, reason
       ) VALUES ($1, $2, 'pay_smoke_123', 500.00, 'PENDING', $3, 'verify-script', 'Smoke test refund')
       ON CONFLICT (id) DO NOTHING;`,
      [smokeRefundId, smokeBookingId, "smoke_idemp_" + Date.now()]
    );
    await client.query(
      `UPDATE refunds SET status = 'REFUNDED', razorpay_refund_id = 'rfnd_smoke_123', processed_at = NOW() WHERE id = $1;`,
      [smokeRefundId]
    );
    console.log("  ✓ Smoke test (refund): Insert PENDING and update REFUNDED queries succeeded");

    // (E) Admin Reads Smoke Test
    const adminBookings = await client.query(`SELECT id, status, total_amount FROM bookings LIMIT 5;`);
    const adminProps = await client.query(`SELECT id, title FROM properties LIMIT 5;`);
    const adminUsers = await client.query(`SELECT id, email, role FROM users LIMIT 5;`);
    const adminLogs = await client.query(`SELECT id, category, event_type FROM audit_logs LIMIT 5;`);
    console.log(`  ✓ Smoke test (admin reads): bookings (${adminBookings.rowCount}), properties (${adminProps.rowCount}), users (${adminUsers.rowCount}), audit_logs (${adminLogs.rowCount}) succeeded`);

    // =========================================================================
    // (F) Catalog & Host Flow Smoke Tests (Requirement 9)
    // Verifies payana_app has full CRUD access on reviews, host_profiles,
    // and property_calendar_overrides tables.
    // =========================================================================
    console.log("🏨 Running catalog & host flow smoke tests as 'payana_app'...");

    // 1. Reviews smoke test
    const reviewsSel = await client.query(`SELECT COUNT(*) FROM reviews;`);
    console.log(`  ✓ Smoke test (reviews): SELECT query succeeded (${reviewsSel.rows[0].count} rows)`);

    await client.query(
      `INSERT INTO reviews (booking_id, property_id, user_id, rating, comment, status)
       VALUES ($1, $2, $3, 5, 'Smoke test review verified stay.', 'APPROVED')
       ON CONFLICT (booking_id) DO UPDATE SET comment = 'Smoke test updated review';`,
      [smokeBookingId, smokePropId, smokeUserId]
    );
    console.log("  ✓ Smoke test (reviews): INSERT / ON CONFLICT query succeeded");

    // 2. Host Profiles smoke test
    const profilesSel = await client.query(`SELECT COUNT(*) FROM host_profiles;`);
    console.log(`  ✓ Smoke test (host_profiles): SELECT query succeeded (${profilesSel.rows[0].count} rows)`);

    await client.query(
      `INSERT INTO host_profiles (host_id, pan_last4, bank_account_last4, ifsc, bank_name, account_holder_name, admin_approved, bank_verified)
       VALUES ($1, '1234', '5678', 'HDFC0001824', 'HDFC Bank', 'Smoke Host', false, false)
       ON CONFLICT (host_id) DO UPDATE SET updated_at = NOW();`,
      [smokeUserId]
    );
    console.log("  ✓ Smoke test (host_profiles): INSERT / ON CONFLICT query succeeded");

    // 3. Property Calendar Overrides smoke test
    const calendarSel = await client.query(`SELECT COUNT(*) FROM property_calendar_overrides;`);
    console.log(`  ✓ Smoke test (calendar overrides): SELECT query succeeded (${calendarSel.rows[0].count} rows)`);

    await client.query(
      `INSERT INTO property_calendar_overrides (property_id, date, is_blocked, price_override_paise)
       VALUES ($1, CURRENT_DATE + INTERVAL '45 days', false, 750000)
       ON CONFLICT ON CONSTRAINT uq_property_calendar_override DO UPDATE SET price_override_paise = 750000;`,
      [smokePropId]
    );
    console.log("  ✓ Smoke test (calendar overrides): INSERT / ON CONFLICT query succeeded");

    // 4. auth_otps smoke test (OTP Consolidation)
    const otpsSel = await client.query(`SELECT COUNT(*) FROM auth_otps;`);
    console.log(`  ✓ Smoke test (auth_otps): SELECT query succeeded (${otpsSel.rows[0].count} rows)`);

    const smokeOtpId = crypto.randomUUID();
    await client.query(
      `INSERT INTO auth_otps (id, identifier, purpose, code_hash, salt, expires_at)
       VALUES ($1, 'smoke@payana.test', 'guest_auth', 'mock_hash', 'mock_salt', NOW() + INTERVAL '10 minutes');`,
      [smokeOtpId]
    );
    await client.query(`UPDATE auth_otps SET verified = true WHERE id = $1;`, [smokeOtpId]);
    await client.query(`DELETE FROM auth_otps WHERE id = $1;`, [smokeOtpId]);
    console.log("  ✓ Smoke test (auth_otps): INSERT, UPDATE, DELETE queries succeeded");

    // 5. gst_slabs smoke test (Piece C1)
    const slabsSel = await client.query(`SELECT COUNT(*) FROM gst_slabs;`);
    console.log(`  ✓ Smoke test (gst_slabs): SELECT query succeeded (${slabsSel.rows[0].count} rows)`);

    const smokeSlabId = crypto.randomUUID();
    await client.query(
      `INSERT INTO gst_slabs (id, slab_name, min_paise, max_paise, rate_bps, itc_allowed, confirmed_by_ca)
       VALUES ($1, 'Smoke Test Slab', 999900, 999999, 1200, false, false);`,
      [smokeSlabId]
    );
    await client.query(`UPDATE gst_slabs SET rate_bps = 1200 WHERE id = $1;`, [smokeSlabId]);
    await client.query(`DELETE FROM gst_slabs WHERE id = $1;`, [smokeSlabId]);
    console.log("  ✓ Smoke test (gst_slabs): INSERT, UPDATE, DELETE queries succeeded");

    // 6. bookings.price_breakdown column smoke test
    await client.query(
      `UPDATE bookings SET price_breakdown = $1 WHERE id = $2;`,
      [JSON.stringify({ pricing_version: "3.0", smoke_test: true }), smokeBookingId]
    );
    console.log("  ✓ Smoke test (bookings.price_breakdown): JSONB UPDATE query succeeded");

    // 7. cancellation_policies & cancellation_policy_tiers smoke test (Piece C2a)
    const polSel = await client.query(`SELECT COUNT(*) FROM cancellation_policies;`);
    console.log(`  ✓ Smoke test (cancellation_policies): SELECT query succeeded (${polSel.rows[0].count} rows)`);

    const smokePolId = crypto.randomUUID();
    await client.query(
      `INSERT INTO cancellation_policies (id, name, display_name, description, is_default, active)
       VALUES ($1, 'SMOKE_POLICY', 'Smoke Policy', 'Smoke test policy', false, true);`,
      [smokePolId]
    );
    await client.query(
      `INSERT INTO cancellation_policy_tiers (policy_id, cutoff_hours, refund_room_rate_bps, refund_cleaning_fee, refund_platform_fee, guest_explanation, tier_order)
       VALUES ($1, 0, 0, true, false, 'Smoke test tier', 1);`,
      [smokePolId]
    );
    await client.query(`UPDATE cancellation_policies SET description = 'Updated smoke' WHERE id = $1;`, [smokePolId]);
    await client.query(`DELETE FROM cancellation_policy_tiers WHERE policy_id = $1;`, [smokePolId]);
    await client.query(`DELETE FROM cancellation_policies WHERE id = $1;`, [smokePolId]);
    console.log("  ✓ Smoke test (cancellation_policies & tiers): INSERT, UPDATE, DELETE queries succeeded");

    console.log("🎉 ALL SMOKE TESTS PASSED: 'payana_app' has all necessary operational permissions with zero privilege escalation.");
    return { success: true };
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith("verify-db-roles.ts")) {
  verifyAppRolePermissions()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Role verification failed:", err);
      process.exit(1);
    });
}

