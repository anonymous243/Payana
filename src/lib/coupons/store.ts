import { sql } from "@/lib/db";

export interface Coupon {
  id: string;
  code: string;
  description: string;
  discountType: "PERCENTAGE" | "FLAT";
  discountValue: number;
  minBookingAmount: number;
  maxDiscountCap: number; // e.g. ₹1,500 max cap for 10%
  maxRedemptions: number;
  redemptionsCount: number;
  active: boolean;
  expiresAt: string;
  createdAt: string;
}

// Default In-Memory / Seed Coupons for Payana
let IN_MEMORY_COUPONS: Coupon[] = [
  {
    id: "coup-1",
    code: "PAYANA10",
    description: "10% Welcome Discount for exploring India with Payana",
    discountType: "PERCENTAGE",
    discountValue: 10,
    minBookingAmount: 3000,
    maxDiscountCap: 1500,
    maxRedemptions: 500,
    redemptionsCount: 84,
    active: true,
    expiresAt: "2026-12-31T23:59:59Z",
    createdAt: "2026-11-01T00:00:00Z",
  },
  {
    id: "coup-2",
    code: "HAMPI500",
    description: "Flat ₹500 instant off on Hampi heritage stays & havelis",
    discountType: "FLAT",
    discountValue: 500,
    minBookingAmount: 2500,
    maxDiscountCap: 500,
    maxRedemptions: 250,
    redemptionsCount: 62,
    active: true,
    expiresAt: "2026-11-30T23:59:59Z",
    createdAt: "2026-11-01T00:00:00Z",
  },
  {
    id: "coup-3",
    code: "FIRSTSTAY",
    description: "Flat ₹1,000 off on your first authentic Indian homestay",
    discountType: "FLAT",
    discountValue: 1000,
    minBookingAmount: 5000,
    maxDiscountCap: 1000,
    maxRedemptions: 300,
    redemptionsCount: 147,
    active: true,
    expiresAt: "2026-12-31T23:59:59Z",
    createdAt: "2026-11-01T00:00:00Z",
  },
  {
    id: "coup-4",
    code: "MONSOON20",
    description: "20% Monsoon getaway discount for Goa and Kerala retreats",
    discountType: "PERCENTAGE",
    discountValue: 20,
    minBookingAmount: 6000,
    maxDiscountCap: 2500,
    maxRedemptions: 100,
    redemptionsCount: 99,
    active: false, // Expired / Inactive demo
    expiresAt: "2026-10-31T23:59:59Z",
    createdAt: "2026-10-01T00:00:00Z",
  },
];

export async function getAllCoupons(): Promise<Coupon[]> {
  if (sql) {
    try {
      // Ensure table exists in database
      await sql`
        CREATE TABLE IF NOT EXISTS coupons (
          id VARCHAR(100) PRIMARY KEY,
          code VARCHAR(50) UNIQUE NOT NULL,
          description TEXT,
          discount_type VARCHAR(20) NOT NULL,
          discount_value NUMERIC(10, 2) NOT NULL,
          min_booking_amount NUMERIC(10, 2) DEFAULT 0,
          max_discount_cap NUMERIC(10, 2) DEFAULT 0,
          max_redemptions INT DEFAULT 1000,
          redemptions_count INT DEFAULT 0,
          active BOOLEAN DEFAULT true,
          expires_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `;

      const rows = await sql`SELECT * FROM coupons ORDER BY created_at DESC;`;
      if (rows.length > 0) {
        return rows.map((r: any) => ({
          id: r.id,
          code: r.code,
          description: r.description,
          discountType: r.discount_type,
          discountValue: parseFloat(r.discount_value),
          minBookingAmount: parseFloat(r.min_booking_amount),
          maxDiscountCap: parseFloat(r.max_discount_cap),
          maxRedemptions: r.max_redemptions,
          redemptionsCount: r.redemptions_count,
          active: r.active,
          expiresAt: r.expires_at,
          createdAt: r.created_at,
        }));
      }
    } catch (err) {
      console.warn("Coupons DB table query error (using memory store):", err);
    }
  }

  return [...IN_MEMORY_COUPONS];
}

