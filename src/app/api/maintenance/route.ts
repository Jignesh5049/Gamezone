import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { listMaintenance } from '@/lib/server/queries';
import type { StationStatus } from '@/lib/types';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  return NextResponse.json({ records: listMaintenance(db) });
}

export async function POST(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  try {
    const body = (await req.json()) as {
      stationId?: string;
      issueTitle?: string;
      description?: string | null;
      cost?: number;
      technician?: string | null;
      setStationMaintenance?: boolean;
    };

    const title = (body.issueTitle || '').trim();
    if (!body.stationId || !title) {
      return NextResponse.json(
        { error: 'Station and issue title are required' },
        { status: 400 }
      );
    }

    const result = withTransaction((db) => {
      const st = toPlain<{ id: string; name: string; status: StationStatus }>(
        db.prepare('SELECT id, name, status FROM gaming_stations WHERE id = ?').get(body.stationId!)
      );
      if (!st) return { error: 'Station not found', status: 404 as const };

      if (body.setStationMaintenance && st.status === 'occupied') {
        return {
          error: 'End the active session before putting this station into maintenance',
          status: 409 as const,
        };
      }

      const nowIso = new Date().toISOString();
      const id = `mnt_${crypto.randomUUID().slice(0, 12)}`;

      db.prepare(
        `INSERT INTO maintenance_records
         (id, station_id, issue_title, description, status, cost, technician, started_at, completed_at, recorded_by, created_at)
         VALUES (?, ?, ?, ?, 'open', ?, ?, ?, NULL, ?, ?)`
      ).run(
        id,
        st.id,
        title,
        body.description?.trim() || null,
        Math.max(0, Number(body.cost ?? 0)),
        body.technician?.trim() || null,
        nowIso,
        auth.staff.staffId,
        nowIso
      );

      if (body.setStationMaintenance) {
        db.prepare(
          "UPDATE gaming_stations SET status = 'maintenance', updated_at = ? WHERE id = ?"
        ).run(nowIso, st.id);
      }

      logActivity({
        staff: auth.staff,
        action: 'maintenance_logged',
        entityType: 'maintenance',
        entityId: id,
        summary: `Logged maintenance on ${st.name}: ${title}`,
        createdAt: nowIso,
      });

      return { ok: true as const, id };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to log maintenance' },
      { status: 500 }
    );
  }
}
