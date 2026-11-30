import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { findOrCreateCustomer, getCustomerFreeBalance } from '@/lib/server/customers';
import {
  createSessionEvent,
  generateCode,
  getEffectivePricingForStation,
} from '@/lib/server/queries';
import type { BookingRecord, SessionRecord, SessionType, StationStatus } from '@/lib/types';

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    let sessionType: SessionType = 'paid';
    let freeMinutesToUse = 0;
    try {
      const body = (await req.json()) as {
        sessionType?: SessionType;
        freeMinutesToUse?: number;
      };
      if (body.sessionType === 'free_reward') {
        sessionType = 'free_reward';
        freeMinutesToUse = Number(body.freeMinutesToUse ?? 0);
      }
    } catch {
      // Optional JSON body
    }

    const result = withTransaction((db) => {
      const booking = toPlain<BookingRecord>(
        db.prepare('SELECT * FROM bookings WHERE id = ?').get(id)
      );
      if (!booking) return { error: 'Booking not found', status: 404 as const };

      if (booking.status === 'checked_in' || booking.session_id) {
        return {
          error: 'Booking has already been checked in',
          status: 409 as const,
        };
      }
      if (booking.status !== 'confirmed' && booking.status !== 'pending') {
        return {
          error: `Cannot check in a booking with status "${booking.status}"`,
          status: 409 as const,
        };
      }

      const existingSessionForBooking = db
        .prepare('SELECT 1 FROM sessions WHERE booking_id = ?')
        .get(booking.id);
      if (existingSessionForBooking) {
        return {
          error: 'A session already exists for this booking',
          status: 409 as const,
        };
      }

      const station = toPlain<{
        id: string;
        category_id: string;
        name: string;
        status: StationStatus;
      }>(
        db
          .prepare('SELECT id, category_id, name, status FROM gaming_stations WHERE id = ?')
          .get(booking.station_id)
      );
      if (!station) return { error: 'Station not found', status: 404 as const };
      if (station.status !== 'available') {
        return {
          error: `${station.name} is currently ${station.status} — end or move the current session first`,
          status: 409 as const,
        };
      }

      const activeOnStation = db
        .prepare("SELECT 1 FROM sessions WHERE station_id = ? AND status IN ('active', 'paused')")
        .get(station.id);
      if (activeOnStation) {
        return {
          error: `${station.name} already has a running session`,
          status: 409 as const,
        };
      }

      const nowIso = new Date().toISOString();

      // Identify existing customer profile or link without creating duplicates
      let customerId = booking.customer_id;
      let customerName = booking.customer_name;
      let customerMobile = booking.customer_phone || '';

      if (!customerId && customerMobile) {
        const cust = findOrCreateCustomer(db, {
          fullName: customerName,
          mobileNumber: customerMobile,
          visitAtIso: nowIso,
        });
        customerId = cust.id;
        customerName = cust.full_name;
        customerMobile = cust.mobile_number;
      } else if (customerId) {
        const existingCust = toPlain<{
          id: string;
          full_name: string;
          mobile_number: string;
        }>(
          db.prepare('SELECT id, full_name, mobile_number FROM customers WHERE id = ?').get(customerId)
        );
        if (existingCust) {
          customerName = existingCust.full_name;
          customerMobile = existingCust.mobile_number;
          db.prepare(
            `UPDATE customers
             SET first_visit_at = COALESCE(first_visit_at, ?),
                 last_visit_at = ?,
                 updated_at = ?
             WHERE id = ?`
          ).run(nowIso, nowIso, nowIso, existingCust.id);
        }
      }

      let plannedDuration = booking.duration_minutes;
      let freeAllocated = 0;

      if (sessionType === 'free_reward') {
        if (!customerId) {
          return {
            error: 'Customer profile required to redeem free loyalty hours',
            status: 400 as const,
          };
        }
        const balance = getCustomerFreeBalance(db, customerId);
        const desired = freeMinutesToUse > 0 ? freeMinutesToUse : booking.duration_minutes;
        if (desired > balance.availableMinutes) {
          return {
            error: `Only ${balance.availableMinutes} free minutes available`,
            status: 400 as const,
          };
        }
        plannedDuration = desired;
        freeAllocated = desired;
      }

      const rule = getEffectivePricingForStation(db, station.id, station.category_id);
      const rate30 = sessionType === 'free_reward' ? 0 : (rule?.rate_30min ?? 100);
      const rate60 = sessionType === 'free_reward' ? 0 : (rule?.rate_60min ?? rate30 * 2);
      const inc = rule?.billing_increment_minutes ?? 30;
      const offerPct = sessionType === 'free_reward' ? 0 : (rule?.offer_discount_percent ?? 0);

      const sessionId = `ses_${crypto.randomUUID().slice(0, 12)}`;
      const sessionCode = generateCode(db, 'SES', 'sessions', 'session_code');
      const expectedEndIso = new Date(
        Date.parse(nowIso) + plannedDuration * 60_000
      ).toISOString();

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
          'active', 'fixed', ?, ?, ?, ?,
          ?, ?, ?, NULL, NULL, 0,
          0, 0, 0, 0, NULL,
          NULL, 0, 0, ?, ?, NULL,
          ?, NULL, ?, ?
        )`
      ).run(
        sessionId,
        sessionCode,
        booking.group_booking_id,
        station.id,
        customerId,
        customerName,
        customerMobile || null,
        booking.player_count,
        sessionType,
        freeAllocated,
        booking.id,
        inc,
        rate30,
        rate60,
        offerPct,
        plannedDuration,
        nowIso,
        expectedEndIso,
        sessionType === 'free_reward' ? 'paid' : 'unpaid',
        booking.notes || `Checked in from booking ${booking.booking_code}`,
        auth.staff.staffId,
        nowIso,
        nowIso
      );

      if (sessionType === 'free_reward' && customerId && freeAllocated > 0) {
        db.prepare(
          `INSERT INTO loyalty_redemptions
           (id, customer_id, session_id, reserved_minutes, redeemed_minutes, status, redeemed_at, created_at)
           VALUES (?, ?, ?, ?, 0, 'reserved', ?, ?)`
        ).run(
          `lred_${crypto.randomUUID().slice(0, 12)}`,
          customerId,
          sessionId,
          freeAllocated,
          nowIso,
          nowIso
        );
      }

      db.prepare(
        "UPDATE gaming_stations SET status = 'occupied', updated_at = ? WHERE id = ?"
      ).run(nowIso, station.id);

      db.prepare(
        `UPDATE bookings
         SET status = 'checked_in',
             customer_id = COALESCE(customer_id, ?),
             session_id = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(customerId, sessionId, nowIso, booking.id);

      createSessionEvent(db, {
        sessionId,
        eventType: 'checked_in_from_booking',
        payload: {
          bookingId: booking.id,
          bookingCode: booking.booking_code,
          stationName: station.name,
          customerName,
        },
        actorStaffId: auth.staff.staffId,
        createdAt: nowIso,
      });

      logActivity({
        staff: auth.staff,
        action: 'booking_checked_in',
        entityType: 'booking',
        entityId: booking.id,
        summary: `Checked in ${booking.booking_code} (${customerName}) -> ${sessionCode} on ${station.name}`,
        createdAt: nowIso,
      });

      const createdSession = toPlain<SessionRecord>(
        db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId)
      );

      return { ok: true as const, session: createdSession };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Check-in failed' },
      { status: 500 }
    );
  }
}
