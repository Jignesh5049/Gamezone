import { NextRequest, NextResponse } from 'next/server';
import { toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import type { BillingMode, PricingRule } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json()) as {
      name?: string;
      rate30Min?: number;
      rate60Min?: number;
      defaultBillingMode?: BillingMode;
      billingIncrementMinutes?: 15 | 30 | 60;
      offerLabel?: string | null;
      offerDiscountPercent?: number;
    };

    const result = withTransaction((db) => {
      const existing = toPlain<PricingRule>(
        db.prepare('SELECT * FROM pricing_rules WHERE id = ?').get(id)
      );
      if (!existing) return { error: 'Pricing rule not found', status: 404 as const };

      const nowIso = new Date().toISOString();
      const nextName = body.name?.trim() || existing.name;
      const r30 = body.rate30Min !== undefined ? Math.max(0, Number(body.rate30Min)) : existing.rate_30min;
      const r60 = body.rate60Min !== undefined ? Math.max(0, Number(body.rate60Min)) : existing.rate_60min;

      db.prepare(
        `UPDATE pricing_rules
         SET name = ?, rate_30min = ?, rate_60min = ?, custom_hourly_rate = ?,
             default_billing_mode = ?, billing_increment_minutes = ?,
             offer_label = ?, offer_discount_percent = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextName,
        r30,
        r60,
        r60,
        body.defaultBillingMode ?? existing.default_billing_mode,
        body.billingIncrementMinutes ?? existing.billing_increment_minutes,
        body.offerLabel === undefined ? existing.offer_label : body.offerLabel?.trim() || null,
        body.offerDiscountPercent !== undefined
          ? Math.min(100, Math.max(0, Number(body.offerDiscountPercent)))
          : existing.offer_discount_percent,
        nowIso,
        id
      );

      logActivity({
        staff: auth.staff,
        action: 'pricing_updated',
        entityType: 'pricing',
        entityId: id,
        summary: `Updated pricing rule "${nextName}" (₹${r30}/30m)`,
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
      { error: err instanceof Error ? err.message : 'Failed to update pricing rule' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  const result = withTransaction((db) => {
    const existing = toPlain<PricingRule>(
      db.prepare('SELECT * FROM pricing_rules WHERE id = ?').get(id)
    );
    if (!existing) return { error: 'Pricing rule not found', status: 404 as const };
    if (!existing.station_id) {
      return {
        error: 'Default category rate cards cannot be deleted — edit them instead',
        status: 400 as const,
      };
    }

    db.prepare('DELETE FROM pricing_rules WHERE id = ?').run(id);
    logActivity({
      staff: auth.staff,
      action: 'pricing_deleted',
      entityType: 'pricing',
      entityId: id,
      summary: `Deleted station pricing override "${existing.name}"`,
    });
    return { ok: true as const };
  });

  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
