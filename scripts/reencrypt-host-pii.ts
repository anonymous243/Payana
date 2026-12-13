import { Client } from "pg";
import crypto from "crypto";
import readline from "readline";

/**
 * scripts/reencrypt-host-pii.ts
 * 
 * Re-encrypts existing host PAN and Bank Account records in PostgreSQL host_profiles table.
 * Supports zero-downtime key rotation from version v1 to v2 (or custom versions).
 * 
 * Key sources (in order of priority):
 * 1. CLI flags: --old-key <key> --new-key <key> [--new-version <v2>] [--batch-size <100>] [--dry-run]
 * 2. Environment variables: OLD_PII_KEY, NEW_PII_KEY, NEW_PII_VERSION
 * 3. Stdin JSON: { "oldKey": "...", "newKey": "...", "newVersion": "v2" }
 */

interface ReencryptOptions {
  oldKey: string;
  newKey: string;
  newVersion: string;
  batchSize: number;
  dryRun: boolean;
  connectionString?: string;
}

function parseKeyToBuffer(keyStr: string, name: string): Buffer {
  if (!keyStr || !keyStr.trim()) {
    throw new Error(`Missing required key: ${name}`);
  }
  const clean = keyStr.trim();
  const rawBase64 = Buffer.from(clean, "base64");
  if (rawBase64.length === 32) return rawBase64;
  const rawUtf8 = Buffer.from(clean, "utf8");
  if (rawUtf8.length === 32) return rawUtf8;
  throw new Error(`${name} must decode to exactly 32 bytes (base64 or 32 raw chars).`);
}

function decryptWithKey(ciphertext: string, key: Buffer): string {
  if (!ciphertext) return "";
  const parts = ciphertext.split(":");
  if (parts.length !== 4) {
    throw new Error(`Malformed ciphertext format (expected 4 parts): ${ciphertext.slice(0, 15)}...`);
  }
  const [, ivHex, authTagHex, encrypted] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

function encryptWithKey(plaintext: string, key: Buffer, version: string): string {
  if (!plaintext) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");
  const ivHex = iv.toString("hex");
  return `${version}:${ivHex}:${authTag}:${encrypted}`;
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => {
      resolve(data.trim());
    });
  });
}

export async function runReencryption(options: ReencryptOptions) {
  const oldBuffer = parseKeyToBuffer(options.oldKey, "oldKey");
  const newBuffer = parseKeyToBuffer(options.newKey, "newKey");

  if (oldBuffer.equals(newBuffer)) {
    throw new Error("Old key and new key are identical. Key rotation requires distinct keys.");
  }

  const dbUrl = options.connectionString || process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error("DATABASE_URL is not set.");
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  console.log(`\n======================================================`);
  console.log(`🔒 PAYANA HOST PII RE-ENCRYPTION UTILITY`);
  console.log(`Target Version: ${options.newVersion}`);
  console.log(`Batch Size:     ${options.batchSize}`);
  console.log(`Dry Run Mode:   ${options.dryRun ? "YES (No changes will be saved)" : "NO (Live DB update)"}`);
  console.log(`======================================================\n`);

  try {
    const res = await client.query(`
      SELECT host_id, pan_encrypted, bank_account_encrypted, pan_last4, bank_account_last4
      FROM host_profiles
      WHERE pan_encrypted IS NOT NULL OR bank_account_encrypted IS NOT NULL;
    `);

    const rows = res.rows;
    console.log(`Found ${rows.length} host profile(s) to process.`);

    let successCount = 0;
    let skippedCount = 0;
    let errorCount = 0;

    for (const row of rows) {
      const hostId = row.host_id;
      try {
        let updatedPanEncrypted = row.pan_encrypted;
        let updatedBankEncrypted = row.bank_account_encrypted;

        // Re-encrypt PAN
        if (row.pan_encrypted) {
          const parts = row.pan_encrypted.split(":");
          const currentVersion = parts[0];
          if (currentVersion === options.newVersion) {
            console.log(`[Host ${hostId}] PAN already encrypted with target version ${options.newVersion}. Skipping PAN.`);
          } else {
            const rawPan = decryptWithKey(row.pan_encrypted, oldBuffer);
            updatedPanEncrypted = encryptWithKey(rawPan, newBuffer, options.newVersion);
          }
        }

        // Re-encrypt Bank Account
        if (row.bank_account_encrypted) {
          const parts = row.bank_account_encrypted.split(":");
          const currentVersion = parts[0];
          if (currentVersion === options.newVersion) {
            console.log(`[Host ${hostId}] Bank Account already encrypted with target version ${options.newVersion}. Skipping Bank Account.`);
          } else {
            const rawBank = decryptWithKey(row.bank_account_encrypted, oldBuffer);
            updatedBankEncrypted = encryptWithKey(rawBank, newBuffer, options.newVersion);
          }
        }

        if (updatedPanEncrypted === row.pan_encrypted && updatedBankEncrypted === row.bank_account_encrypted) {
          skippedCount++;
          continue;
        }

        if (!options.dryRun) {
          await client.query(
            `UPDATE host_profiles 
             SET pan_encrypted = $1, bank_account_encrypted = $2, updated_at = NOW() 
             WHERE host_id = $3;`,
            [updatedPanEncrypted, updatedBankEncrypted, hostId]
          );
        }

        successCount++;
        console.log(`✓ [Host ${hostId}] Re-encrypted successfully -> ${options.newVersion}`);
      } catch (rowErr: any) {
        errorCount++;
        console.error(`✗ [Host ${hostId}] Error re-encrypting: ${rowErr.message}`);
      }
    }

    console.log(`\n======================================================`);
    console.log(`RE-ENCRYPTION SUMMARY:`);
    console.log(`  Total:     ${rows.length}`);
    console.log(`  Success:   ${successCount}`);
    console.log(`  Skipped:   ${skippedCount}`);
    console.log(`  Errors:    ${errorCount}`);
    console.log(`======================================================\n`);

    return { total: rows.length, success: successCount, skipped: skippedCount, errors: errorCount };
  } finally {
    await client.end();
  }
}

