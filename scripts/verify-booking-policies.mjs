import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test, after } from 'node:test';

// Resolve the app's TypeScript aliases and extensionless imports under Node 24.
const source = new URL('../src/', import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/') || (context.parentURL?.startsWith(source.href) && specifier.startsWith('.'))) {
      const candidate = specifier.startsWith('@/')
        ? new URL(`${specifier.slice(2)}.ts`, source)
        : new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return next(candidate.href, context);
    }
    return next(specifier, context);
  },
});

const { getDb, withTransaction } = await import('../src/lib/server/db.ts');
const { searchBookingShifts, confirmBookingShift } = await import('../src/lib/server/booking-shifts.ts');
const { defaultPolicies, policySchema, readPolicies, readLoyaltyMonthPolicy } = await import('../src/lib/server/policies.ts');
const { creditLoyaltyForPaidSession } = await import('../src/lib/server/loyalty.ts');
const { calculateRentalAmount } = await import('../src/lib/timer.ts');
const { addDaysToISTDateKey, getISTDateKey, getISTMonthKey, parseISTDateAndTimeToUTC } = await import('../src/lib/timezone.ts');
const { validateBookingCheckIn } = await import('../src/lib/server/booking-management.ts');

const directory = mkdtempSync(join(tmpdir(), 'bookmyzone-policies-'));
const databasePath = join(directory, 'test.db');
process.env.GAMEZONE_DB_PATH = databasePath;
const db = getDb();
after(() => {
  getDb().close();
  rmSync(directory, { recursive: true, force: true });
});

const admin = { type: 'admin', id: 'stf_owner' };
const customer = { type: 'customer', id: 'customer-test' };
const station = 'stn_ps5_1';
const alternative = 'stn_ps5_2';
const day = addDaysToISTDateKey(getISTDateKey(), 3);
const laterDay = addDaysToISTDateKey(day, 4);
const dateAt = (date, time) => parseISTDateAndTimeToUTC(date, time);
const now = new Date().toISOString();
const set = (key, value) => getDb().prepare(
  'INSERT INTO settings VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
).run(key, String(value), now);
const booking = (id) => getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
const history = (id) => getDb().prepare('SELECT * FROM booking_shifts WHERE booking_id = ?').all(id);
const insertBooking = (id, stationId, start, end, duration = 60) => getDb().prepare(
  `INSERT INTO bookings (id, booking_code, station_id, customer_id, customer_name, scheduled_start_at,
    scheduled_end_at, duration_minutes, created_at, updated_at)
   VALUES (?, ?, ?, ?, 'Test Customer', ?, ?, ?, ?, ?)`
).run(id, `UID-${id}`, stationId, customer.id, start, end, duration, now, now);

db.prepare(
  'INSERT INTO customers (id, customer_code, full_name, mobile_number, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
).run(customer.id, 'C-TEST', 'Test Customer', '9999999980', now, now);

test('shift search spans later dates and distinguishes partial and full continuous time', () => {
  const original = dateAt(day, '10:00');
  insertBooking('original', station, original, dateAt(day, '11:00'));
  insertBooking('blocker', station, dateAt(laterDay, '11:00'), dateAt(laterDay, '12:00'));
  const { slots } = searchBookingShifts(getDb(), 'original', admin, laterDay);
  const partial = slots.find((slot) => slot.timeHHMM === '10:30');
  assert.equal(partial.available, false);
  assert.equal(partial.continuousMinutes, 30);
  assert.equal(slots.find((slot) => slot.timeHHMM === '12:30').available, true);
  assert.equal(slots.find((slot) => slot.timeHHMM === '22:30').continuousMinutes, 30);
  assert.equal(searchBookingShifts(getDb(), 'original', admin, day).slots.find((slot) => slot.timeHHMM === '10:30').available, true);
  assert.equal(searchBookingShifts(getDb(), 'original', admin, addDaysToISTDateKey(day, 20)).status, 400);
  assert.equal(searchBookingShifts(getDb(), 'original', { ...customer, id: 'another' }, day).status, 404);
  assert.match(searchBookingShifts(getDb(), 'original', customer, day).blockedReason, /disabled/);
});

