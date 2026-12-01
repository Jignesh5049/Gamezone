import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, withTransaction } from '@/lib/server/db';
import { checkSlotConflict } from '@/lib/server/availability';
import { validateBookingCheckIn } from '@/lib/server/booking-management';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { findOrCreateCustomer, getCustomerFreeBalance } from '@/lib/server/customers';
import {
  createSessionEvent,
  generateCode,
  getEffectivePricingForStation,
  listFilteredSessions,
} from '@/lib/server/queries';
import { isValidMobileNumber, normalizeMobileNumber } from '@/lib/phone';
import type { BillingMode, BookingRecord, SessionRecord, SessionType, StationStatus } from '@/lib/types';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const sp = req.nextUrl.searchParams;
  const db = getDb();
  const sessions = listFilteredSessions(db, {
    preset: sp.get('preset') || '30d',
    from: sp.get('from') || undefined,
    to: sp.get('to') || undefined,
    categoryId: sp.get('categoryId') || 'all',
    stationId: sp.get('stationId') || 'all',
    paymentStatus: sp.get('paymentStatus') || 'all',
    sessionType: sp.get('sessionType') || 'all',
    status: sp.get('status') || 'all',
    search: sp.get('search') || undefined,
  });

  return NextResponse.json({ sessions });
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
      sessionType?: SessionType;
      billingMode?: BillingMode;
      plannedDurationMinutes?: number | null;
      bookingId?: string | null;
      lateArrivalConfirmed?: boolean;
      notes?: string | null;
    };

    const stationIds = Array.isArray(body.stationIds) ? body.stationIds.filter(Boolean) : [];
    if (stationIds.length === 0) {
      return NextResponse.json({ error: 'Select at least one gaming station' }, { status: 400 });
    }

    const customerName = (body.customerName || '').trim();
    const customerMobile = normalizeMobileNumber(body.customerMobile || '');
    if (!customerName) {
      return NextResponse.json({ error: 'Customer name is required' }, { status: 400 });
    }
    if (!isValidMobileNumber(customerMobile)) {
      return NextResponse.json(
        { error: 'Valid 10-digit customer mobile number is required' },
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

    const sessionType: SessionType =
      body.sessionType === 'free_reward' ? 'free_reward' : 'paid';

    const requestedDuration =
      body.plannedDurationMinutes !== null && body.plannedDurationMinutes !== undefined
        ? Number(body.plannedDurationMinutes)
        : null;

    if (sessionType === 'free_reward') {
      if (stationIds.length > 1) {
        return NextResponse.json(
          { error: 'Free Loyalty Reward sessions must be started on a single station' },
          { status: 400 }
        );
      }
      if (!requestedDuration || requestedDuration < 1) {
        return NextResponse.json(
          { error: 'Specify the number of free gameplay minutes to redeem' },
          { status: 400 }
        );
      }
    }

    const billingMode: BillingMode =
      sessionType === 'free_reward'
        ? 'fixed'
        : body.billingMode === 'pay_as_you_play'
          ? 'pay_as_you_play'
          : 'fixed';

    if (billingMode === 'fixed' && (!requestedDuration || !Number.isInteger(requestedDuration) || requestedDuration < 1 || requestedDuration > 1440)) {
      return NextResponse.json(
        { error: 'Valid planned duration in minutes is required for fixed sessions' },
        { status: 400 }
      );
    }

    const result = withTransaction((db) => {
      const nowIso = new Date().toISOString();
      const playMinutes = billingMode === 'fixed' ? requestedDuration! : 120;
      const endIso = new Date(Date.parse(nowIso) + playMinutes * 60_000).toISOString();
      if (body.bookingId) {
        const booking = toPlain<BookingRecord>(db.prepare('SELECT * FROM bookings WHERE id = ?').get(body.bookingId));
        if (!booking) return { error: 'Booking not found', status: 404 };
        if (stationIds.length !== 1 || stationIds[0] !== booking.station_id ||
            !booking.customer_phone || normalizeMobileNumber(booking.customer_phone) !== customerMobile ||
            billingMode !== 'fixed') {
          return { error: 'Use the booked station and customer for check-in', status: 400 };
        }
        const checkInError = validateBookingCheckIn(db, booking, nowIso, playMinutes, body.lateArrivalConfirmed === true);
        if (checkInError) return { error: checkInError, status: 409 };
      } else {
        for (const stationId of stationIds) {
          const conflict = checkSlotConflict(db, { stationId, startIso: nowIso, endIso });
          if (conflict.conflict) return { error: conflict.message ?? 'Station unavailable', status: conflict.reason === 'invalid' ? 404 : 409 };
        }
      }
      const customer = findOrCreateCustomer(db, {
        fullName: customerName,
        mobileNumber: customerMobile,
        visitAtIso: nowIso,
      });

      if (sessionType === 'free_reward' && requestedDuration) {
        const balance = getCustomerFreeBalance(db, customer.id);
        if (balance.availableMinutes <= 0) {
          return {
            error: 'This customer has no available free loyalty gameplay hours',
            status: 400 as const,
          };
        }
        if (requestedDuration > balance.availableMinutes) {
          return {
            error: `Requested ${requestedDuration} minutes exceeds customer's available ${balance.availableMinutes} free minutes`,
            status: 400 as const,
          };
        }
      }

      const groupBookingId =
        stationIds.length > 1 ? `grp_${crypto.randomUUID().slice(0, 8)}` : null;

      const createdSessions: SessionRecord[] = [];

      for (const stId of stationIds) {
        const st = toPlain<{
          id: string;
          category_id: string;
          name: string;
          status: StationStatus;
        }>(
          db
            .prepare('SELECT id, category_id, name, status FROM gaming_stations WHERE id = ?')
            .get(stId)
        );
        if (!st) {
          throw new Error('Selected station not found');
        }
        if (st.status !== 'available') {
          throw new Error(`${st.name} is currently ${st.status} and cannot start a session`);
        }
        const existingActive = db
          .prepare("SELECT 1 FROM sessions WHERE station_id = ? AND status IN ('active', 'paused')")
          .get(st.id);
        if (existingActive) {
          throw new Error(`${st.name} already has an active session`);
        }

        const rule = getEffectivePricingForStation(db, st.id, st.category_id);
        const rate30 = sessionType === 'free_reward' ? 0 : (rule?.rate_30min ?? 100);
        const rate60 = sessionType === 'free_reward' ? 0 : (rule?.rate_60min ?? rate30 * 2);
        const inc = rule?.billing_increment_minutes ?? 30;
        const offerPct = sessionType === 'free_reward' ? 0 : (rule?.offer_discount_percent ?? 0);

        const sessionId = `ses_${crypto.randomUUID().slice(0, 12)}`;
        const sessionCode = generateCode(db, 'SES', 'sessions', 'session_code');
        const expectedEndIso =
          billingMode === 'fixed' && requestedDuration
            ? new Date(Date.parse(nowIso) + requestedDuration * 60_000).toISOString()
            : null;
        const freeAllocated = sessionType === 'free_reward' ? requestedDuration || 0 : 0;

        db.prepare(
          `INSERT INTO sessions (
            id, session_code, group_booking_id, station_id, customer_id, customer_name, customer_mobile,
            player_count, session_type, free_minutes_allocated, free_minutes_redeemed, booking_id, loyalty_credited,
            status, billing_mode, billing_increment_minutes, rate_30min, rate_60min, offer_discount_percent,
            planned_duration_minutes, started_at, expected_end_at, ended_at, paused_at, accumulated_paused_seconds,
            billable_minutes, base_amount, additional_charges, discount_amount, discount_reason,
            discount_authorized_by, final_amount, paid_amount, payment_status, notes, cancel_reason,
            started_by, ended_by, created_at, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, 0, ?, 0,
            'active', ?, ?, ?, ?, ?,
            ?, ?, ?, NULL, NULL, 0,
            0, 0, 0, 0, NULL,
            NULL, 0, 0, ?, ?, NULL,
            ?, NULL, ?, ?
          )`
        ).run(
          sessionId,
          sessionCode,
          groupBookingId,
          st.id,
          customer.id,
          customer.full_name,
          customer.mobile_number,
          playerCount,
          sessionType,
          freeAllocated,
          body.bookingId && stationIds.length === 1 ? body.bookingId : null,
          billingMode,
          inc,
          rate30,
          rate60,
          offerPct,
          billingMode === 'fixed' ? requestedDuration : null,
          nowIso,
          expectedEndIso,
          sessionType === 'free_reward' ? 'paid' : 'unpaid',
          body.notes?.trim() || null,
          auth.staff.staffId,
          nowIso,
          nowIso
        );

        if (sessionType === 'free_reward' && freeAllocated > 0) {
          db.prepare(
            `INSERT INTO loyalty_redemptions
             (id, customer_id, session_id, reserved_minutes, redeemed_minutes, status, redeemed_at, created_at)
             VALUES (?, ?, ?, ?, 0, 'reserved', ?, ?)`
          ).run(
            `lred_${crypto.randomUUID().slice(0, 12)}`,
            customer.id,
            sessionId,
            freeAllocated,
            nowIso,
            nowIso
          );
        }

        db.prepare(
          "UPDATE gaming_stations SET status = 'occupied', updated_at = ? WHERE id = ?"
        ).run(nowIso, st.id);

        createSessionEvent(db, {
          sessionId,
          eventType: 'started',
          payload: {
            stationName: st.name,
            customerName: customer.full_name,
            customerMobile: customer.mobile_number,
            playerCount,
            sessionType,
            billingMode,
            plannedDurationMinutes: requestedDuration,
          },
          actorStaffId: auth.staff.staffId,
          createdAt: nowIso,
        });

        logActivity({
          staff: auth.staff,
          action: 'session_started',
          entityType: 'session',
          entityId: sessionId,
          summary: `Started ${sessionType === 'free_reward' ? 'FREE reward ' : ''}session ${sessionCode} on ${st.name} for ${customer.full_name}`,
          createdAt: nowIso,
        });

        const inserted = toPlain<SessionRecord>(
          db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId)
        );
        if (inserted) createdSessions.push(inserted);
      }

      if (body.bookingId && createdSessions[0]) {
        db.prepare(
          `UPDATE bookings
           SET status = 'checked_in', session_id = ?, updated_at = ?
           WHERE id = ? AND status IN ('pending', 'confirmed')`
        ).run(createdSessions[0].id, nowIso, body.bookingId);
      }

      return { ok: true as const, customer, sessions: createdSessions };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not start session';
    const status = message.includes('already') || message.includes('currently') ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
