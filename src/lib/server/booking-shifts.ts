import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { toPlain, toPlainAll, withTransaction } from './db';
import { checkSlotConflict, getAvailableSlotsForStationDate, getBookingDateRange, isBookingDateInRange, validateBookingWindow } from './availability';
import { readPolicies } from './policies';
import type { BookingRecord } from '@/lib/types';

export type ShiftActor = { type: 'admin' | 'customer'; id: string };
const failure = (error: string, status: number) => ({ error, status });

function getShiftContext(db: DatabaseSync, bookingId: string, actor: ShiftActor) {
  const booking = toPlain<BookingRecord>(db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId));
  if (!booking || (actor.type === 'customer' && booking.customer_id !== actor.id)) {
    return failure('Booking not found', 404);
  }
  const policy = readPolicies(db);
  const history = toPlainAll(db.prepare(
    'SELECT * FROM booking_shifts WHERE booking_id = ? ORDER BY shifted_at, rowid'
  ).all(bookingId));
  const durationMinutes = (Date.parse(booking.scheduled_end_at) - Date.parse(booking.scheduled_start_at)) / 60_000;
  let blockedReason: string | undefined;
  if (!policy.booking_rescheduling_enabled || (actor.type === 'customer' && !policy.booking_customer_shifts)) {
    blockedReason = 'Rescheduling is disabled for this account';
  } else if (!['pending', 'confirmed'].includes(booking.status) || booking.session_id) {
    blockedReason = 'Only pending or confirmed bookings without a session can be shifted';
  } else if (history.length >= policy.booking_max_shifts) {
    blockedReason = 'Booking shift limit reached';
  } else if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > 1440) {
    blockedReason = 'The original booking duration is invalid';
  }

  const stations = toPlainAll<{ id: string; name: string }>(db.prepare(
    `SELECT id, name FROM gaming_stations WHERE category_id =
       (SELECT category_id FROM gaming_stations WHERE id = ?)
     ORDER BY name`
  ).all(booking.station_id));
  return { booking, policy, history, durationMinutes, blockedReason, stations };
}

export function searchBookingShifts(db: DatabaseSync, bookingId: string, actor: ShiftActor, date?: string, stationId?: string) {
  const ctx = getShiftContext(db, bookingId, actor);
  if ('error' in ctx) return ctx;
  const { booking, policy, history, durationMinutes, blockedReason, stations } = ctx;
  const nowMs = Date.now();
  const range = getBookingDateRange(policy, nowMs);
  const selectedStation = stationId || booking.station_id;
  if (date && !isBookingDateInRange(date, policy, nowMs)) return failure('Date is outside the booking horizon', 400);
  if (!stations.some((station) => station.id === selectedStation)) return failure('Select a station in the original category', 400);
  const slots = date && !blockedReason ? getAvailableSlotsForStationDate(db, {
    stationId: selectedStation, dateKey: date, durationMinutes, excludeBookingId: bookingId, partial: true, nowMs,
  }).filter((slot) => selectedStation !== booking.station_id || slot.startIso !== booking.scheduled_start_at) : [];
  return { ...range, history, durationMinutes, blockedReason, stations, slots };
}

export function confirmBookingShift(bookingId: string, actor: ShiftActor, input: {
  stationId: string;
  startAt: string;
  expectedStartAt: string;
  expectedStationId: string;
  expectedShiftCount: number;
  reason: string;
}) {
  return withTransaction((db) => {
    const ctx = getShiftContext(db, bookingId, actor);
    if ('error' in ctx) return ctx;
    const { booking, policy, blockedReason, durationMinutes, stations, history } = ctx;
    if (blockedReason) return failure(blockedReason, 409);
    if (booking.scheduled_start_at !== input.expectedStartAt || booking.station_id !== input.expectedStationId ||
        history.length !== input.expectedShiftCount) {
      return failure('Booking changed. Reload it before confirming a shift', 409);
    }
    if (!stations.some((station) => station.id === input.stationId)) {
      return failure('Select a station in the original category', 400);
    }
    const nowMs = Date.now();
    const startMs = Date.parse(input.startAt);
    const endMs = startMs + durationMinutes * 60_000;
    const windowError = validateBookingWindow(policy, startMs, endMs, nowMs);
    if (windowError) return failure(windowError, 400);

    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();
    if (booking.station_id === input.stationId && startIso === booking.scheduled_start_at) {
      return failure('Select a different time or station', 400);
    }

    const conflict = checkSlotConflict(db, {
      stationId: input.stationId, startIso, endIso, excludeBookingId: bookingId, nowMs,
    });
    if (conflict.conflict) return failure(conflict.message ?? 'The selected time is unavailable', 409);

    const shiftId = `shift_${randomUUID()}`;
    const nowIso = new Date(nowMs).toISOString();
    db.prepare(
      `UPDATE bookings SET station_id = ?, scheduled_start_at = ?, scheduled_end_at = ?, updated_at = ? WHERE id = ?`
    ).run(input.stationId, startIso, endIso, nowIso, bookingId);
    db.prepare(
      `INSERT INTO booking_shifts (
        id, booking_id, previous_station_id, new_station_id, previous_start_at, previous_end_at,
        new_start_at, new_end_at, initiator_type, initiator_id, shifted_at, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      shiftId, bookingId, booking.station_id, input.stationId, booking.scheduled_start_at,
      booking.scheduled_end_at, startIso, endIso, actor.type, actor.id, nowIso, input.reason
    );
    return { shiftId };
  });
}
