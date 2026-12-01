import type { DatabaseSync } from 'node:sqlite';
import type { BookingRecord } from '@/lib/types';
import { readPolicies } from './policies';
import { checkSlotConflict } from './availability';

export function showUpDeadline(booking: BookingRecord, graceMinutes: number) {
  return new Date(Date.parse(booking.scheduled_start_at) + graceMinutes * 60_000).toISOString();
}

export function bookingManagementFields(
  db: DatabaseSync, bookings: BookingRecord[], actor: 'admin' | 'customer' | 'staff'
) {
  const policy = readPolicies(db);
  const arrival = db.prepare('SELECT started_at FROM sessions WHERE id = ?');
  const countShifts = db.prepare('SELECT COUNT(*) AS count FROM booking_shifts WHERE booking_id = ?');
  return bookings.map((booking) => {
    const { count } = countShifts.get(booking.id) as { count: number };
    const session = booking.session_id ? arrival.get(booking.session_id) as { started_at: string } | undefined : undefined;
    const active = ['pending', 'confirmed'].includes(booking.status) && !booking.session_id;
    return {
      ...booking,
      checked_in_at: session?.started_at,
      show_up_by: showUpDeadline(booking, policy.booking_grace_minutes),
      shift_count: count,
      can_shift: active && policy.booking_rescheduling_enabled && count < policy.booking_max_shifts &&
        (actor === 'admin' || (actor === 'customer' && policy.booking_customer_shifts)),
    };
  });
}

export function validateBookingCheckIn(
  db: DatabaseSync, booking: BookingRecord, nowIso: string, durationMinutes: number, lateArrivalConfirmed: boolean
) {
  if (!['pending', 'confirmed'].includes(booking.status) || booking.session_id ||
      db.prepare('SELECT 1 FROM sessions WHERE booking_id = ?').get(booking.id)) {
    return 'Booking has already been checked in or is no longer active';
  }
  const nowMs = Date.parse(nowIso);
  if (nowIso > showUpDeadline(booking, readPolicies(db).booking_grace_minutes) && !lateArrivalConfirmed) {
    return 'Show-up grace period has elapsed. Explicitly approve late check-in, reschedule, or cancel.';
  }
  const conflict = checkSlotConflict(db, {
    stationId: booking.station_id,
    startIso: nowIso,
    endIso: new Date(nowMs + durationMinutes * 60_000).toISOString(),
    excludeBookingId: booking.id,
    nowMs,
  });
  return conflict.conflict ? conflict.message ?? 'Station is unavailable' : undefined;
}
