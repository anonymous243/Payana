import { Client } from "pg";
import { decryptTotpSecret, encryptTotpSecret } from "../src/lib/totp";

/**
 * scripts/rotate-mfa-key.ts
 * Re-encrypts all user MFA TOTP secrets when rotating MFA_ENCRYPTION_KEY.
 * Usage:
 * OLD_MFA_KEY="<old_base64_key>" NEW_MFA_KEY="<new_base64_key>" NEW_KEY_VERSION="v2" npx tsx scripts/rotate-mfa-key.ts
 */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data.trim()));
    process.stdin.on("error", () => resolve(""));
  });
}

export async function rotateMfaEncryptionKey() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error("DATABASE_URL is required to run the MFA key rotation script.");
  }

  let oldKeyRaw = process.env.OLD_MFA_KEY;
  let newKeyRaw = process.env.NEW_MFA_KEY;
  const newVersion = process.env.NEW_KEY_VERSION || "v2";

  // Requirement 8e: read from env or stdin
  if (!oldKeyRaw || !newKeyRaw) {
    const stdinContent = await readStdin();
    if (stdinContent) {
      try {
        const parsed = JSON.parse(stdinContent);
        oldKeyRaw = oldKeyRaw || parsed.oldKey || parsed.OLD_MFA_KEY;
        newKeyRaw = newKeyRaw || parsed.newKey || parsed.NEW_MFA_KEY;
      } catch {
        const lines = stdinContent.split("\n").map((l) => l.trim()).filter(Boolean);
        if (lines.length >= 2) {
          oldKeyRaw = oldKeyRaw || lines[0];
          newKeyRaw = newKeyRaw || lines[1];
        }
      }
    }
  }

  if (!oldKeyRaw || !newKeyRaw) {
    throw new Error("Both OLD_MFA_KEY and NEW_MFA_KEY must be provided via environment variables or JSON/lines via stdin.");
  }

  const oldKey = Buffer.from(oldKeyRaw, "base64");
  const newKey = Buffer.from(newKeyRaw, "base64");

  if (oldKey.length !== 32 || newKey.length !== 32) {
    throw new Error("Both OLD_MFA_KEY and NEW_MFA_KEY must decode to exactly 32 bytes.");
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  console.log(`🔐 Starting MFA TOTP Key Rotation (Migrating to version: ${newVersion})...`);

  try {
    await client.query("BEGIN;");

    const mfaRows = await client.query(`
      SELECT id, user_id, totp_secret_encrypted, iv, auth_tag
      FROM user_mfa
      FOR UPDATE;
    `);

    console.log(`Found ${mfaRows.rows.length} MFA credentials to re-encrypt.`);
    let rotatedCount = 0;

    for (const row of mfaRows.rows) {
      // 1. Decrypt using OLD key
      const plainSecret = decryptTotpSecret(
        row.totp_secret_encrypted,
        row.iv,
        row.auth_tag,
        oldKey
      );

      // 2. Encrypt using NEW key and new version tag
      const reEncrypted = encryptTotpSecret(plainSecret, newVersion, newKey);

      // 3. Verify decryption succeeds with new key before committing
      const verifyPlain = decryptTotpSecret(
        reEncrypted.cipherText,
        reEncrypted.iv,
        reEncrypted.authTag,
        newKey
      );

      if (verifyPlain !== plainSecret) {
        throw new Error(`Integrity check failed for user_mfa ID: ${row.id}`);
      }

      // 4. Update the database record
      await client.query(
        `UPDATE user_mfa
         SET totp_secret_encrypted = $1, iv = $2, auth_tag = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $4;`,
        [reEncrypted.cipherText, reEncrypted.iv, reEncrypted.authTag, row.id]
      );

      rotatedCount++;
    }

    await client.query("COMMIT;");
    console.log(`✓ Successfully rotated and verified ${rotatedCount} MFA credentials to version ${newVersion}.`);
    return { rotatedCount, newVersion };
  } catch (err: any) {
    await client.query("ROLLBACK;");
    console.error("MFA Key rotation failed and was rolled back:", err);
    throw err;
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith("rotate-mfa-key.ts")) {
  rotateMfaEncryptionKey()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
