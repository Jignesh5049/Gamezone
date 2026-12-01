import type { DatabaseSync } from 'node:sqlite';
import { toPlain } from './db';
import { computeSessionMetrics } from '@/lib/timer';
import { addDaysToISTDateKey, formatISTTime, getISTDateKey, istDateTimeLocalInputValue, parseISTDateAndTimeToUTC } from '@/lib/timezone';
import { readPolicies, type Policies } from './policies';
import type { AvailabilitySlot, BookingRecord, SessionRecord, StationStatus } from '@/lib/types';

export interface ConflictCheckResult {
  conflict: boolean;
  reason?: 'maintenance' | 'occupied' | 'booked' | 'invalid';
  message?: string;
  blockedAtMs?: number;
}

export function checkSlotConflict(
  db: DatabaseSync,
  params: {
    stationId: string;
    startIso: string;
    endIso: string;
    excludeBookingId?: string;
    nowMs?: number;
  }
): ConflictCheckResult {
  const nowMs = params.nowMs ?? Date.now();

  const station = toPlain<{ id: string; name: string; status: StationStatus }>(
    db.prepare('SELECT id, name, status FROM gaming_stations WHERE id = ?').get(params.stationId)
  );
  if (!station) {
    return { conflict: true, reason: 'invalid', message: 'Gaming station not found' };
  }
  if (station.status === 'maintenance' || station.status === 'disabled') {
    return {
      conflict: true,
      reason: 'maintenance',
      message: `${station.name} is currently under ${station.status}`,
    };
  }

  // 1. Check overlapping bookings (pending, confirmed, checked_in)
  const overlappingBooking = toPlain<BookingRecord>(
    db
      .prepare(
        `SELECT id, booking_code, scheduled_start_at, scheduled_end_at
         FROM bookings
         WHERE station_id = ?
           AND status IN ('pending', 'confirmed', 'checked_in')
           AND (? IS NULL OR id != ?)
           AND scheduled_start_at < ?
           AND scheduled_end_at > ?
         ORDER BY scheduled_start_at
         LIMIT 1`
      )
      .get(
        params.stationId,
        params.excludeBookingId ?? null,
        params.excludeBookingId ?? null,
        params.endIso,
        params.startIso
      )
  );

  const bookingConflict: ConflictCheckResult | undefined = overlappingBooking ? {
    conflict: true,
    reason: 'booked',
    message: `${station.name} already has a booking during this time slot`,
    blockedAtMs: Date.parse(overlappingBooking.scheduled_start_at),
  } : undefined;

  // 2. Check active or paused live session on the station
  const activeSession = toPlain<SessionRecord>(
    db
      .prepare(
        `SELECT * FROM sessions
         WHERE station_id = ? AND status IN ('active', 'paused')
         LIMIT 1`
      )
      .get(params.stationId)
  );

  if (activeSession) {
    const metrics = computeSessionMetrics(activeSession, nowMs);
    const sessionStartMs = Date.parse(activeSession.started_at);
    // For fixed sessions, block until at least estimatedEndAtIso (or now + 15m if already overtime).
    // For open-ended pay-as-you-play sessions, block for the next 2 hours from now.
    const estimatedEndMs = metrics.estimatedEndAtIso
      ? Math.max(nowMs + 15 * 60_000, Date.parse(metrics.estimatedEndAtIso))
      : nowMs + 120 * 60_000;

    const reqStartMs = Date.parse(params.startIso);
    const reqEndMs = Date.parse(params.endIso);

    if (sessionStartMs < reqEndMs && estimatedEndMs > reqStartMs &&
        sessionStartMs < (bookingConflict?.blockedAtMs ?? Infinity)) {
      return {
        conflict: true,
        reason: 'occupied',
        blockedAtMs: sessionStartMs,
        message: `${station.name} has an active live session overlapping this slot`,
      };
    }
  }

  return bookingConflict ?? { conflict: false };
}

export function getBookingDateRange(policy: Policies, nowMs = Date.now()) {
  const minDate = getISTDateKey(nowMs);
  return { minDate, maxDate: addDaysToISTDateKey(minDate, policy.booking_horizon_days) };
}

export function isBookingDateInRange(date: string, policy: Policies, nowMs: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const { minDate, maxDate } = getBookingDateRange(policy, nowMs);
  return date >= minDate && date <= maxDate &&
    getISTDateKey(parseISTDateAndTimeToUTC(date, '00:00')) === date;
}

function openingBounds(date: string, policy: Policies) {
  return {
    openMs: Date.parse(parseISTDateAndTimeToUTC(date, `${policy.booking_open_hour}:00`)),
    closeMs: Date.parse(parseISTDateAndTimeToUTC(date, `${policy.booking_close_hour}:00`)),
  };
}

export function validateBookingWindow(policy: Policies, startMs: number, endMs: number, nowMs = Date.now()) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs <= nowMs || endMs <= startMs) {
    return 'Select a valid future time';
  }
  const date = getISTDateKey(startMs);
  if (!isBookingDateInRange(date, policy, nowMs)) return 'Date is outside the booking horizon';
  const { openMs, closeMs } = openingBounds(date, policy);
  if (startMs < openMs || endMs > closeMs) return 'The complete booking must fit within opening hours';
  if ((startMs - openMs) % (policy.booking_slot_interval_minutes * 60_000) !== 0) {
    return 'Select a start time on the configured slot interval';
  }
}

export function getAvailableSlotsForStationDate(
  db: DatabaseSync,
  params: {
    stationId: string;
    dateKey: string;
    durationMinutes: number;
    nowMs?: number;
    excludeBookingId?: string;
    partial?: boolean;
  }
): AvailabilitySlot[] {
  const nowMs = params.nowMs ?? Date.now();
  const policy = readPolicies(db);
  if (!isBookingDateInRange(params.dateKey, policy, nowMs)) return [];

  const { openMs, closeMs } = openingBounds(params.dateKey, policy);
  const durationMs = params.durationMinutes * 60_000;
  const slots: AvailabilitySlot[] = [];
  for (let startMs = openMs; startMs < closeMs; startMs += policy.booking_slot_interval_minutes * 60_000) {
    const endMs = startMs + durationMs;
    if (endMs > closeMs && !params.partial) break;
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();
    const label = `${formatISTTime(startIso)} – ${formatISTTime(endIso)}`;
    const timeHHMM = istDateTimeLocalInputValue(startIso).slice(11, 16);

    if (startMs <= nowMs) {
      if (!params.partial) slots.push({ startIso, endIso, timeHHMM, label, available: false, reason: 'past' });
      continue;
    }

    const check = checkSlotConflict(db, {
      ...params,
      startIso,
      endIso: new Date(Math.min(endMs, closeMs)).toISOString(),
      nowMs,
    });
    const freeUntilMs = check.conflict ? check.blockedAtMs ?? startMs : closeMs;
    const continuousMinutes = Math.max(0, Math.min(endMs, closeMs, freeUntilMs) - startMs) / 60_000;
    slots.push({
      startIso,
      endIso,
      timeHHMM,
      label,
      available: !check.conflict && endMs <= closeMs,
      continuousMinutes: params.partial ? continuousMinutes : undefined,
      reason: check.reason === 'invalid' ? undefined : check.reason,
    });
  }
  return slots;
}
