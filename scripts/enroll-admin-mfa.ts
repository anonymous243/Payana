import { Client } from "pg";
import readline from "readline";
import { generateTotpEnrollment, verifyTotpCode } from "../src/lib/totp";

/**
 * scripts/enroll-admin-mfa.ts
 * 
 * Enrolls or updates an administrator's MFA configuration in PostgreSQL user_mfa.
 * Reads owner DB URL from environment (MIGRATION_DATABASE_URL or DATABASE_URL).
 * 
 * SECURITY MANDATES:
 * - Requires the admin to enter a valid current TOTP code before setting verified = true.
 * - Prints the setup key ONLY to the terminal on interactive request, NEVER to a file, never to logs.
 * - File exports (--export-file) are strictly prohibited.
 * - Writes an audit entry to audit_logs (ADMIN_MFA_ENROLLED_CLI).
 * 
 * Usage:
 *   ADMIN_EMAIL=admin@payana.in DATABASE_URL=... npx tsx scripts/enroll-admin-mfa.ts
 *   npx tsx scripts/enroll-admin-mfa.ts --email admin@payana.in [--show-key] [--code 123456]
 */

function promptUser(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

export async function enrollAdminMfa(options?: {
  email?: string;
  code?: string;
  showKey?: boolean;
  dbUrl?: string;
}) {
  const email = (options?.email || process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const dbUrl = options?.dbUrl || process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;

  if (!email) {
    throw new Error("Target administrator email is required (pass --email <email> or ADMIN_EMAIL).");
  }

  if (!dbUrl) {
    throw new Error("Neither MIGRATION_DATABASE_URL nor DATABASE_URL is set in environment.");
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  try {
    // 1. Look up user by email
    const userRes = await client.query(
      `SELECT id, email, full_name, role FROM users WHERE LOWER(email) = $1 LIMIT 1;`,
      [email]
    );

    if (userRes.rows.length === 0) {
      throw new Error(`User with email '${email}' not found in database.`);
    }

    const user = userRes.rows[0];
    const userId = user.id;

    // 2. Generate RFC 6238 TOTP Enrollment (encrypted with MFA_ENCRYPTION_KEY)
    const enrollment = generateTotpEnrollment(email);

    // 3. Terminal display on request only (never to a file, never to logs)
    let displayKey = Boolean(options?.showKey) || process.env.SHOW_MFA_KEY === "1";
    if (!displayKey && process.stdin.isTTY && !options?.code) {
      const answer = await promptUser("Display manual setup key in terminal? [y/N]: ");
      if (answer.toLowerCase() === "y" || answer.toLowerCase() === "yes") {
        displayKey = true;
      }
    }

    if (displayKey) {
      console.log(`\n======================================================`);
      console.log(`🔑 ADMIN MFA SETUP CREDENTIALS (TERMINAL SESSION ONLY)`);
      console.log(`======================================================`);
      console.log(`Manual Secret Key: ${enrollment.secretBase32}`);
      console.log(`OTPAUTH URI:       ${enrollment.otpauthUri}`);
      console.log(`======================================================`);
      console.log(`⚠️  Never copy this key to a shared file, screenshot, or logs.\n`);
    } else {
      console.log(`\n[SECURITY NOTICE]: Raw TOTP secret and recovery codes were NOT printed to stdout.`);
      console.log(`Pass --show-key or answer 'y' to prompt to reveal the manual key on request.`);
    }

    // 4. Require the admin to enter a valid current TOTP code before setting verified = true
    let enteredCode = options?.code || process.env.TOTP_CODE || "";
    if (!enteredCode) {
      if (process.stdin.isTTY) {
        enteredCode = await promptUser("Enter the 6-digit code currently shown in your authenticator app to activate: ");
      } else {
        throw new Error("TOTP verification code required. Provide via --code <code> or TOTP_CODE env var in non-interactive sessions.");
      }
    }

    const verifyResult = verifyTotpCode({
      code: enteredCode,
      secretBase32: enrollment.secretBase32,
      window: 1,
    });

    if (!verifyResult.valid) {
      throw new Error(`Invalid or expired TOTP code (${enteredCode}). MFA activation aborted; user_mfa was NOT activated.`);
    }

    // 5. Persist encrypted MFA record in PostgreSQL with verified = true only after TOTP code verification
    await client.query(
      `INSERT INTO user_mfa (
         user_id,
         totp_secret_encrypted,
         iv,
         auth_tag,
         recovery_hashes,
         verified,
         last_used_step,
         created_at,
         updated_at
       ) VALUES ($1, $2, $3, $4, $5, true, $6, NOW(), NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         totp_secret_encrypted = EXCLUDED.totp_secret_encrypted,
         iv = EXCLUDED.iv,
         auth_tag = EXCLUDED.auth_tag,
         recovery_hashes = EXCLUDED.recovery_hashes,
         verified = true,
         last_used_step = EXCLUDED.last_used_step,
         updated_at = NOW();`,
      [
        userId,
        enrollment.encrypted.cipherText,
        enrollment.encrypted.iv,
        enrollment.encrypted.authTag,
        JSON.stringify(enrollment.hashedRecoveryCodes),
        verifyResult.matchedStep,
      ]
    );

    // 6. Record immutable security audit log entry
    await client.query(
      `INSERT INTO audit_logs (category, event_type, actor, reference_id, description, metadata, created_at)
       VALUES ('security', 'ADMIN_MFA_ENROLLED_CLI', 'scripts/enroll-admin-mfa.ts', $1, $2, $3, NOW());`,
      [
        String(userId),
        `Admin MFA enrolled and verified via CLI script for ${email}. Status: active.`,
        JSON.stringify({ email, enrolledBy: "cli_runner", verifiedAtStep: verifyResult.matchedStep }),
      ]
    );

    console.log(`\n✓ Administrator verified: ${user.full_name || email} (${user.role})`);
    console.log(`✓ TOTP verification code confirmed valid.`);
    console.log(`✓ user_mfa record activated (verified = true).`);
    console.log(`✓ Audit log entry recorded (ADMIN_MFA_ENROLLED_CLI).`);

    return {
      success: true,
      userId,
      email,
      verified: true,
    };
  } finally {
    await client.end();
  }
}

async function main() {
  const args = process.argv.slice(2);
  let email = process.env.ADMIN_EMAIL || "";
  let code = process.env.TOTP_CODE || "";
  let showKey = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--email" && args[i + 1]) email = args[++i].trim();
    else if (args[i] === "--code" && args[i + 1]) code = args[++i].trim();
    else if (args[i] === "--show-key") showKey = true;
    else if (args[i] === "--export-file") {
      console.error("SECURITY ERROR: --export-file has been removed. Writing MFA secrets to files is prohibited.");
      process.exit(1);
    }
  }

  if (!email) {
    console.error("Usage: ADMIN_EMAIL=<email> npx tsx scripts/enroll-admin-mfa.ts [--show-key] [--code <code>]");
    console.error("Or pass flag: npx tsx scripts/enroll-admin-mfa.ts --email <email>");
    process.exit(1);
  }

  console.log(`\n======================================================`);
  console.log(`🔒 PAYANA ADMIN MFA ENROLLMENT UTILITY`);
  console.log(`Target Administrator: ${email}`);
  console.log(`Database: Connecting`);
  console.log(`======================================================\n`);

  try {
    await enrollAdminMfa({ email, code, showKey });
    console.log(`\n======================================================`);
    console.log(`🎉 MFA ENROLLMENT COMPLETE`);
    console.log(`======================================================\n`);
  } catch (err: any) {
    console.error(`\n✗ MFA Enrollment Failed: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith("enroll-admin-mfa.ts")) {
  main();
}
