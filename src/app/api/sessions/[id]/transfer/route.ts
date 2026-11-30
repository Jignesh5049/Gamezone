import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { createSessionEvent, getEffectivePricingForStation } from '@/lib/server/queries';
import type { SessionRecord, StationStatus } from '@/lib/types';

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json()) as {
      targetStationId?: string;
      keepOriginalRate?: boolean;
    };
    const targetStationId = body.targetStationId || '';
    const keepOriginalRate = body.keepOriginalRate !== false;

    if (!targetStationId) {
      return NextResponse.json({ error: 'Target station is required' }, { status: 400 });
    }

    const result = withTransaction((db) => {
      const ses = toPlain<SessionRecord>(
        db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
      );
      if (!ses) return { error: 'Session not found', status: 404 as const };
      if (ses.status !== 'active' && ses.status !== 'paused') {
        return { error: 'Only running sessions can be transferred', status: 400 as const };
      }

      const target = toPlain<{
        id: string;
        category_id: string;
        name: string;
        status: StationStatus;
      }>(
        db
          .prepare('SELECT id, category_id, name, status FROM gaming_stations WHERE id = ?')
          .get(targetStationId)
      );
      if (!target) return { error: 'Target station not found', status: 404 as const };
      if (target.status !== 'available') {
        return { error: `${target.name} is not available`, status: 409 as const };
      }

      const activeOnTarget = db
        .prepare("SELECT 1 FROM sessions WHERE station_id = ? AND status IN ('active', 'paused')")
        .get(target.id);
      if (activeOnTarget) {
        return { error: `${target.name} already has an active session`, status: 409 as const };
      }

      const nowIso = new Date().toISOString();
      const oldStationId = ses.station_id;

      let rate30 = ses.rate_30min;
      let rate60 = ses.rate_60min;
      if (!keepOriginalRate && ses.session_type === 'paid') {
        const rule = getEffectivePricingForStation(db, target.id, target.category_id);
        if (rule) {
          rate30 = rule.rate_30min;
          rate60 = rule.rate_60min;
        }
      }

      db.prepare(
        "UPDATE gaming_stations SET status = 'available', updated_at = ? WHERE id = ?"
      ).run(nowIso, oldStationId);

      db.prepare(
        "UPDATE gaming_stations SET status = 'occupied', updated_at = ? WHERE id = ?"
      ).run(nowIso, target.id);

      db.prepare(
        `UPDATE sessions
         SET station_id = ?, rate_30min = ?, rate_60min = ?, updated_at = ?
         WHERE id = ?`
      ).run(target.id, rate30, rate60, nowIso, id);

      createSessionEvent(db, {
        sessionId: id,
        eventType: 'transferred',
        payload: { fromStationId: oldStationId, toStationId: target.id, toStationName: target.name },
        actorStaffId: auth.staff.staffId,
        createdAt: nowIso,
      });

      logActivity({
        staff: auth.staff,
        action: 'session_transferred',
        entityType: 'session',
        entityId: id,
        summary: `Transferred ${ses.session_code} to ${target.name}`,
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
      { error: err instanceof Error ? err.message : 'Failed to transfer session' },
      { status: 500 }
    );
  }
}
