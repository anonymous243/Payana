import { Pool } from "pg";
import fs from "fs";
import path from "path";

// Auto-load .env.local or .env if DATABASE_URL or SUPER_ADMIN_EMAILS is unset
function loadEnvFile() {
  for (const file of [".env.local", ".env"]) {
    const fullPath = path.resolve(process.cwd(), file);
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, "utf-8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    }
  }
}
loadEnvFile();

const targetDbUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;

const pool = new Pool({
  connectionString: targetDbUrl,
  ssl: targetDbUrl?.includes("railway.internal") || targetDbUrl?.includes("localhost")
    ? false
    : { rejectUnauthorized: false },
});

export async function seedSuperAdmins() {
  const envEmails = process.env.SUPER_ADMIN_EMAILS;
  if (!envEmails || !envEmails.trim()) {
    console.error("FATAL: SUPER_ADMIN_EMAILS environment variable is required to seed super admin users.");
    console.error("Example usage: SUPER_ADMIN_EMAILS=admin@payana.in,ops@payana.in npx tsx scripts/seed-super-admin.ts");
    process.exit(1);
  }

  const emails = envEmails
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (emails.length === 0) {
    console.error("No valid emails found in SUPER_ADMIN_EMAILS.");
    process.exit(1);
  }

  if (!targetDbUrl) {
    console.error("FATAL: Neither MIGRATION_DATABASE_URL nor DATABASE_URL is set.");
    process.exit(1);
  }

  const client = await pool.connect();
  try {
    console.log("============================================================");
    console.log("PAYANA SUPER ADMIN SEEDING");
    console.log(`Database Host: ${targetDbUrl.split("@")[1]?.split("/")[0] || "localhost"}`);
    console.log(`Target Accounts: ${emails.length}`);
    console.log("============================================================");

    let idx = 1;
    for (const email of emails) {
      const defaultName = email.split("@")[0].replace(/[._-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

      // 1. Upsert in users table
      const userRes = await client.query(
        `INSERT INTO users (full_name, email, role, verified)
         VALUES ($1, $2, 'super_admin', true)
         ON CONFLICT (email) 
         DO UPDATE SET 
           role = 'super_admin',
           verified = true
         RETURNING id, full_name, email, role;`,
        [defaultName, email]
      );

      const user = userRes.rows[0];

      // 2. Upsert in admin_team_members table
      try {
        await client.query(
          `INSERT INTO admin_team_members (name, email, admin_role, status)
           VALUES ($1, $2, 'SUPER_ADMIN', 'ACTIVE')
           ON CONFLICT (email) 
           DO UPDATE SET 
             admin_role = 'SUPER_ADMIN',
             status = 'ACTIVE';`,
          [user.full_name, email]
        );
      } catch (teamErr: any) {
        console.warn(`admin_team_members note for ${email}:`, teamErr.message);
      }

      console.log(`[${idx}/${emails.length}] ✓ Configured: ${email} (ID: ${user.id}, Role: ${user.role})`);
      idx++;
    }

    console.log("============================================================");
    console.log("✓ Seeding complete. All admin identity & roles are strictly database-governed.");
    console.log("Next step: Admins must enroll TOTP via /admin/auth/mfa/setup before full clearance.");
    console.log("============================================================");
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("seed-super-admin.ts")) {
  seedSuperAdmins()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Seeding error:", err);
      process.exit(1);
    });
}