test('confirmation rechecks conflicts, leaves failed shifts untouched and enforces a shared limit', () => {
  const before = booking('original');
  const input = {
    stationId: station,
    expectedStationId: station,
    expectedStartAt: before.scheduled_start_at,
    expectedShiftCount: 0,
    reason: 'Customer requested a later slot',
  };
  assert.equal(confirmBookingShift('original', admin, { ...input, startAt: dateAt(laterDay, '10:30') }).status, 409);
  assert.equal(confirmBookingShift('original', admin, { ...input, startAt: before.scheduled_start_at }).status, 400);
  assert.equal(confirmBookingShift('original', admin, { ...input, startAt: dateAt(laterDay, '12:15') }).status, 400);
  assert.equal(confirmBookingShift('original', admin, { ...input, startAt: dateAt(laterDay, '22:30') }).status, 400);
  assert.deepEqual(booking('original'), before);
  assert.equal(history('original').length, 0);

  set('booking_customer_shifts', true);
  const startAt = dateAt(laterDay, '14:30');
  const { shiftId } = confirmBookingShift('original', customer, { ...input, startAt, stationId: alternative });
  const after = booking('original');
  const [shift] = history('original');
  assert.equal(shift.id, shiftId);
  assert.equal(after.booking_code, before.booking_code);
  assert.equal(after.duration_minutes, before.duration_minutes);
  assert.equal(after.scheduled_end_at, dateAt(laterDay, '15:30'));
  assert.equal(after.station_id, alternative);
  assert.equal(shift.previous_start_at, before.scheduled_start_at);
  assert.equal(shift.new_start_at, startAt);
  assert.equal(shift.initiator_id, customer.id);
  assert.equal(shift.reason, input.reason);
  assert.throws(() => getDb().prepare('DELETE FROM booking_shifts WHERE id = ?').run(shiftId), /immutable/);
  assert.throws(() => getDb().prepare("UPDATE booking_shifts SET reason = 'edited' WHERE id = ?").run(shiftId), /immutable/);
  assert.match(confirmBookingShift('original', admin, input).error, /limit/);
  set('booking_max_shifts', 2);
  assert.match(confirmBookingShift('original', admin, input).error, /changed/);
  set('booking_rescheduling_enabled', false);
  assert.match(searchBookingShifts(getDb(), 'original', admin).blockedReason, /disabled/);
});

test('a conflict after search and a write failure both preserve the old reservation', () => {
  set('booking_rescheduling_enabled', true);
  const before = booking('original');
  const startAt = dateAt(laterDay, '16:00');
  const input = {
    stationId: alternative, startAt, reason: 'Rollback test', expectedShiftCount: 1,
    expectedStationId: alternative, expectedStartAt: before.scheduled_start_at,
  };
  assert.ok(searchBookingShifts(getDb(), 'original', admin, laterDay).slots.find((slot) => slot.startIso === startAt).available);
  insertBooking('new-blocker', alternative, startAt, dateAt(laterDay, '17:00'));
  assert.equal(confirmBookingShift('original', admin, input).status, 409);
  getDb().prepare("UPDATE bookings SET status = 'cancelled' WHERE id = 'new-blocker'").run();
  getDb().exec("CREATE TEMP TRIGGER simulate_shift_failure BEFORE INSERT ON booking_shifts BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END");
  assert.throws(() => confirmBookingShift('original', admin, input), /simulated write failure/);
  assert.deepEqual(booking('original'), before);
  assert.equal(history('original').length, 1);
  getDb().exec('DROP TRIGGER simulate_shift_failure');
  const success = confirmBookingShift('original', admin, input);
  assert.notEqual(success.shiftId, history('original')[0].id);
  assert.equal(history('original').length, 2);
});

test('grace expiry requires approval and a terminal booking cannot check in or shift', () => {
  const db = getDb();
  const original = booking('original');
  const checkIn = new Date(Date.parse(original.scheduled_start_at) + 16 * 60_000).toISOString();
  assert.match(validateBookingCheckIn(db, original, checkIn, 60, false), /grace period/);
  assert.equal(validateBookingCheckIn(db, original, checkIn, 60, true), undefined);
  db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = 'original'").run();
  assert.match(validateBookingCheckIn(db, booking('original'), checkIn, 60, true), /no longer active/);
  assert.match(searchBookingShifts(db, 'original', admin).blockedReason, /pending or confirmed/);
  assert.equal(policySchema.safeParse({ ...defaultPolicies, booking_close_hour: 8 }).success, false);
  set('booking_slot_interval_minutes', 'invalid');
  assert.equal(readPolicies(db).booking_slot_interval_minutes, defaultPolicies.booking_slot_interval_minutes);
});

