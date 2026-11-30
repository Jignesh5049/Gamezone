import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import type { StationStatus } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json()) as {
      status?: StationStatus;
      name?: string;
      equipmentModel?: string | null;
      purchaseDate?: string | null;
      purchaseCost?: number | null;
      notes?: string | null;
    };

    const result = withTransaction((db) => {
      const st = toPlain<{ id: string; name: string; status: StationStatus }>(
        db.prepare('SELECT id, name, status FROM gaming_stations WHERE id = ?').get(id)
      );
      if (!st) {
        return { error: 'Station not found', status: 404 as const };
      }

      if (body.status && st.status === 'occupied' && body.status !== 'occupied') {
        return {
          error: 'Cannot change status while a live session is running on this station',
          status: 409 as const,
        };
      }

      const nextStatus = body.status ?? st.status;
      const nextName = body.name?.trim() || st.name;
      const nowIso = new Date().toISOString();

      db.prepare(
        `UPDATE gaming_stations
         SET name = ?,
             status = ?,
             equipment_model = COALESCE(?, equipment_model),
             purchase_date = COALESCE(?, purchase_date),
             purchase_cost = COALESCE(?, purchase_cost),
             notes = COALESCE(?, notes),
             updated_at = ?
         WHERE id = ?`
      ).run(
        nextName,
        nextStatus,
        body.equipmentModel === undefined ? null : body.equipmentModel,
        body.purchaseDate === undefined ? null : body.purchaseDate,
        body.purchaseCost === undefined ? null : body.purchaseCost,
        body.notes === undefined ? null : body.notes,
        nowIso,
        id
      );

      if (body.status === 'maintenance' && st.status !== 'maintenance') {
        const openMaint = db
          .prepare(
            "SELECT id FROM maintenance_records WHERE station_id = ? AND status != 'completed' LIMIT 1"
          )
          .get(id);
        if (!openMaint) {
          db.prepare(
            `INSERT INTO maintenance_records
             (id, station_id, issue_title, description, status, cost, technician, started_at, completed_at, recorded_by, created_at)
             VALUES (?, ?, ?, NULL, 'open', 0, NULL, ?, NULL, ?, ?)`
          ).run(
            `mnt_${crypto.randomUUID().slice(0, 12)}`,
            id,
            'Routine maintenance / service',
            nowIso,
            auth.staff.staffId,
            nowIso
          );
        }
      } else if (body.status === 'available' && st.status === 'maintenance') {
        db.prepare(
          "UPDATE maintenance_records SET status = 'completed', completed_at = ? WHERE station_id = ? AND status != 'completed'"
        ).run(nowIso, id);
      }

      logActivity({
        staff: auth.staff,
        action: 'station_updated',
        entityType: 'station',
        entityId: id,
        summary: `Updated ${nextName} (${nextStatus})`,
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
      { error: err instanceof Error ? err.message : 'Failed to update station' },
      { status: 500 }
    );
  }
}
