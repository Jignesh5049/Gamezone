import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { createSessionEvent, getSessionDetailById } from '@/lib/server/queries';
import type { SessionRecord } from '@/lib/types';

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;
  const db = getDb();
  const detail = getSessionDetailById(db, id);
  if (!detail) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }
  return NextResponse.json(detail);
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json()) as {
      action?: 'notes' | 'cancel';
      notes?: string;
      cancelReason?: string;
    };

    const result = withTransaction((db) => {
      const ses = toPlain<SessionRecord>(
        db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
      );
      if (!ses) {
        return { error: 'Session not found', status: 404 as const };
      }

      const nowIso = new Date().toISOString();

      if (body.action === 'cancel') {
        if (ses.status === 'completed' || ses.status === 'cancelled') {
          return { error: 'Only active or paused sessions can be cancelled', status: 400 as const };
        }
        const reason = (body.cancelReason || '').trim();
        if (!reason) {
          return { error: 'Cancellation reason is required', status: 400 as const };
        }

        db.prepare(
          `UPDATE sessions
           SET status = 'cancelled',
               ended_at = ?,
               cancel_reason = ?,
               ended_by = ?,
               billable_minutes = 0,
               final_amount = 0,
               updated_at = ?
           WHERE id = ?`
        ).run(nowIso, reason, auth.staff.staffId, nowIso, id);

        db.prepare(
          "UPDATE gaming_stations SET status = 'available', updated_at = ? WHERE id = ?"
        ).run(nowIso, ses.station_id);

        if (ses.session_type === 'free_reward') {
          db.prepare(
            `UPDATE loyalty_redemptions
             SET status = 'cancelled', reserved_minutes = 0, redeemed_minutes = 0
             WHERE session_id = ?`
          ).run(id);
        }

        if (ses.booking_id) {
          db.prepare(
            `UPDATE bookings
             SET status = 'cancelled', cancel_reason = ?, updated_at = ?
             WHERE id = ?`
          ).run(reason, nowIso, ses.booking_id);
        }

        createSessionEvent(db, {
          sessionId: id,
          eventType: 'cancelled',
          payload: { reason },
          actorStaffId: auth.staff.staffId,
          createdAt: nowIso,
        });

        logActivity({
          staff: auth.staff,
          action: 'session_cancelled',
          entityType: 'session',
          entityId: id,
          summary: `Cancelled session ${ses.session_code} (${reason})`,
          createdAt: nowIso,
        });

        return { ok: true as const };
      }

      // Default: update notes
      db.prepare('UPDATE sessions SET notes = ?, updated_at = ? WHERE id = ?').run(
        body.notes ?? null,
        nowIso,
        id
      );

      return { ok: true as const };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update session' },
      { status: 500 }
    );
  }
}
