import { Client } from "pg";

/**
 * scripts/reset-admin-mfa.ts
 * 
 * Resets an administrator's MFA configuration in PostgreSQL user_mfa.
 * Reads owner DB URL from environment (MIGRATION_DATABASE_URL or DATABASE_URL).
 * 
 * SECURITY MANDATE (Item 4):
 * - Keys are NEVER printed to stdout or logs.
 * - Revokes ALL active sessions for that admin in the sessions table.
 * - Writes an audit entry to audit_logs (ADMIN_MFA_RESET).
 * 
 * Usage:
 *   ADMIN_EMAIL=admin@payana.in DATABASE_URL=... npx tsx scripts/reset-admin-mfa.ts
 *   npx tsx scripts/reset-admin-mfa.ts --email admin@payana.in
 */

async function main() {
  const args = process.argv.slice(2);
  let email = process.env.ADMIN_EMAIL || "";

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--email" && args[i + 1]) email = args[++i].trim().toLowerCase();
  }

  if (!email) {
    console.error("Usage: ADMIN_EMAIL=<email> npx tsx scripts/reset-admin-mfa.ts");
    console.error("Or pass flag: npx tsx scripts/reset-admin-mfa.ts --email <email>");
    process.exit(1);
  }

  const dbUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error("FATAL: Neither MIGRATION_DATABASE_URL nor DATABASE_URL is set in environment.");
    process.exit(1);
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  console.log(`\n======================================================`);
  console.log(`🔒 PAYANA ADMIN MFA RESET UTILITY`);
  console.log(`Target Administrator: ${email}`);
  console.log(`Database: Connected`);
  console.log(`======================================================\n`);

  try {
    // 1. Look up user by email
    const userRes = await client.query(
      `SELECT id, email, full_name, role FROM users WHERE LOWER(email) = $1 LIMIT 1;`,
      [email]
    );

    if (userRes.rows.length === 0) {
      console.error(`✗ Error: User with email '${email}' not found in database.`);
      process.exit(1);
    }

    const user = userRes.rows[0];
    const userId = user.id;

    // 2. Clear / Reset user_mfa record
    const mfaRes = await client.query(
      `DELETE FROM user_mfa WHERE user_id::text = $1 RETURNING id;`,
      [String(userId)]
    );

    // 3. Revoke all active sessions for this admin (Force immediate logout)
    const sessionRes = await client.query(
      `UPDATE sessions 
       SET revoked = true, last_active_at = NOW() 
       WHERE user_id::text = $1;`,
      [String(userId)]
    );

    // 4. Record immutable security audit log entry
    await client.query(
      `INSERT INTO audit_logs (category, event_type, actor, reference_id, description, metadata, created_at)
       VALUES ('security', 'ADMIN_MFA_RESET', 'scripts/reset-admin-mfa.ts', $1, $2, $3, NOW());`,
      [
        String(userId),
        `Admin MFA reset executed via CLI utility for ${email}. Active sessions revoked. Forced re-enrollment on next login.`,
        JSON.stringify({
          email,
          revokedSessionsCount: sessionRes.rowCount || 0,
          mfaRecordsCleared: mfaRes.rowCount || 0,
          resetBy: "cli_runner",
        }),
      ]
    );

    console.log(`✓ Admin verified: ${user.full_name || email} (${user.role})`);
    console.log(`✓ user_mfa record deleted / cleared (${mfaRes.rowCount || 0} record removed).`);
    console.log(`✓ Active sessions revoked: ${sessionRes.rowCount || 0} session(s) marked revoked.`);
    console.log(`✓ Audit log entry recorded (ADMIN_MFA_RESET).`);
    console.log(`✓ On next login, administrator will be forced to enroll fresh TOTP MFA.`);

    console.log(`\n======================================================`);
    console.log(`🎉 MFA RESET & SESSION REVOCATION COMPLETE`);
    console.log(`======================================================\n`);
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith("reset-admin-mfa.ts")) {
  main().catch((err) => {
    console.error("Fatal MFA reset error:", err.message);
    process.exit(1);
  });
}
