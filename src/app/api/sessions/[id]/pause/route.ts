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
    if (ses.status !== 'active') {
      return { error: 'Only active sessions can be paused', status: 400 as const };
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      "UPDATE sessions SET status = 'paused', paused_at = ?, updated_at = ? WHERE id = ?"
    ).run(nowIso, nowIso, id);

    createSessionEvent(db, {
      sessionId: id,
      eventType: 'paused',
      actorStaffId: auth.staff.staffId,
      createdAt: nowIso,
    });

    logActivity({
      staff: auth.staff,
      action: 'session_paused',
      entityType: 'session',
      entityId: id,
      summary: `Paused timer on ${ses.session_code}`,
      createdAt: nowIso,
    });

    return { ok: true as const };
  });

  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
