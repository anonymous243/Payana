-- Payana Production Database Schema (PostgreSQL)

-- 1. Users Table (Strictly segregating 'guest' vs 'host')
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(255) NOT NULL,
  phone VARCHAR(20) UNIQUE,
  email VARCHAR(255) UNIQUE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('guest', 'host')),
  avatar_url TEXT,
  dietary_preference VARCHAR(100) DEFAULT 'Pure Vegetarian',
  needs_high_speed_wifi BOOLEAN DEFAULT true,
  needs_ev_charging BOOLEAN DEFAULT false,
  verified BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Properties Table (Managed by Hosts)
CREATE TABLE IF NOT EXISTS properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id UUID REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(100) NOT NULL,
  space_type VARCHAR(100) DEFAULT 'Entire Place',
  street_address TEXT NOT NULL,
  landmark TEXT,
  city VARCHAR(100) NOT NULL,
  state VARCHAR(100) NOT NULL,
  pincode VARCHAR(20) NOT NULL,
  nightly_price NUMERIC(10, 2) NOT NULL,
  max_guests INT NOT NULL DEFAULT 2,
  bedrooms INT NOT NULL DEFAULT 1,
  beds INT NOT NULL DEFAULT 1,
  bathrooms INT NOT NULL DEFAULT 1,
  amenities TEXT[] DEFAULT '{}',
  cover_photo TEXT NOT NULL,
  photos TEXT[] DEFAULT '{}',
  description TEXT,
  host_story TEXT,
  hosting_style TEXT,
  local_secret TEXT,
  check_in_time VARCHAR(20) DEFAULT '01:00 PM',
  check_out_time VARCHAR(20) DEFAULT '11:00 AM',
  cancellation_policy VARCHAR(100) DEFAULT 'Flexible (100% refund up to 48 hrs before)',
  status VARCHAR(20) DEFAULT 'Active' CHECK (status IN ('Active', 'Snoozed', 'Under Review')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Bookings Table (Guest Ledger & Host 4% Payouts)
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_ref VARCHAR(50) UNIQUE NOT NULL,
  property_id UUID REFERENCES properties(id) ON DELETE CASCADE,
  guest_id UUID REFERENCES users(id) ON DELETE CASCADE,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  nights INT NOT NULL,
  guests INT NOT NULL,
  base_price NUMERIC(10, 2) NOT NULL,
  guest_fee NUMERIC(10, 2) NOT NULL,
  guest_fee_gst NUMERIC(10, 2) NOT NULL,
  total_paid NUMERIC(10, 2) NOT NULL,
  host_fee NUMERIC(10, 2) NOT NULL,
  host_fee_gst NUMERIC(10, 2) NOT NULL,
  net_host_payout NUMERIC(10, 2) NOT NULL,
  status VARCHAR(50) DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Awaiting Check-in', 'Completed', 'Cancelled')),
  special_requests TEXT,
  payment_method VARCHAR(50) DEFAULT 'UPI',
  payment_id VARCHAR(100),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Wishlists Table (Traveler Saved Stays)
CREATE TABLE IF NOT EXISTS wishlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guest_id UUID REFERENCES users(id) ON DELETE CASCADE,
  property_id UUID REFERENCES properties(id) ON DELETE CASCADE,
  collection_name VARCHAR(100) DEFAULT 'All Stays',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(guest_id, property_id)
);

-- Index for high-speed queries
CREATE INDEX IF NOT EXISTS idx_properties_city ON properties(city);
CREATE INDEX IF NOT EXISTS idx_properties_category ON properties(category);
CREATE INDEX IF NOT EXISTS idx_bookings_guest_id ON bookings(guest_id);
CREATE INDEX IF NOT EXISTS idx_bookings_property_id ON bookings(property_id);

-- 5. Tax Documents & Sequential Invoicing Ledger (Sec 9(5) CGST Act & Credit Notes)
CREATE TABLE IF NOT EXISTS tax_document_sequences (
  document_type VARCHAR(50) NOT NULL,
  financial_year VARCHAR(20) NOT NULL,
  last_sequence INT NOT NULL DEFAULT 0,
  PRIMARY KEY (document_type, financial_year)
);

CREATE TABLE IF NOT EXISTS tax_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  document_type VARCHAR(50) NOT NULL CHECK (document_type IN ('TAX_INVOICE', 'CREDIT_NOTE', 'HOST_SETTLEMENT')),
  document_number VARCHAR(50) NOT NULL UNIQUE,
  financial_year VARCHAR(20) NOT NULL,
  sequence_number INT NOT NULL,
  issue_date TIMESTAMPTZ DEFAULT NOW(),
  currency VARCHAR(10) DEFAULT 'INR',
  taxable_amount_paise BIGINT NOT NULL DEFAULT 0,
  cgst_paise BIGINT NOT NULL DEFAULT 0,
  sgst_paise BIGINT NOT NULL DEFAULT 0,
  igst_paise BIGINT NOT NULL DEFAULT 0,
  total_tax_paise BIGINT NOT NULL DEFAULT 0,
  total_amount_paise BIGINT NOT NULL DEFAULT 0,
  place_of_supply VARCHAR(100),
  recipient_name VARCHAR(255),
  recipient_email VARCHAR(255),
  recipient_phone VARCHAR(50),
  financial_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  pdf_hash VARCHAR(64),
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tax_documents_booking ON tax_documents(booking_id);
CREATE INDEX IF NOT EXISTS idx_tax_documents_type ON tax_documents(document_type);
CREATE INDEX IF NOT EXISTS idx_tax_documents_number ON tax_documents(document_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tax_doc_type_seq ON tax_documents(document_type, financial_year, sequence_number);

-- 6. DPDP Privacy & Compliance Requests Ledger (DPDP Act 2023)
CREATE TABLE IF NOT EXISTS dpdp_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_type VARCHAR(50) NOT NULL CHECK (request_type IN ('ACCESS_EXPORT', 'ERASURE', 'RECTIFICATION', 'GRIEVANCE')),
  status VARCHAR(50) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'REJECTED')),
  verification_method VARCHAR(50) DEFAULT 'SESSION_AUTH',
  rejection_reason TEXT,
  legal_retention_notes TEXT,
  requested_at TIMESTAMPTZ DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  processed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dpdp_requests_user ON dpdp_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_dpdp_requests_status ON dpdp_requests(status);

-- 7. DPDP Consents Ledger
CREATE TABLE IF NOT EXISTS dpdp_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose VARCHAR(100) NOT NULL,
  consent_version VARCHAR(20) NOT NULL DEFAULT 'v2026.1',
  granted BOOLEAN NOT NULL DEFAULT true,
  ip_address VARCHAR(100),
  user_agent TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dpdp_consents_user ON dpdp_consents(user_id);

