import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { createSessionEvent } from '@/lib/server/queries';
import type { SessionRecord } from '@/lib/types';

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  const result = withTransaction((db) => {
    const ses = toPlain<SessionRecord>(
      db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
    );
    if (!ses) return { error: 'Session not found', status: 404 as const };
    if (ses.status !== 'paused' || !ses.paused_at) {
      return { error: 'Only paused sessions can be resumed', status: 400 as const };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const pausedSec = Math.max(0, Math.floor((nowMs - Date.parse(ses.paused_at)) / 1000));
    const totalPaused = (ses.accumulated_paused_seconds || 0) + pausedSec;
    const nextExpectedEnd =
      ses.billing_mode === 'fixed' && ses.planned_duration_minutes
        ? new Date(
            Date.parse(ses.started_at) +
              (ses.planned_duration_minutes * 60 + totalPaused) * 1000
          ).toISOString()
        : ses.expected_end_at;

    db.prepare(
      `UPDATE sessions
       SET status = 'active',
           paused_at = NULL,
           accumulated_paused_seconds = ?,
           expected_end_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(totalPaused, nextExpectedEnd, nowIso, id);

    createSessionEvent(db, {
      sessionId: id,
      eventType: 'resumed',
      payload: { pausedSeconds: pausedSec },
      actorStaffId: auth.staff.staffId,
      createdAt: nowIso,
    });

    logActivity({
      staff: auth.staff,
      action: 'session_resumed',
      entityType: 'session',
      entityId: id,
      summary: `Resumed timer on ${ses.session_code} (paused ${pausedSec}s)`,
      createdAt: nowIso,
    });

    return { ok: true as const };
  });

  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
