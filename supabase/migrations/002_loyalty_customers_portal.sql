-- Game Zone Management System v2 Migration
-- Adds Customer Profiles, Online Customer Accounts, Loyalty Program, and Online Booking Support

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Update customers table with unique normalized mobile number & customer_code
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS customer_code TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS full_name TEXT,
  ADD COLUMN IF NOT EXISTS mobile_number TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS first_visit_at TIMESTAMPTZ;

UPDATE customers SET full_name = COALESCE(full_name, name) WHERE full_name IS NULL;
UPDATE customers SET mobile_number = COALESCE(mobile_number, phone) WHERE mobile_number IS NULL AND phone IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_mobile_number ON customers(mobile_number);

-- 2. customer_accounts
CREATE TABLE IF NOT EXISTS customer_accounts (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  customer_id TEXT NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  mobile_number TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. otp_verifications
CREATE TABLE IF NOT EXISTS otp_verifications (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  mobile_number TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'verify')),
  otp_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Update sessions for customer tracking, player count, paid vs free reward, and booking link
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS customer_mobile TEXT,
  ADD COLUMN IF NOT EXISTS player_count INTEGER NOT NULL DEFAULT 1 CHECK (player_count BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS session_type TEXT NOT NULL DEFAULT 'paid' CHECK (session_type IN ('paid', 'free_reward')),
  ADD COLUMN IF NOT EXISTS free_minutes_allocated INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS free_minutes_redeemed INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS booking_id TEXT,
  ADD COLUMN IF NOT EXISTS loyalty_credited INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_session_per_booking
  ON sessions(booking_id)
  WHERE booking_id IS NOT NULL;

-- 5. loyalty_monthly_progress
CREATE TABLE IF NOT EXISTS loyalty_monthly_progress (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  month_key TEXT NOT NULL,
  paid_minutes INTEGER NOT NULL DEFAULT 0,
  milestones_awarded INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_progress_cust_month
  ON loyalty_monthly_progress(customer_id, month_key);

-- 6. loyalty_rewards (unique milestone_key prevents duplicate issuance)
CREATE TABLE IF NOT EXISTS loyalty_rewards (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  month_key TEXT NOT NULL,
  milestone_index INTEGER NOT NULL CHECK (milestone_index >= 1),
  milestone_key TEXT NOT NULL UNIQUE,
  qualifying_minutes INTEGER NOT NULL,
  awarded_minutes INTEGER NOT NULL DEFAULT 180,
  trigger_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  earned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. loyalty_redemptions
CREATE TABLE IF NOT EXISTS loyalty_redemptions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
  reserved_minutes INTEGER NOT NULL DEFAULT 0,
  redeemed_minutes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'completed', 'cancelled')),
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Update bookings for online portal & check-in lifecycle
ALTER TABLE bookings
  ALTER COLUMN created_by DROP NOT NULL;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS player_count INTEGER NOT NULL DEFAULT 1 CHECK (player_count BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS estimated_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('online', 'admin')),
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid', 'free_reward')),
  ADD COLUMN IF NOT EXISTS session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

-- Replace old status check constraint to support pending/rejected/confirmed/checked_in/completed/cancelled
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('pending', 'confirmed', 'rejected', 'checked_in', 'completed', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_bookings_station_time
  ON bookings(station_id, scheduled_start_at, scheduled_end_at);

-- Note: Enable Row Level Security (RLS) on all tables in Supabase.
-- Restrict customer_accounts, bookings, loyalty_*, sessions, payments to authenticated customer_id = auth.uid() or server-side service role.