test('booking records and immutable history survive repeated initialization without the legacy marker', () => {
  const before = booking('original');
  const shifts = history('original');
  const otherPath = join(directory, 'other.db');
  const raw = new DatabaseSync(databasePath);
  raw.prepare("DELETE FROM settings WHERE key = 'migration_v2_seven_stations'").run();
  raw.close();
  for (let i = 0; i < 2; i++) {
    process.env.GAMEZONE_DB_PATH = otherPath;
    getDb();
    process.env.GAMEZONE_DB_PATH = databasePath;
    assert.deepEqual(booking('original'), before);
    assert.deepEqual(history('original'), shifts);
  }
});

test('charges are monotone at hourly and increment boundaries while retaining fixed minimum billing', () => {
  const tariff = { ratePer30Min: 100, ratePer60Min: 180, offerDiscountPercent: 10 };
  for (const ratePer60Min of [50, 180, 200, 250]) {
    for (const billingIncrementMinutes of [15, 30, 60]) {
      for (const billingMode of ['fixed', 'pay_as_you_play']) {
        let previous = 0;
        for (let minutes = 0; minutes <= 240; minutes++) {
          const price = calculateRentalAmount({
            ...tariff, billingMode, billingIncrementMinutes, ratePer60Min,
            billableElapsedSeconds: minutes * 60,
            plannedDurationMinutes: billingMode === 'fixed' ? 45 : null,
          });
          assert.ok(price.baseAmount >= previous, `Price dropped at ${minutes} minutes`);
          previous = price.baseAmount;
        }
      }
    }
  }
  const quote = (minutes) => calculateRentalAmount({
    ...tariff, billingMode: 'fixed', billingIncrementMinutes: 15,
    plannedDurationMinutes: minutes, billableElapsedSeconds: 0,
  });
  assert.equal(quote(30).baseAmount, 90);
  assert.equal(quote(59).baseAmount, 162);
  assert.equal(quote(60).baseAmount, 162);
});

test('loyalty uses the configured month policy, awards multiple milestones and never rewrites rewards', () => {
  set('loyalty_target_minutes', 60);
  set('loyalty_reward_minutes', 20);
  const createPaidSession = (id, startedAt, minutes) => getDb().prepare(
    `INSERT INTO sessions (id, session_code, station_id, customer_id, customer_name, status,
      session_type, billing_mode, rate_30min, rate_60min, started_at, ended_at, billable_minutes,
      payment_status, started_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'Test Customer', 'completed', 'paid', 'fixed', 100, 180, ?, ?, ?, 'paid', ?, ?, ?)`
  ).run(id, id, station, customer.id, startedAt, startedAt, minutes, admin.id, startedAt, startedAt);
  const firstMonth = '2025-01-01T08:00:00.000Z';
  createPaidSession('paid-1', firstMonth, 120);
  const rewards = withTransaction((db) => creditLoyaltyForPaidSession(db, 'paid-1'));
  assert.deepEqual(rewards.map((reward) => reward.awarded_minutes), [20, 20]);
  assert.ok(rewards.every((reward) => reward.customer_id === customer.id));
  assert.deepEqual(withTransaction((db) => creditLoyaltyForPaidSession(db, 'paid-1')), []);
  set('loyalty_target_minutes', 45);
  set('loyalty_reward_minutes', 30);
  createPaidSession('paid-2', firstMonth, 60);
  assert.equal(withTransaction((db) => creditLoyaltyForPaidSession(db, 'paid-2'))[0].awarded_minutes, 20);
  assert.equal(readLoyaltyMonthPolicy(getDb(), getISTMonthKey(firstMonth)).targetMinutes, 60);
  createPaidSession('paid-3', '2025-02-01T08:00:00.000Z', 45);
  assert.equal(withTransaction((db) => creditLoyaltyForPaidSession(db, 'paid-3'))[0].awarded_minutes, 30);
  assert.equal(getDb().prepare('SELECT awarded_minutes FROM loyalty_rewards WHERE id = ?').get(rewards[0].id).awarded_minutes, 20);
});
