import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { checkSlotConflict } from '@/lib/server/availability';
import type { BookingRecord, BookingStatus } from '@/lib/types';

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;
  const db = getDb();
  const booking = toPlain<BookingRecord>(
    db
      .prepare(
        `SELECT b.*, st.name AS station_name, st.code AS station_code, gc.name AS category_name,
                c.customer_code
         FROM bookings b
         JOIN gaming_stations st ON st.id = b.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         LEFT JOIN customers c ON c.id = b.customer_id
         WHERE b.id = ?`
      )
      .get(id)
  );
  if (!booking) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
  }
  return NextResponse.json({ booking });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json().catch(() => null)) as {
      status?: BookingStatus;
      reason?: string;
    } | null;

    const allowed: BookingStatus[] = ['confirmed', 'rejected', 'cancelled'];
    if (!body?.status || !allowed.includes(body.status) || (body.reason !== undefined && typeof body.reason !== 'string')) {
      return NextResponse.json(
        { error: 'Status must be confirmed, rejected, or cancelled' },
        { status: 400 }
      );
    }

    const result = withTransaction((db) => {
      const b = toPlain<BookingRecord>(
        db.prepare('SELECT * FROM bookings WHERE id = ?').get(id)
      );
      if (!b) return { error: 'Booking not found', status: 404 as const };

      const canTransition = b.status === 'pending' || (b.status === 'confirmed' && body.status === 'cancelled');
      if (!canTransition || b.session_id) {
        return { error: `Cannot mark a ${b.status} booking as ${body.status}`, status: 409 as const };
      }

      if (body.status === 'confirmed') {
        const conflict = checkSlotConflict(db, {
          stationId: b.station_id,
          startIso: b.scheduled_start_at,
          endIso: b.scheduled_end_at,
          excludeBookingId: b.id,
        });
        if (conflict.conflict) {
          return {
            error: conflict.message || 'Time slot conflict prevents confirming this booking',
            status: 409 as const,
          };
        }
      }

      const nowIso = new Date().toISOString();
      db.prepare(
        `UPDATE bookings
         SET status = ?, cancel_reason = COALESCE(?, cancel_reason), updated_at = ?
         WHERE id = ?`
      ).run(body.status, body.reason?.trim() || null, nowIso, id);

      logActivity({
        staff: auth.staff,
        action: `booking_${body.status}`,
        entityType: 'booking',
        entityId: id,
        summary: `Marked booking ${b.booking_code} as ${body.status}`,
        createdAt: nowIso,
      });

      return { ok: true as const };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update booking' },
      { status: 500 }
    );
  }
}
