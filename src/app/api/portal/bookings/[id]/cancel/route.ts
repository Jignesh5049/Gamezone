import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireCustomerAuth } from '@/lib/server/auth';
import { readPolicies } from '@/lib/server/policies';
import type { BookingRecord } from '@/lib/types';

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireCustomerAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  const raw = await req.text();
  const input = z.object({ reason: z.string().trim().max(500).optional() })
    .safeParse(raw ? await new Response(raw).json().catch(() => null) : {});
  if (!input.success) return NextResponse.json({ error: 'Invalid cancellation reason' }, { status: 400 });
  const reason = input.data.reason || 'Cancelled by customer online';

  const result = withTransaction((db) => {
    const b = toPlain<BookingRecord>(
      db
        .prepare('SELECT * FROM bookings WHERE id = ? AND customer_id = ?')
        .get(id, auth.customer.customerId)
    );
    if (!b) return { error: 'Booking not found', status: 404 as const };

    if (b.status !== 'pending' && b.status !== 'confirmed') {
      return {
        error: `Cannot cancel booking with status "${b.status.replace('_', ' ')}"`,
        status: 400 as const,
      };
    }

    const cutoffMins = readPolicies(db).cancellation_cutoff_minutes;
    const msUntilStart = Date.parse(b.scheduled_start_at) - Date.now();
    if (msUntilStart < cutoffMins * 60_000) {
      return {
        error: `Online cancellations must be made at least ${cutoffMins} minutes before the scheduled start time`,
        status: 400 as const,
      };
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE bookings
       SET status = 'cancelled', cancel_reason = ?, updated_at = ?
       WHERE id = ?`
    ).run(reason, nowIso, id);

    logActivity({
      staff: null,
      action: 'online_booking_cancelled',
      entityType: 'booking',
      entityId: id,
      summary: `${auth.customer.fullName} cancelled booking ${b.booking_code}`,
      createdAt: nowIso,
    });

    return { ok: true as const };
  });

  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
