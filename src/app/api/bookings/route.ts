import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { checkSlotConflict } from '@/lib/server/availability';
import { findOrCreateCustomer } from '@/lib/server/customers';
import { generateCode, getEffectivePricingForStation, listBookings } from '@/lib/server/queries';
import { calculateRentalAmount } from '@/lib/timer';
import { isValidMobileNumber, normalizeMobileNumber } from '@/lib/phone';
import type { BookingRecord } from '@/lib/types';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const sp = req.nextUrl.searchParams;
  const db = getDb();
  const bookings = listBookings(db, {
    status: sp.get('status') || 'all',
    search: sp.get('search') || '',
  });
  return NextResponse.json({ bookings });
}

export async function POST(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  try {
    const body = (await req.json()) as {
      stationIds?: string[];
      customerName?: string;
      customerMobile?: string;
      playerCount?: number;
      scheduledStartAt?: string;
      durationMinutes?: number;
      notes?: string | null;
    };

    const stationIds = Array.isArray(body.stationIds) ? body.stationIds.filter(Boolean) : [];
    if (stationIds.length === 0) {
      return NextResponse.json({ error: 'Select at least one station' }, { status: 400 });
    }

    const customerName = (body.customerName || '').trim();
    const customerMobile = normalizeMobileNumber(body.customerMobile || '');
    if (!customerName) {
      return NextResponse.json({ error: 'Customer name is required' }, { status: 400 });
    }
    if (!isValidMobileNumber(customerMobile)) {
      return NextResponse.json(
        { error: 'Valid 10-digit mobile number is required' },
        { status: 400 }
      );
    }

    const playerCount = Number(body.playerCount ?? 1);
    if (!Number.isInteger(playerCount) || playerCount < 1 || playerCount > 4) {
      return NextResponse.json(
        { error: 'Number of players must be between 1 and 4' },
        { status: 400 }
      );
    }

    const durationMinutes = Number(body.durationMinutes ?? 60);
    if (!Number.isFinite(durationMinutes) || durationMinutes < 15) {
      return NextResponse.json(
        { error: 'Duration must be at least 15 minutes' },
        { status: 400 }
      );
    }

    const startMs = Date.parse(body.scheduledStartAt || '');
    if (Number.isNaN(startMs)) {
      return NextResponse.json({ error: 'Valid scheduled start time is required' }, { status: 400 });
    }
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(startMs + durationMinutes * 60_000).toISOString();

    const result = withTransaction((db) => {
      const nowIso = new Date().toISOString();
      const customer = findOrCreateCustomer(db, {
        fullName: customerName,
        mobileNumber: customerMobile,
      });

      const groupId = stationIds.length > 1 ? `bgrp_${crypto.randomUUID().slice(0, 8)}` : null;
      const created: BookingRecord[] = [];

      for (const stId of stationIds) {
        const conflict = checkSlotConflict(db, {
          stationId: stId,
          startIso,
          endIso,
        });
        if (conflict.conflict) {
          return {
            error: conflict.message || 'Selected time slot is unavailable',
            status: conflict.reason === 'invalid' ? (404 as const) : (409 as const),
          };
        }

        const st = toPlain<{ id: string; category_id: string; name: string }>(
          db.prepare('SELECT id, category_id, name FROM gaming_stations WHERE id = ?').get(stId)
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

        const bookingId = `bk_${crypto.randomUUID().slice(0, 12)}`;
        const bookingCode = generateCode(db, 'BK', 'bookings', 'booking_code');

        db.prepare(
          `INSERT INTO bookings (
            id, booking_code, group_booking_id, station_id, customer_id, customer_name, customer_phone,
            player_count, scheduled_start_at, scheduled_end_at, duration_minutes, estimated_price,
            status, source, payment_status, session_id, cancel_reason, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'admin', 'unpaid', NULL, NULL, ?, ?, ?, ?)`
        ).run(
          bookingId,
          bookingCode,
          groupId,
          st.id,
          customer.id,
          customer.full_name,
          customer.mobile_number,
          playerCount,
          startIso,
          endIso,
          durationMinutes,
          calc.baseAmount,
          body.notes?.trim() || null,
          auth.staff.staffId,
          nowIso,
          nowIso
        );

        logActivity({
          staff: auth.staff,
          action: 'booking_created',
          entityType: 'booking',
          entityId: bookingId,
          summary: `Created booking ${bookingCode} on ${st.name} for ${customer.full_name}`,
          createdAt: nowIso,
        });

        const row = toPlain<BookingRecord>(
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
        if (row) created.push(row);
      }

      return { ok: true as const, bookings: created };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not create booking' },
      { status: 500 }
    );
  }
}
