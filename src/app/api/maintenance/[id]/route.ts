import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import type { MaintenanceRecord } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  const result = withTransaction((db) => {
    const rec = toPlain<MaintenanceRecord>(
      db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(id)
    );
    if (!rec) return { error: 'Maintenance record not found', status: 404 as const };

    const nowIso = new Date().toISOString();
    db.prepare(
      "UPDATE maintenance_records SET status = 'completed', completed_at = ? WHERE id = ?"
    ).run(nowIso, id);

    db.prepare(
      "UPDATE gaming_stations SET status = 'available', updated_at = ? WHERE id = ? AND status = 'maintenance'"
    ).run(nowIso, rec.station_id);

    logActivity({
      staff: auth.staff,
      action: 'maintenance_completed',
      entityType: 'maintenance',
      entityId: id,
      summary: `Completed maintenance: ${rec.issue_title}`,
      createdAt: nowIso,
    });

    return { ok: true as const };
  });

  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