export async function createCoupon(data: Omit<Coupon, "id" | "redemptionsCount" | "createdAt">): Promise<Coupon> {
  const newCoupon: Coupon = {
    ...data,
    id: `coup-${Date.now()}`,
    code: data.code.trim().toUpperCase(),
    redemptionsCount: 0,
    createdAt: new Date().toISOString(),
  };

  if (sql) {
    try {
      await sql`
        INSERT INTO coupons (
          id, code, description, discount_type, discount_value,
          min_booking_amount, max_discount_cap, max_redemptions,
          redemptions_count, active, expires_at
        ) VALUES (
          ${newCoupon.id},
          ${newCoupon.code},
          ${newCoupon.description},
          ${newCoupon.discountType},
          ${newCoupon.discountValue},
          ${newCoupon.minBookingAmount},
          ${newCoupon.maxDiscountCap},
          ${newCoupon.maxRedemptions},
          0,
          ${newCoupon.active},
          ${newCoupon.expiresAt}
        );
      `;
    } catch (err) {
      console.warn("Could not insert coupon into DB:", err);
    }
  }

  IN_MEMORY_COUPONS = [newCoupon, ...IN_MEMORY_COUPONS];
  return newCoupon;
}

export async function toggleCouponActive(id: string): Promise<Coupon | null> {
  const coupon = IN_MEMORY_COUPONS.find((c) => c.id === id);
  if (coupon) {
    coupon.active = !coupon.active;
  }

  if (sql) {
    try {
      await sql`UPDATE coupons SET active = NOT active WHERE id = ${id};`;
    } catch (err) {
      console.warn("Could not update coupon active state in DB:", err);
    }
  }

  return coupon || null;
}

export async function deleteCoupon(id: string): Promise<boolean> {
  IN_MEMORY_COUPONS = IN_MEMORY_COUPONS.filter((c) => c.id !== id);

  if (sql) {
    try {
      await sql`DELETE FROM coupons WHERE id = ${id};`;
    } catch (err) {
      console.warn("Could not delete coupon from DB:", err);
    }
  }

  return true;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  discountAmount?: number;
  finalAmount?: number;
  coupon?: Coupon;
}

export async function validateCoupon(code: string, bookingAmount: number): Promise<ValidationResult> {
  const coupons = await getAllCoupons();
  const cleanCode = code.trim().toUpperCase();

  const coupon = coupons.find((c) => c.code === cleanCode);

  if (!coupon) {
    return { valid: false, error: `Coupon code '${cleanCode}' is invalid.` };
  }

  if (!coupon.active) {
    return { valid: false, error: `Coupon '${cleanCode}' is currently paused or inactive.` };
  }

  // Check Expiry Date
  if (new Date(coupon.expiresAt).getTime() < Date.now()) {
    return { valid: false, error: `Coupon '${cleanCode}' expired on ${new Date(coupon.expiresAt).toLocaleDateString("en-IN")}.` };
  }

  // Check Usage Limit
  if (coupon.redemptionsCount >= coupon.maxRedemptions) {
    return { valid: false, error: `Coupon '${cleanCode}' has reached its maximum redemptions limit.` };
  }

  // Check Minimum Spend
  if (bookingAmount < coupon.minBookingAmount) {
    return {
      valid: false,
      error: `Minimum booking total of ₹${coupon.minBookingAmount.toLocaleString("en-IN")} required to apply '${cleanCode}'.`,
    };
  }

  // Calculate Discount Amount
  let discount = 0;
  if (coupon.discountType === "PERCENTAGE") {
    discount = Math.round((bookingAmount * coupon.discountValue) / 100);
    if (coupon.maxDiscountCap > 0 && discount > coupon.maxDiscountCap) {
      discount = coupon.maxDiscountCap;
    }
  } else {
    // FLAT
    discount = coupon.discountValue;
  }

  // Discount cannot exceed booking total
  discount = Math.min(discount, bookingAmount);
  const finalAmount = Math.max(0, bookingAmount - discount);

  return {
    valid: true,
    discountAmount: discount,
    finalAmount,
    coupon,
  };
}

export const validateCouponCode = validateCoupon;

export async function recordCouponUsage(code: string, _discountAmount: number): Promise<void> {
  const cleanCode = code.trim().toUpperCase();
  const index = IN_MEMORY_COUPONS.findIndex((c) => c.code === cleanCode);
  if (index !== -1) {
    IN_MEMORY_COUPONS[index].redemptionsCount += 1;
  }
  if (sql) {
    try {
      await sql`
        UPDATE coupons
        SET redemptions_count = redemptions_count + 1
        WHERE UPPER(code) = ${cleanCode};
      `;
    } catch (err) {
      console.warn("Could not increment coupon redemptions in DB:", err);
    }
  }
}


