import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { getCustomerFreeBalance } from '@/lib/server/customers';
import { createSessionEvent } from '@/lib/server/queries';
import type { SessionRecord } from '@/lib/types';

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json()) as { minutes?: number };
    const extraMinutes = Number(body.minutes ?? 0);
    if (!Number.isFinite(extraMinutes) || extraMinutes <= 0) {
      return NextResponse.json({ error: 'Minutes must be positive' }, { status: 400 });
    }

    const result = withTransaction((db) => {
      const ses = toPlain<SessionRecord>(
        db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
      );
      if (!ses) return { error: 'Session not found', status: 404 as const };
      if (ses.status !== 'active' && ses.status !== 'paused') {
        return { error: 'Only running sessions can be extended', status: 400 as const };
      }

      if (ses.session_type === 'free_reward') {
        if (!ses.customer_id) {
          return { error: 'Customer missing on free reward session', status: 400 as const };
        }
        const balance = getCustomerFreeBalance(db, ses.customer_id);
        if (extraMinutes > balance.availableMinutes) {
          return {
            error: `Only ${balance.availableMinutes} free minutes available to extend`,
            status: 400 as const,
          };
        }
      }

      const nowIso = new Date().toISOString();
      const baseMinutes = ses.planned_duration_minutes ?? 60;
      const newPlanned = baseMinutes + extraMinutes;
      const totalPaused = ses.accumulated_paused_seconds || 0;
      const newExpectedEnd = new Date(
        Date.parse(ses.started_at) + (newPlanned * 60 + totalPaused) * 1000
      ).toISOString();

      const nextAllocated =
        ses.session_type === 'free_reward'
          ? (ses.free_minutes_allocated || 0) + extraMinutes
          : ses.free_minutes_allocated;

      db.prepare(
        `UPDATE sessions
         SET billing_mode = 'fixed',
             planned_duration_minutes = ?,
             free_minutes_allocated = ?,
             expected_end_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(newPlanned, nextAllocated, newExpectedEnd, nowIso, id);

      if (ses.session_type === 'free_reward') {
        db.prepare(
          `UPDATE loyalty_redemptions
           SET reserved_minutes = ?
           WHERE session_id = ? AND status = 'reserved'`
        ).run(nextAllocated, id);
      }

      createSessionEvent(db, {
        sessionId: id,
        eventType: 'extended',
        payload: { addedMinutes: extraMinutes, newPlannedMinutes: newPlanned },
        actorStaffId: auth.staff.staffId,
        createdAt: nowIso,
      });

      logActivity({
        staff: auth.staff,
        action: 'session_extended',
        entityType: 'session',
        entityId: id,
        summary: `Extended ${ses.session_code} by +${extraMinutes}m`,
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
      { error: err instanceof Error ? err.message : 'Failed to extend session' },
      { status: 500 }
    );
  }
}
