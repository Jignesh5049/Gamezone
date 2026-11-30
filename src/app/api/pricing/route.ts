import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { listPricingRules } from '@/lib/server/queries';
import type { BillingMode, PricingRule } from '@/lib/types';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  return NextResponse.json({ rules: listPricingRules(db) });
}

export async function POST(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  try {
    const body = (await req.json()) as {
      categoryId?: string;
      stationId?: string | null;
      name?: string;
      rate30Min?: number;
      rate60Min?: number;
      defaultBillingMode?: BillingMode;
      billingIncrementMinutes?: 15 | 30 | 60;
      offerLabel?: string | null;
      offerDiscountPercent?: number;
    };

    const name = (body.name || '').trim();
    if (!name || !body.categoryId) {
      return NextResponse.json({ error: 'Category and rule name are required' }, { status: 400 });
    }

    const result = withTransaction((db) => {
      const nowIso = new Date().toISOString();
      const id = `pr_${crypto.randomUUID().slice(0, 10)}`;
      const r30 = Math.max(0, Number(body.rate30Min ?? 100));
      const r60 = Math.max(0, Number(body.rate60Min ?? r30 * 2));

      db.prepare(
        `INSERT INTO pricing_rules
         (id, category_id, station_id, name, rate_30min, rate_60min, custom_hourly_rate, default_billing_mode, billing_increment_minutes, offer_label, offer_discount_percent, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(
        id,
        body.categoryId,
        body.stationId || null,
        name,
        r30,
        r60,
        r60,
        body.defaultBillingMode || 'fixed',
        body.billingIncrementMinutes || 30,
        body.offerLabel?.trim() || null,
        Math.min(100, Math.max(0, Number(body.offerDiscountPercent ?? 0))),
        nowIso,
        nowIso
      );

      logActivity({
        staff: auth.staff,
        action: 'pricing_created',
        entityType: 'pricing',
        entityId: id,
        summary: `Created pricing rule "${name}" (₹${r30}/30m)`,
        createdAt: nowIso,
      });

      return toPlain<PricingRule>(
        db.prepare('SELECT * FROM pricing_rules WHERE id = ?').get(id)
      );
    });

    return NextResponse.json({ rule: result }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create pricing rule' },
      { status: 500 }
    );
  }
}
