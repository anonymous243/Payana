/**
 * Payana Explicit Development & Demo Seeding Script
 * Run manually via: npm run seed
 * 
 * Never invoked automatically in production code paths.
 */

import { sql } from "../src/lib/db";

async function runSeed() {
  if (!sql) {
    console.error("❌ Cannot seed: DATABASE_URL is not configured.");
    process.exit(1);
  }

  console.log("🌱 Starting explicit development database seeding...");

  try {
    // 1. Seed demo properties if empty
    const [propCount] = await sql`SELECT COUNT(*) as count FROM properties;`;
    if (Number(propCount?.count || 0) === 0) {
      console.log("Inserting demo heritage homestays...");
      await sql`
        INSERT INTO properties (
          title, category, space_type, inventory_model, street_address, city, state, pincode, nightly_price, cover_photo, description
        ) VALUES 
        (
          'Agastya Lake Heritage Haveli', 'Haveli & Heritage', 'Entire Place', 'ENTIRE_PROPERTY',
          'Agastya Lake Road, Near Badami Cave Temples', 'Badami', 'Karnataka', '587201',
          9600.00, 'https://images.unsplash.com/photo-1566073771259-6a8506099945?q=80&w=1200',
          'Historic lakefront haveli with cliffside stone carving views.'
        ),
        (
          'Bettageri Estate 1892 Plantation Bungalow', 'Plantations', 'Entire Place', 'ENTIRE_PROPERTY',
          'Stuart Hill Post, Bettageri Plantation', 'Madikeri, Coorg', 'Karnataka', '571201',
          14500.00, 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?q=80&w=1200',
          'Century-old British colonial estate house set inside high-altitude Arabica coffee trails.'
        )
        ON CONFLICT DO NOTHING;
      `;
    }

    console.log("✅ Development database seed completed successfully.");
    process.exit(0);
  } catch (err: any) {
    console.error("❌ Seeding failed:", err.message);
    process.exit(1);
  }
}

runSeed();

