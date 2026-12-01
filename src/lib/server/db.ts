import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

type SqliteModule = typeof import('node:sqlite');

function loadSqlite(): SqliteModule {
  const modName = 'node:sqlite';
  const proc = process as unknown as {
    getBuiltinModule?: (id: string) => SqliteModule;
  };
  if (typeof proc.getBuiltinModule === 'function') {
    const mod = proc.getBuiltinModule(modName);
    if (mod) return mod;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(modName) as SqliteModule;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, hashHex] = storedHash.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashOtp(otp: string): string {
  return crypto.createHash('sha256').update(otp).digest('hex');
}

export function toPlain<T>(row: unknown): T | null {
  if (!row || typeof row !== 'object') return null;
  return { ...(row as Record<string, unknown>) } as T;
}

export function toPlainAll<T>(rows: unknown[]): T[] {
  return rows.map((r) => ({ ...(r as Record<string, unknown>) }) as T);
}

const globalForDb = globalThis as unknown as {
  __gamezoneDb?: DatabaseSyncType;
  __gamezoneDbPath?: string;
  __gamezoneDbInitialized?: boolean;
};

function getDbPath(): string {
  return process.env.GAMEZONE_DB_PATH || path.join(process.cwd(), 'data', 'gamezone.db');
}

export function getDb(): DatabaseSyncType {
  const targetPath = getDbPath();
  if (!globalForDb.__gamezoneDb || globalForDb.__gamezoneDbPath !== targetPath) {
    if (globalForDb.__gamezoneDb) {
      try {
        globalForDb.__gamezoneDb.close();
      } catch {
        // ignore close errors
      }
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const { DatabaseSync } = loadSqlite();
    const db = new DatabaseSync(targetPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
    globalForDb.__gamezoneDb = db;
    globalForDb.__gamezoneDbPath = targetPath;
    globalForDb.__gamezoneDbInitialized = false;
  }

  if (!globalForDb.__gamezoneDbInitialized) {
    ensureMigratedAndSeeded(globalForDb.__gamezoneDb);
    globalForDb.__gamezoneDbInitialized = true;
  }

  return globalForDb.__gamezoneDb;
}

export function withTransaction<T>(fn: (db: DatabaseSyncType) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

const V2_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'staff')),
    phone TEXT,
    pin_code TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS game_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL UNIQUE,
    icon TEXT NOT NULL DEFAULT 'gamepad',
    description TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS gaming_stations (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES game_categories(id) ON DELETE RESTRICT,
    name TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'maintenance', 'disabled')),
    equipment_model TEXT,
    purchase_date TEXT,
    purchase_cost REAL,
    notes TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pricing_rules (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES game_categories(id) ON DELETE CASCADE,
    station_id TEXT REFERENCES gaming_stations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    rate_30min REAL NOT NULL CHECK (rate_30min >= 0),
    rate_60min REAL NOT NULL CHECK (rate_60min >= 0),
    custom_hourly_rate REAL,
    default_billing_mode TEXT NOT NULL DEFAULT 'fixed' CHECK (default_billing_mode IN ('fixed', 'pay_as_you_play')),
    billing_increment_minutes INTEGER NOT NULL DEFAULT 30 CHECK (billing_increment_minutes IN (15, 30, 60)),
    offer_label TEXT,
    offer_discount_percent REAL NOT NULL DEFAULT 0 CHECK (offer_discount_percent >= 0 AND offer_discount_percent <= 100),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    customer_code TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    mobile_number TEXT NOT NULL UNIQUE,
    notes TEXT,
    first_visit_at TEXT,
    last_visit_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile_number);

  CREATE TABLE IF NOT EXISTS customer_accounts (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
    mobile_number TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    is_verified INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS otp_verifications (
    id TEXT PRIMARY KEY,
    mobile_number TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'verify')),
    otp_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_otp_mobile ON otp_verifications(mobile_number, purpose, created_at DESC);

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL UNIQUE,
    group_booking_id TEXT,
    station_id TEXT NOT NULL REFERENCES gaming_stations(id) ON DELETE RESTRICT,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    customer_name TEXT,
    customer_mobile TEXT,
    player_count INTEGER NOT NULL DEFAULT 1 CHECK (player_count BETWEEN 1 AND 4),
    session_type TEXT NOT NULL DEFAULT 'paid' CHECK (session_type IN ('paid', 'free_reward')),
    free_minutes_allocated INTEGER NOT NULL DEFAULT 0,
    free_minutes_redeemed INTEGER NOT NULL DEFAULT 0,
    booking_id TEXT,
    loyalty_credited INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'completed', 'cancelled')),
    billing_mode TEXT NOT NULL CHECK (billing_mode IN ('fixed', 'pay_as_you_play')),
    billing_increment_minutes INTEGER NOT NULL DEFAULT 30 CHECK (billing_increment_minutes IN (15, 30, 60)),
    rate_30min REAL NOT NULL,
    rate_60min REAL NOT NULL,
    offer_discount_percent REAL NOT NULL DEFAULT 0,
    planned_duration_minutes INTEGER,
    started_at TEXT NOT NULL,
    expected_end_at TEXT,
    ended_at TEXT,
    paused_at TEXT,
    accumulated_paused_seconds INTEGER NOT NULL DEFAULT 0,
    billable_minutes INTEGER NOT NULL DEFAULT 0,
    base_amount REAL NOT NULL DEFAULT 0,
    additional_charges REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    discount_reason TEXT,
    discount_authorized_by TEXT REFERENCES staff(id) ON DELETE SET NULL,
    final_amount REAL NOT NULL DEFAULT 0,
    paid_amount REAL NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid', 'refunded')),
    notes TEXT,
    cancel_reason TEXT,
    started_by TEXT NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
    ended_by TEXT REFERENCES staff(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_session_per_station
    ON sessions(station_id)
    WHERE status IN ('active', 'paused');

  CREATE UNIQUE INDEX IF NOT EXISTS idx_one_session_per_booking
    ON sessions(booking_id)
    WHERE booking_id IS NOT NULL;

  CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
  CREATE INDEX IF NOT EXISTS idx_sessions_customer_id ON sessions(customer_id);

  CREATE TABLE IF NOT EXISTS session_events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    payload_json TEXT,
    actor_staff_id TEXT REFERENCES staff(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_session_events_session_id ON session_events(session_id, created_at);

  CREATE TABLE IF NOT EXISTS loyalty_monthly_progress (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    month_key TEXT NOT NULL,
    paid_minutes INTEGER NOT NULL DEFAULT 0,
    milestones_awarded INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_progress_cust_month
    ON loyalty_monthly_progress(customer_id, month_key);

  CREATE TABLE IF NOT EXISTS loyalty_rewards (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    month_key TEXT NOT NULL,
    milestone_index INTEGER NOT NULL CHECK (milestone_index >= 1),
    milestone_key TEXT NOT NULL UNIQUE,
    qualifying_minutes INTEGER NOT NULL,
    awarded_minutes INTEGER NOT NULL DEFAULT 180,
    trigger_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    earned_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_rewards_milestone ON loyalty_rewards(milestone_key);
  CREATE INDEX IF NOT EXISTS idx_loyalty_rewards_customer ON loyalty_rewards(customer_id, earned_at DESC);

  CREATE TABLE IF NOT EXISTS loyalty_redemptions (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
    reserved_minutes INTEGER NOT NULL DEFAULT 0,
    redeemed_minutes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'completed', 'cancelled')),
    redeemed_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_loyalty_redemptions_customer ON loyalty_redemptions(customer_id, redeemed_at DESC);

  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    receipt_number TEXT NOT NULL UNIQUE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    amount REAL NOT NULL CHECK (amount >= 0),
    method TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'card', 'other')),
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'refunded')),
    reference_note TEXT,
    received_by TEXT NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
    paid_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments(paid_at DESC);
  CREATE INDEX IF NOT EXISTS idx_payments_session_id ON payments(session_id);

  CREATE TABLE IF NOT EXISTS bookings (
    id TEXT PRIMARY KEY,
    booking_code TEXT NOT NULL UNIQUE,
    group_booking_id TEXT,
    station_id TEXT NOT NULL REFERENCES gaming_stations(id) ON DELETE CASCADE,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT,
    player_count INTEGER NOT NULL DEFAULT 1 CHECK (player_count BETWEEN 1 AND 4),
    scheduled_start_at TEXT NOT NULL,
    scheduled_end_at TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    estimated_price REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed', 'rejected', 'checked_in', 'completed', 'cancelled')),
    source TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('online', 'admin')),
    payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid', 'free_reward')),
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    cancel_reason TEXT,
    notes TEXT,
    created_by TEXT REFERENCES staff(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_bookings_station_time
    ON bookings(station_id, scheduled_start_at, scheduled_end_at);
  CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id, scheduled_start_at DESC);

  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount >= 0),
    payment_method TEXT NOT NULL DEFAULT 'cash',
    expense_date TEXT NOT NULL,
    notes TEXT,
    recorded_by TEXT NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS maintenance_records (
    id TEXT PRIMARY KEY,
    station_id TEXT NOT NULL REFERENCES gaming_stations(id) ON DELETE CASCADE,
    issue_title TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed')),
    cost REAL NOT NULL DEFAULT 0,
    technician TEXT,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    recorded_by TEXT NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id TEXT PRIMARY KEY,
    actor_staff_id TEXT REFERENCES staff(id) ON DELETE SET NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    summary TEXT NOT NULL,
    metadata_json TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON activity_logs(created_at DESC);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`;

function ensureMigratedAndSeeded(db: DatabaseSyncType): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1"
    ).get();
    db.exec(V2_SCHEMA_SQL);
    db.exec(BOOKING_POLICY_MIGRATION_SQL);
    if (!existing) seedNewDatabase(db);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const BOOKING_POLICY_MIGRATION_SQL = `
  CREATE TABLE IF NOT EXISTS booking_shifts (
    id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
    previous_station_id TEXT NOT NULL,
    new_station_id TEXT NOT NULL,
    previous_start_at TEXT NOT NULL,
    previous_end_at TEXT NOT NULL,
    new_start_at TEXT NOT NULL,
    new_end_at TEXT NOT NULL,
    initiator_type TEXT NOT NULL CHECK (initiator_type IN ('admin', 'customer')),
    initiator_id TEXT NOT NULL,
    shifted_at TEXT NOT NULL,
    reason TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_booking_shifts_booking ON booking_shifts(booking_id, shifted_at);
  CREATE TRIGGER IF NOT EXISTS booking_shifts_no_replace BEFORE INSERT ON booking_shifts
    WHEN EXISTS (SELECT 1 FROM booking_shifts WHERE id = NEW.id)
    BEGIN SELECT RAISE(ABORT, 'Booking shift history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS booking_shifts_no_update BEFORE UPDATE ON booking_shifts
    BEGIN SELECT RAISE(ABORT, 'Booking shift history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS booking_shifts_no_delete BEFORE DELETE ON booking_shifts
    BEGIN SELECT RAISE(ABORT, 'Booking shift history is immutable'); END;
  CREATE TABLE IF NOT EXISTS loyalty_month_policies (
    month_key TEXT PRIMARY KEY,
    target_minutes INTEGER NOT NULL CHECK (target_minutes > 0),
    reward_minutes INTEGER NOT NULL CHECK (reward_minutes > 0)
  );
  INSERT OR IGNORE INTO loyalty_month_policies (month_key, target_minutes, reward_minutes)
    SELECT DISTINCT month_key, 420, 180 FROM loyalty_monthly_progress;
`;

function seedNewDatabase(db: DatabaseSyncType): void {
  const nowIso = new Date().toISOString();
  // Seed staff accounts
  const insertUser = db.prepare(
    `INSERT INTO users (id, email, password_hash, full_name, is_active, created_at)
     VALUES (?, ?, ?, ?, 1, ?)`
  );
  const insertStaff = db.prepare(
    `INSERT INTO staff (id, user_id, role, phone, pin_code, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  );

  insertUser.run('usr_owner', 'owner@gamezone.in', hashPassword('demo123'), 'BookMyZone Owner', nowIso);
  insertStaff.run('stf_owner', 'usr_owner', 'admin', '+919876500000', '1234', nowIso);

  insertUser.run('usr_admin', 'admin@gamezone.in', hashPassword('admin123'), 'Arjun Mehta', nowIso);
  insertStaff.run('stf_admin', 'usr_admin', 'admin', '+919876500001', '5678', nowIso);

  // Seed 4 Categories for the 7 exact stations
  const insertCat = db.prepare(
    `INSERT INTO game_categories (id, name, slug, icon, description, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insertCat.run('cat_ps5', 'PlayStation 5', 'playstation-5', 'gamepad-2', '4K HDR DualSense console bays', 1, nowIso);
  insertCat.run('cat_pc', 'PC Gaming', 'pc-gaming', 'monitor', 'High-refresh RTX gaming rig', 2, nowIso);
  insertCat.run(
    'cat_sim',
    'PC Steering Wheel',
    'pc-steering-wheel',
    'gauge',
    'Force-feedback racing simulator rig',
    3,
    nowIso
  );
  insertCat.run('cat_vr', 'VR Headset', 'vr-headset', 'glasses', 'Room-scale virtual reality station', 4, nowIso);

  // Seed ONLY the 7 exact gaming stations
  const insertStation = db.prepare(
    `INSERT INTO gaming_stations
     (id, category_id, name, code, status, equipment_model, purchase_date, purchase_cost, notes, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'available', ?, ?, ?, ?, ?, ?, ?)`
  );
  const stationsSeed: Array<[string, string, string, string, string, string, number, string, number]> = [
    ['stn_ps5_1', 'cat_ps5', 'PS5 Station 01', 'PS5-01', 'Sony PlayStation 5 + 4K OLED 55"', '2025-06-10', 62000, 'Bay 1 · Up to 4 players', 1],
    ['stn_ps5_2', 'cat_ps5', 'PS5 Station 02', 'PS5-02', 'Sony PlayStation 5 + 4K OLED 55"', '2025-06-10', 62000, 'Bay 2 · Up to 4 players', 2],
    ['stn_ps5_3', 'cat_ps5', 'PS5 Station 03', 'PS5-03', 'Sony PlayStation 5 + 4K QLED 55"', '2025-09-15', 64000, 'Bay 3 · Up to 4 players', 3],
    ['stn_ps5_4', 'cat_ps5', 'PS5 Station 04', 'PS5-04', 'Sony PlayStation 5 + 4K QLED 55"', '2025-09-15', 64000, 'Bay 4 · Up to 4 players', 4],
    ['stn_pc_1', 'cat_pc', 'PC Station 01', 'PC-01', 'RTX 4070 Super · 240Hz 27" IPS', '2025-07-01', 145000, 'Competitive esports desk', 5],
    ['stn_sim_1', 'cat_sim', 'PC with Steering Wheel Station 01', 'SIM-01', 'Logitech G923 + Racing Cockpit + Triple Display', '2025-08-12', 185000, 'Force-feedback sim racing cockpit', 6],
    ['stn_vr_1', 'cat_vr', 'VR Headset Station 01', 'VR-01', 'Meta Quest 3 + PCVR Link Arena', '2025-10-05', 75000, 'Dedicated padded VR play bay', 7],
  ];
  for (const s of stationsSeed) {
    insertStation.run(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], nowIso, nowIso);
  }

  // Seed 4 default category pricing rules
  const insertRule = db.prepare(
    `INSERT INTO pricing_rules
     (id, category_id, station_id, name, rate_30min, rate_60min, custom_hourly_rate, default_billing_mode, billing_increment_minutes, offer_label, offer_discount_percent, is_active, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, 'fixed', 30, NULL, 0, 1, ?, ?)`
  );
  insertRule.run('pr_ps5', 'cat_ps5', 'PS5 Standard Rate', 100, 180, 180, nowIso, nowIso);
  insertRule.run('pr_pc', 'cat_pc', 'PC Gaming Standard Rate', 80, 150, 150, nowIso, nowIso);
  insertRule.run('pr_sim', 'cat_sim', 'Steering Wheel Sim Rate', 150, 280, 280, nowIso, nowIso);
  insertRule.run('pr_vr', 'cat_vr', 'VR Headset Standard Rate', 180, 320, 320, nowIso, nowIso);

  // Seed Settings
  const insertSetting = db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)`
  );
  const defaultSettings: Array<[string, string]> = [
    ['zone_name', 'BookMyZone'],
    ['zone_address', '2nd Floor, Horizon Arcade, Ahmedabad'],
    ['zone_phone', '+91 98765 00000'],
    ['warning_minutes', '10'],
    ['critical_minutes', '5'],
    ['sound_alerts', 'true'],
    ['default_billing_mode', 'fixed'],
    ['receipt_footer', 'Thank you for playing at BookMyZone'],
    ['loyalty_target_minutes', '420'],
    ['loyalty_reward_minutes', '180'],
    ['booking_open_hour', '10'],
    ['booking_close_hour', '23'],
    ['cancellation_cutoff_minutes', '30'],
    ['migration_v2_seven_stations', '1'],
  ];
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v, nowIso);
  }

}
