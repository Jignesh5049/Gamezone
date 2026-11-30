import type { DatabaseSync } from 'node:sqlite';
import { toPlain, toPlainAll } from './db';
import { computeSessionMetrics } from '@/lib/timer';
import { formatISTTime, parseISTDateAndTimeToUTC } from '@/lib/timezone';
import type { AvailabilitySlot, BookingRecord, SessionRecord, StationStatus } from '@/lib/types';

export interface ConflictCheckResult {
  conflict: boolean;
  reason?: 'maintenance' | 'occupied' | 'booked' | 'invalid';
  message?: string;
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

  if (overlappingBooking) {
    return {
      conflict: true,
      reason: 'booked',
      message: `${station.name} already has booking ${overlappingBooking.booking_code} during this time slot`,
    };
  }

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

    if (sessionStartMs < reqEndMs && estimatedEndMs > reqStartMs) {
      return {
        conflict: true,
        reason: 'occupied',
        message: `${station.name} has an active live session overlapping this slot`,
      };
    }
  }

  return { conflict: false };
}

export function getAvailableSlotsForStationDate(
  db: DatabaseSync,
  params: {
    stationId: string;
    dateKey: string;
    durationMinutes: number;
    nowMs?: number;
  }
): AvailabilitySlot[] {
  const nowMs = params.nowMs ?? Date.now();
  const settingsRows = toPlainAll<{ key: string; value: string }>(
    db
      .prepare(
        "SELECT key, value FROM settings WHERE key IN ('booking_open_hour', 'booking_close_hour')"
      )
      .all()
  );
  const settingsMap = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));
  const openHour = Math.max(0, Math.min(23, Number(settingsMap.booking_open_hour ?? 10)));
  const closeHour = Math.max(openHour + 1, Math.min(24, Number(settingsMap.booking_close_hour ?? 23)));

  const duration = Math.max(30, params.durationMinutes || 60);
  const openMins = openHour * 60;
  const closeMins = closeHour * 60;

  const slots: AvailabilitySlot[] = [];

  for (let mins = openMins; mins + duration <= closeMins; mins += 30) {
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    const timeHHMM = `${hh}:${mm}`;
    const startIso = parseISTDateAndTimeToUTC(params.dateKey, timeHHMM);
    const endIso = new Date(Date.parse(startIso) + duration * 60_000).toISOString();
    const label = `${formatISTTime(startIso)} – ${formatISTTime(endIso)}`;

    if (Date.parse(startIso) <= nowMs + 5 * 60_000) {
      slots.push({
        startIso,
        endIso,
        timeHHMM,
        label,
        available: false,
        reason: 'past',
      });
      continue;
    }

    const check = checkSlotConflict(db, {
      stationId: params.stationId,
      startIso,
      endIso,
      nowMs,
    });

    slots.push({
      startIso,
      endIso,
      timeHHMM,
      label,
      available: !check.conflict,
      reason:
        check.reason === 'maintenance' ||
        check.reason === 'booked' ||
        check.reason === 'occupied'
          ? check.reason
          : undefined,
    });
  }

  return slots;
}