// CLI Execution Entry Point
async function main() {
  const args = process.argv.slice(2);

  // Security Defense: Strictly reject keys passed via command line flags
  if (args.includes("--old-key") || args.includes("--new-key")) {
    console.error("FATAL SECURITY ERROR: Passing encryption keys via command-line arguments (--old-key / --new-key) is prohibited.");
    console.error("CLI arguments are visible in process tables (ps aux), /proc, and shell history.");
    console.error("Please supply keys via environment variables (OLD_PII_KEY, NEW_PII_KEY) or pipe via stdin.");
    process.exit(1);
  }

  let oldKey = process.env.OLD_PII_KEY || "";
  let newKey = process.env.NEW_PII_KEY || "";
  let newVersion = process.env.NEW_PII_VERSION || "v2";
  let batchSize = 100;
  let dryRun = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--new-version" && args[i + 1]) newVersion = args[++i];
    else if (args[i] === "--batch-size" && args[i + 1]) batchSize = parseInt(args[++i], 10) || 100;
    else if (args[i] === "--dry-run") dryRun = true;
  }

  // If not provided in environment variables, check stdin
  if (!oldKey || !newKey) {
    const stdinContent = await readStdin();
    if (stdinContent) {
      try {
        const parsed = JSON.parse(stdinContent);
        if (parsed.oldKey) oldKey = parsed.oldKey;
        if (parsed.newKey) newKey = parsed.newKey;
        if (parsed.newVersion) newVersion = parsed.newVersion;
        if (parsed.batchSize) batchSize = parsed.batchSize;
        if (parsed.dryRun !== undefined) dryRun = parsed.dryRun;
      } catch {
        // Plaintext lines: line 1 = oldKey, line 2 = newKey
        const lines = stdinContent.split("\n").map((l) => l.trim()).filter(Boolean);
        if (lines.length >= 2) {
          oldKey = lines[0];
          newKey = lines[1];
        }
      }
    }
  }

  if (!oldKey || !newKey) {
    console.error("Usage: OLD_PII_KEY=<key> NEW_PII_KEY=<key> npx tsx scripts/reencrypt-host-pii.ts [--new-version v2] [--dry-run]");
    console.error("Or pipe JSON via stdin: echo '{\"oldKey\":\"...\",\"newKey\":\"...\"}' | npx tsx scripts/reencrypt-host-pii.ts");
    process.exit(1);
  }

  await runReencryption({ oldKey, newKey, newVersion, batchSize, dryRun });
}

if (process.argv[1]?.endsWith("reencrypt-host-pii.ts")) {
  main().catch((err) => {
    console.error("Fatal re-encryption failure:", err);
    process.exit(1);
  });
}
