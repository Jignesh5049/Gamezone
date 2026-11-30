import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { getCustomerDetail } from '@/lib/server/customers';

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;
  const db = getDb();
  const detail = getCustomerDetail(db, id);
  if (!detail) {
    return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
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
      fullName?: string;
      notes?: string | null;
    };

    const result = withTransaction((db) => {
      const existing = toPlain<{ id: string; full_name: string }>(
        db.prepare('SELECT id, full_name FROM customers WHERE id = ?').get(id)
      );
      if (!existing) {
        return { error: 'Customer not found', status: 404 as const };
      }

      const nextName = body.fullName?.trim() || existing.full_name;
      const nowIso = new Date().toISOString();

      db.prepare(
        `UPDATE customers
         SET full_name = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextName, body.notes === undefined ? null : body.notes, nowIso, id);

      logActivity({
        staff: auth.staff,
        action: 'customer_updated',
        entityType: 'customer',
        entityId: id,
        summary: `Updated customer profile for ${nextName}`,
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
      { error: err instanceof Error ? err.message : 'Failed to update customer' },
      { status: 500 }
    );
  }
}
