/**
 * scripts/seed-staging.ts
 * 
 * Payana Staging Environment Seeder
 * 
 * STRICT SECURITY INVARIANTS:
 * 1. Strictly refuses to run unless APP_ENV=staging.
 * 2. Strictly refuses to run unless DATABASE_URL matches STAGING_DB_HOST exactly.
 * 3. Creates staging admin WITHOUT hardcoded passwords (uses standard OTP/MFA enrollment).
 * 4. All seeded records use OBVIOUSLY FAKE names, phones, banks, and mock image URLs.
 * 5. Never prints secrets, connection strings, or keys.
 * 
 * Usage:
 *   APP_ENV=staging STAGING_DB_HOST="staging-db:5432/railway" DATABASE_URL=... npx tsx scripts/seed-staging.ts
 */

import { Pool } from "pg";
import { getAppEnv, verifyStagingDatabaseTarget } from "../src/lib/config";
import { encryptPii } from "../src/lib/encryption";
import fs from "fs";
import path from "path";

// Auto-load .env.local or .env if present
function loadEnv() {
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
loadEnv();

export function validateStagingAdminEmail(
  email?: string,
  allowlistRaw?: string
): { valid: boolean; error?: string } {
  const adminEmail = (email || process.env.STAGING_ADMIN_EMAIL || "").trim().toLowerCase();
  if (!adminEmail) {
    return {
      valid: false,
      error:
        "CRITICAL: STAGING_ADMIN_EMAIL environment variable is required to seed staging admin (must be an allowlisted address, refuse to run if unset).",
    };
  }

  // Refuse .invalid domain
  if (adminEmail.endsWith(".invalid")) {
    return {
      valid: false,
      error: `CRITICAL: STAGING_ADMIN_EMAIL cannot use a .invalid address (${adminEmail}). Provide a real administrative email on STAGING_EMAIL_ALLOWLIST for OTP delivery.`,
    };
  }

  const rawList = allowlistRaw ?? process.env.STAGING_EMAIL_ALLOWLIST ?? "";
  const allowlist = rawList
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const isAllowlisted = allowlist.some((entry) => {
    if (entry.startsWith("*@")) {
      const domain = entry.slice(2);
      return adminEmail.endsWith(`@${domain}`);
    }
    return entry === adminEmail;
  });

  if (!isAllowlisted) {
    return {
      valid: false,
      error: `CRITICAL: STAGING_ADMIN_EMAIL (${adminEmail}) is not present on STAGING_EMAIL_ALLOWLIST. Add it to STAGING_EMAIL_ALLOWLIST before seeding.`,
    };
  }

  return { valid: true };
}

export async function seedStaging() {
  const currentAppEnv = getAppEnv();

  // Invariant 1: Strictly refuse unless APP_ENV=staging
  if (currentAppEnv !== "staging") {
    throw new Error(
      `FATAL: scripts/seed-staging.ts can only run when APP_ENV=staging (current APP_ENV: '${currentAppEnv}'). Aborting to protect non-staging environment.`
    );
  }

  const dbUrl = process.env.DATABASE_URL || process.env.MIGRATION_DATABASE_URL || "";
  if (!dbUrl) {
    throw new Error("DATABASE_URL must be configured to seed staging database.");
  }

  // Invariant 2: Positive STAGING_DB_HOST verification
  const dbCheck = verifyStagingDatabaseTarget(dbUrl);
  if (!dbCheck.valid) {
    throw new Error(
      `CRITICAL SAFETY REFUSAL: Staging database verification failed. ${dbCheck.error}`
    );
  }

  // Invariant 3: STAGING_ADMIN_EMAIL must be set and on STAGING_EMAIL_ALLOWLIST (no .invalid)
  const adminEmailCheck = validateStagingAdminEmail();
  if (!adminEmailCheck.valid) {
    throw new Error(adminEmailCheck.error);
  }

  const adminEmail = process.env.STAGING_ADMIN_EMAIL!.trim().toLowerCase();

  // Safe host display (zero secrets/passwords printed)
  const hostMatch = dbUrl.match(/@([^:/]+)/);
  const sanitizedHost = hostMatch ? hostMatch[1] : "localhost";

  console.log("============================================================");
  console.log("🌱 PAYANA STAGING SEEDER");
  console.log(`Environment: APP_ENV=staging`);
  console.log(`Target Database Host: ${sanitizedHost}`);
  console.log(`Verified Match: STAGING_DB_HOST validated`);
  console.log(`Admin Email: ${adminEmail} (Allowlisted)`);
  console.log("============================================================");

  const pool = new Pool({
    connectionString: dbUrl,
    ssl: dbUrl.includes("railway.internal") || dbUrl.includes("localhost")
      ? false
      : { rejectUnauthorized: false },
  });

  const client = await pool.connect();

  try {
    // 1. Seed Staging Super Admin (NO hardcoded password - unenrolled in MFA, ready for web OTP/MFA setup)
    const adminRes = await client.query(
      `INSERT INTO users (full_name, email, role, verified)
       VALUES ('[TEST] Demo Staging Admin', $1, 'super_admin', true)
       ON CONFLICT (email) DO UPDATE SET role = 'super_admin', verified = true
       RETURNING id, email, role;`,
      [adminEmail]
    );
    const adminUser = adminRes.rows[0];

    await client.query(
      `INSERT INTO admin_team_members (name, email, admin_role, status)
       VALUES ('[TEST] Demo Staging Admin', $1, 'SUPER_ADMIN', 'ACTIVE')
       ON CONFLICT (email) DO UPDATE SET admin_role = 'SUPER_ADMIN', status = 'ACTIVE';`,
      [adminEmail]
    );
    console.log(`✓ Staging Admin configured: ${adminUser.email} (Passwordless / MFA enrollment required)`);

    // 2. Seed OBVIOUSLY FAKE Staging Hosts
    const fakeHosts = [
      {
        name: "[TEST] Mock Host Alpha",
        email: "mock.host.alpha@staging.payana.invalid",
        phone: "+910000000001",
        pan: "FAKPA0001F",
        bankAcc: "0000111122223333",
        ifsc: "FAKE0000001",
      },
      {
        name: "[TEST] Mock Host Beta",
        email: "mock.host.beta@staging.payana.invalid",
        phone: "+910000000002",
        pan: "FAKPB0002F",
        bankAcc: "0000444455556666",
        ifsc: "FAKE0000002",
      },
    ];

    const hostUserIds: string[] = [];

    for (const h of fakeHosts) {
      const uRes = await client.query(
        `INSERT INTO users (full_name, email, phone, role, verified)
         VALUES ($1, $2, $3, 'host', true)
         ON CONFLICT (email) DO UPDATE SET role = 'host', verified = true
         RETURNING id;`,
        [h.name, h.email, h.phone]
      );
      const hostId = uRes.rows[0].id;
      hostUserIds.push(hostId);

      // Seed encrypted mock host profile
      const encPan = encryptPii(h.pan);
      const encBank = encryptPii(h.bankAcc);

      await client.query(
        `INSERT INTO host_profiles (
          host_id, pan_encrypted, pan_last4, bank_account_encrypted, bank_account_last4, ifsc, bank_name,
          account_holder_name, admin_approved, bank_verified
        ) VALUES (
          $1, $2, $3, $4, $5, $6, 'Fake Mock Sandbox Bank Ltd.', $7, true, true
        ) ON CONFLICT (host_id) DO UPDATE SET
          admin_approved = true, bank_verified = true;`,
        [
          hostId,
          encPan.cipherText,
          h.pan.slice(-4),
          encBank.cipherText,
          h.bankAcc.slice(-4),
          h.ifsc,
          h.name,
        ]
      );
      console.log(`✓ Fake Host Profile seeded: ${h.name} (${h.email})`);
    }

    // 3. Seed OBVIOUSLY FAKE Staging Properties
    const fakeProperties = [
      {
        hostId: hostUserIds[0],
        title: "[TEST ONLY] Mock Plantation Estate 101",
        category: "Plantations",
        space_type: "Entire Place",
        street_address: "000 Fake Demo Highway, Mock Sector",
        city: "Mock Town",
        state: "Mock State",
        pincode: "000000",
        nightly_price: 10000.00,
        cleaning_fee: 500.00,
        cover_photo: "https://fake.staging.payana.invalid/mock-estate-cover.jpg",
        description: "[STAGING TEST DATA] Completely fake mock stay for automated tests and sandbox verification.",
      },
      {
        hostId: hostUserIds[1],
        title: "[TEST ONLY] Mock Heritage Haveli 202",
        category: "Haveli & Heritage",
        space_type: "Entire Place",
        street_address: "111 Fake Sandbox Alley, Demo Area",
        city: "Demo City",
        state: "Mock State",
        pincode: "000000",
        nightly_price: 8000.00,
        cleaning_fee: 500.00,
        cover_photo: "https://fake.staging.payana.invalid/mock-haveli-cover.jpg",
        description: "[STAGING TEST DATA] Completely fake mock stay for automated tests and sandbox verification.",
      },
    ];

    const propertyIds: string[] = [];

    for (const p of fakeProperties) {
      const propRes = await client.query(
        `INSERT INTO properties (
          title, category, space_type, street_address, city, state, pincode, nightly_price, cleaning_fee,
          cover_photo, description, owner_id, host_id, status
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, 'Active'
        ) RETURNING id;`,
        [
          p.title,
          p.category,
          p.space_type,
          p.street_address,
          p.city,
          p.state,
          p.pincode,
          p.nightly_price,
          p.cleaning_fee,
          p.cover_photo,
          p.description,
          p.hostId,
        ]
      );
      const propId = propRes.rows[0].id;
      propertyIds.push(propId);
      console.log(`✓ Fake Property seeded: "${p.title}"`);
    }

    // 4. Seed OBVIOUSLY FAKE Staging Guest and Realistic Bookings
    const guestRes = await client.query(
      `INSERT INTO users (full_name, email, phone, role, verified)
       VALUES ('[TEST] Mock Fake Guest', 'mock.guest@staging.payana.invalid', '+910000000009', 'guest', true)
       ON CONFLICT (email) DO UPDATE SET verified = true
       RETURNING id;`
    );
    const guestId = guestRes.rows[0].id;

    // Upcoming Confirmed Booking
    await client.query(
      `INSERT INTO bookings (
        booking_ref, property_id, guest_id, check_in, check_out, nights, guests, base_price,
        guest_fee, guest_fee_gst, total_paid, host_fee, host_fee_gst, net_host_payout, status, payment_id
      ) VALUES (
        'STG-MOCK-CONFIRMED-01', $1, $2, CURRENT_DATE + 3, CURRENT_DATE + 6, 3, 2, 30000.00,
        1500.00, 270.00, 31770.00, 1200.00, 216.00, 28584.00, 'Confirmed', 'pay_fake_staging_001'
      ) ON CONFLICT (booking_ref) DO NOTHING;`,
      [propertyIds[0], guestId]
    );

    // Completed Past Booking
    await client.query(
      `INSERT INTO bookings (
        booking_ref, property_id, guest_id, check_in, check_out, nights, guests, base_price,
        guest_fee, guest_fee_gst, total_paid, host_fee, host_fee_gst, net_host_payout, status, payment_id
      ) VALUES (
        'STG-MOCK-COMPLETED-02', $1, $2, CURRENT_DATE - 10, CURRENT_DATE - 8, 2, 2, 16000.00,
        800.00, 144.00, 16944.00, 640.00, 115.20, 15244.80, 'Completed', 'pay_fake_staging_002'
      ) ON CONFLICT (booking_ref) DO NOTHING;`,
      [propertyIds[1], guestId]
    );
    console.log("✓ Sample Staging Bookings (Confirmed & Completed) seeded with fake references");

    console.log("============================================================");
    console.log("🎉 Staging database seeding completed successfully.");
    console.log(`Next steps: Admin can log in at /admin/login using ${adminEmail}`);
    console.log("============================================================");
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("seed-staging.ts")) {
  seedStaging()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("\n❌ Seeding Error:", err.message);
      process.exit(1);
    });
}
