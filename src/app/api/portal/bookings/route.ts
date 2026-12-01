import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, toPlainAll, withTransaction } from '@/lib/server/db';
import { logActivity, requireCustomerAuth } from '@/lib/server/auth';
import { z } from 'zod';
import { bookingManagementFields } from '@/lib/server/booking-management';
import { readPolicies } from '@/lib/server/policies';
import { checkSlotConflict, validateBookingWindow } from '@/lib/server/availability';
import { generateCode, getEffectivePricingForStation } from '@/lib/server/queries';
import { calculateRentalAmount } from '@/lib/timer';
import type { BookingRecord } from '@/lib/types';

export async function GET(req: NextRequest) {
  const auth = requireCustomerAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const policy = readPolicies(db);
  const bookings = toPlainAll<BookingRecord>(
    db
      .prepare(
        `SELECT b.*, st.name AS station_name, st.code AS station_code, gc.name AS category_name
         FROM bookings b
         JOIN gaming_stations st ON st.id = b.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         WHERE b.customer_id = ?
         ORDER BY b.scheduled_start_at DESC, b.created_at DESC`
      )
      .all(auth.customer.customerId)
  );

  return NextResponse.json({
    bookings: bookingManagementFields(db, bookings, 'customer'),
    cancellationCutoffMinutes: policy.cancellation_cutoff_minutes,
  });
}

export async function POST(req: NextRequest) {
  const auth = requireCustomerAuth(req);
  if ('error' in auth) return auth.error;

  try {
    const input = z.object({
      stationId: z.string().min(1),
      durationMinutes: z.number().int().min(30).max(240).default(60),
      playerCount: z.number().int().min(1).max(4).default(1),
      scheduledStartAt: z.iso.datetime({ offset: true }),
      notes: z.string().nullish(),
    }).safeParse(await req.json().catch(() => null));
    if (!input.success) {
      return NextResponse.json({ error: input.error.issues[0].message }, { status: 400 });
    }
    const body = input.data;

    const { stationId, durationMinutes, playerCount } = body;
    const startMs = Date.parse(body.scheduledStartAt);
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(startMs + durationMinutes * 60_000).toISOString();

    const result = withTransaction((db) => {
      const windowError = validateBookingWindow(readPolicies(db), startMs, Date.parse(endIso));
      if (windowError) return { error: windowError, status: 400 };
      const conflict = checkSlotConflict(db, {
        stationId,
        startIso,
        endIso,
      });
      if (conflict.conflict) {
        return {
          error: conflict.message || 'This time slot is no longer available',
          status: conflict.reason === 'invalid' ? (404 as const) : (409 as const),
        };
      }

      const st = toPlain<{ id: string; category_id: string; name: string }>(
        db.prepare('SELECT id, category_id, name FROM gaming_stations WHERE id = ?').get(stationId)
      )!;
      const rule = getEffectivePricingForStation(db, st.id, st.category_id);
      const calc = calculateRentalAmount({
        billableElapsedSeconds: durationMinutes * 60,
        plannedDurationMinutes: durationMinutes,
        billingMode: 'fixed',
        billingIncrementMinutes: rule?.billing_increment_minutes ?? 30,
        ratePer30Min: rule?.rate_30min ?? 100,
        ratePer60Min: rule?.rate_60min ?? 200,
        offerDiscountPercent: rule?.offer_discount_percent ?? 0,
      });

      const nowIso = new Date().toISOString();
      const bookingId = `bk_${crypto.randomUUID().slice(0, 12)}`;
      const bookingCode = generateCode(db, 'BK', 'bookings', 'booking_code');

      db.prepare(
        `INSERT INTO bookings (
          id, booking_code, group_booking_id, station_id, customer_id, customer_name, customer_phone,
          player_count, scheduled_start_at, scheduled_end_at, duration_minutes, estimated_price,
          status, source, payment_status, session_id, cancel_reason, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'online', 'unpaid', NULL, NULL, ?, NULL, ?, ?)`
      ).run(
        bookingId,
        bookingCode,
        st.id,
        auth.customer.customerId,
        auth.customer.fullName,
        auth.customer.mobileNumber,
        playerCount,
        startIso,
        endIso,
        durationMinutes,
        calc.baseAmount,
        body.notes?.trim() || null,
        nowIso,
        nowIso
      );

      logActivity({
        staff: null,
        action: 'online_booking_created',
        entityType: 'booking',
        entityId: bookingId,
        summary: `Online booking ${bookingCode} on ${st.name} by ${auth.customer.fullName}`,
        createdAt: nowIso,
      });

      const booking = toPlain<BookingRecord>(
        db
          .prepare(
            `SELECT b.*, st.name AS station_name, st.code AS station_code, gc.name AS category_name
             FROM bookings b
             JOIN gaming_stations st ON st.id = b.station_id
             JOIN game_categories gc ON gc.id = st.category_id
             WHERE b.id = ?`
          )
          .get(bookingId)
      );

      return { ok: true as const, booking };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Booking failed' },
      { status: 500 }
    );
  }
}
