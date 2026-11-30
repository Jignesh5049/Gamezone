import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { toPlain, toPlainAll, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { creditLoyaltyForPaidSession } from '@/lib/server/loyalty';
import { createSessionEvent, generateCode, getAllSettings } from '@/lib/server/queries';
import type { PaymentMethod, PaymentRecord, PaymentStatus, ReceiptData, SessionRecord } from '@/lib/types';

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json()) as {
      amount?: number;
      method?: PaymentMethod;
      referenceNote?: string | null;
    };

    const method = body.method ?? 'cash';
    if (method !== 'cash' && method !== 'upi') {
      return NextResponse.json(
        { error: 'Payment method must be Cash or UPI' },
        { status: 400 }
      );
    }

    const result = withTransaction((db) => {
      const ses = toPlain<SessionRecord>(
        db
          .prepare(
            `SELECT s.*, st.name AS station_name, gc.name AS category_name
             FROM sessions s
             JOIN gaming_stations st ON st.id = s.station_id
             JOIN game_categories gc ON gc.id = st.category_id
             WHERE s.id = ?`
          )
          .get(id)
      );
      if (!ses) return { error: 'Session not found', status: 404 as const };

      const balance = Math.max(0, ses.final_amount - ses.paid_amount);
      if (balance <= 0) {
        return { error: 'Session is already fully paid', status: 400 as const };
      }

      const payNow = Math.min(balance, Math.max(0, Math.round(Number(body.amount ?? 0))));
      if (payNow <= 0) {
        return { error: 'Payment amount must be greater than 0', status: 400 as const };
      }

      const nowIso = new Date().toISOString();
      const newPaid = ses.paid_amount + payNow;
      const newStatus: PaymentStatus = newPaid >= ses.final_amount ? 'paid' : 'partial';
      const receiptNumber = generateCode(db, 'RCP', 'payments', 'receipt_number');

      db.prepare(
        `INSERT INTO payments
         (id, receipt_number, session_id, customer_id, amount, method, status, reference_note, received_by, paid_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?)`
      ).run(
        `pay_${crypto.randomUUID().slice(0, 12)}`,
        receiptNumber,
        id,
        ses.customer_id,
        payNow,
        method,
        body.referenceNote?.trim() || null,
        auth.staff.staffId,
        nowIso,
        nowIso
      );

      db.prepare(
        `UPDATE sessions SET paid_amount = ?, payment_status = ?, updated_at = ? WHERE id = ?`
      ).run(newPaid, newStatus, nowIso, id);

      if (ses.booking_id) {
        db.prepare(
          'UPDATE bookings SET payment_status = ?, updated_at = ? WHERE id = ?'
        ).run(newStatus, nowIso, ses.booking_id);
      }

      createSessionEvent(db, {
        sessionId: id,
        eventType: 'payment_recorded',
        payload: { amount: payNow, method, paymentStatus: newStatus },
        actorStaffId: auth.staff.staffId,
        createdAt: nowIso,
      });

      logActivity({
        staff: auth.staff,
        action: 'payment_settled',
        entityType: 'payment',
        entityId: id,
        summary: `Collected ₹${payNow} for ${ses.session_code} (${newStatus})`,
        createdAt: nowIso,
      });

      const unlockedRewards =
        ses.status === 'completed' && ses.session_type === 'paid' && newStatus === 'paid'
          ? creditLoyaltyForPaidSession(db, id, auth.staff)
          : [];

      const updatedSession = toPlain<SessionRecord>(
        db
          .prepare(
            `SELECT s.*, st.name AS station_name, st.code AS station_code, gc.name AS category_name
             FROM sessions s
             JOIN gaming_stations st ON st.id = s.station_id
             JOIN game_categories gc ON gc.id = st.category_id
             WHERE s.id = ?`
          )
          .get(id)
      )!;

      const payments = toPlainAll<PaymentRecord>(
        db.prepare('SELECT * FROM payments WHERE session_id = ? ORDER BY paid_at ASC').all(id)
      );
      const settings = getAllSettings(db);

      const receipt: ReceiptData = {
        zoneName: settings.zone_name || 'BookMyZone',
        zoneAddress: settings.zone_address || '',
        zonePhone: settings.zone_phone || '',
        receiptNumber,
        issuedAt: nowIso,
        session: updatedSession,
        payments,
      };

      return { ok: true as const, receipt, unlockedRewards };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to record payment' },
      { status: 500 }
    );
  }
}
