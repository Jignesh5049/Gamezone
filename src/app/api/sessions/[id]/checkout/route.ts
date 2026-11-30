import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, toPlainAll, withTransaction } from '@/lib/server/db';
import { logActivity, requireStaffAuth } from '@/lib/server/auth';
import { creditLoyaltyForPaidSession } from '@/lib/server/loyalty';
import {
  createSessionEvent,
  generateCode,
  getAllSettings,
  getSessionDetailById,
} from '@/lib/server/queries';
import { calculateRentalAmount, computeSessionMetrics } from '@/lib/timer';
import type {
  CheckoutPreview,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  ReceiptData,
  SessionRecord,
} from '@/lib/types';

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;
  const db = getDb();
  const detail = getSessionDetailById(db, id);
  if (!detail) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const preview: CheckoutPreview = {
    serverNow: new Date().toISOString(),
    session: detail.session,
    metrics: detail.metrics,
    calculation: detail.calculation,
  };
  return NextResponse.json({ preview });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const { id } = await ctx.params;

  try {
    const body = (await req.json()) as {
      additionalCharges?: number;
      discountAmount?: number;
      discountReason?: string | null;
      paymentMethod?: PaymentMethod;
      paidAmount?: number;
      referenceNote?: string | null;
      redeemedFreeMinutes?: number;
      payments?: Array<{
        method: PaymentMethod;
        amount: number;
        referenceNote?: string | null;
      }>;
    };

    const hasSplitPayments = Array.isArray(body.payments);
    const normalizedSplitPayments: Array<{
      method: 'cash' | 'upi';
      amount: number;
      referenceNote: string | null;
    }> = [];

    if (hasSplitPayments) {
      for (const item of body.payments!) {
        if (item.method !== 'cash' && item.method !== 'upi') {
          return NextResponse.json(
            { error: 'Payment method must be Cash or UPI' },
            { status: 400 }
          );
        }
        const rawAmt = Number(item.amount ?? 0);
        if (!Number.isFinite(rawAmt) || rawAmt < 0) {
          return NextResponse.json(
            { error: 'Payment amount must be a valid non-negative number' },
            { status: 400 }
          );
        }
        const rounded = Math.round(rawAmt);
        if (rounded > 0) {
          normalizedSplitPayments.push({
            method: item.method,
            amount: rounded,
            referenceNote: item.referenceNote?.trim() || null,
          });
        }
      }
    }

    const paymentMethod = body.paymentMethod ?? 'cash';
    if (!hasSplitPayments && paymentMethod !== 'cash' && paymentMethod !== 'upi') {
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
      if (ses.status === 'completed' || ses.status === 'cancelled') {
        return { error: 'Session has already ended', status: 400 as const };
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const settings = getAllSettings(db);
      const metrics = computeSessionMetrics(
        ses,
        nowMs,
        Number(settings.warning_minutes ?? 10),
        Number(settings.critical_minutes ?? 5)
      );

      let billableMinutes = 0;
      let baseAmount = 0;
      let freeRedeemed = 0;

      if (ses.session_type === 'free_reward') {
        const maxAlloc = ses.free_minutes_allocated || ses.planned_duration_minutes || 60;
        if (
          typeof body.redeemedFreeMinutes === 'number' &&
          Number.isFinite(body.redeemedFreeMinutes) &&
          body.redeemedFreeMinutes >= 1
        ) {
          freeRedeemed = Math.min(maxAlloc, Math.round(body.redeemedFreeMinutes));
        } else if (metrics.billableElapsedSeconds >= 60) {
          freeRedeemed = Math.min(
            maxAlloc,
            Math.max(1, Math.ceil(metrics.billableElapsedSeconds / 60))
          );
        } else {
          freeRedeemed = maxAlloc;
        }
        billableMinutes = freeRedeemed;
        baseAmount = 0;

        db.prepare(
          `UPDATE loyalty_redemptions
           SET redeemed_minutes = ?, status = 'completed', redeemed_at = ?
           WHERE session_id = ?`
        ).run(freeRedeemed, nowIso, id);
      } else {
        const calc = calculateRentalAmount({
          billableElapsedSeconds: metrics.billableElapsedSeconds,
          plannedDurationMinutes: ses.planned_duration_minutes,
          billingMode: ses.billing_mode,
          billingIncrementMinutes: ses.billing_increment_minutes,
          ratePer30Min: ses.rate_30min,
          ratePer60Min: ses.rate_60min,
          offerDiscountPercent: ses.offer_discount_percent,
        });
        billableMinutes = calc.billableMinutes;
        baseAmount = calc.baseAmount;
      }

      const extra = Math.max(0, Number(body.additionalCharges ?? 0));
      const disc = Math.min(baseAmount + extra, Math.max(0, Number(body.discountAmount ?? 0)));
      const finalAmount = Math.max(0, Math.round(baseAmount + extra - disc));

      let paidNow = 0;
      let paymentEntries: Array<{
        method: 'cash' | 'upi';
        amount: number;
        referenceNote: string | null;
      }> = [];

      if (hasSplitPayments) {
        const splitTotal = normalizedSplitPayments.reduce((sum, p) => sum + p.amount, 0);
        if (splitTotal > finalAmount) {
          return {
            error: 'Total payment amount cannot exceed final payable amount',
            status: 400 as const,
          };
        }
        paidNow = splitTotal;
        paymentEntries = normalizedSplitPayments;
      } else {
        paidNow = Math.min(finalAmount, Math.max(0, Math.round(Number(body.paidAmount ?? 0))));
        if (paidNow > 0) {
          paymentEntries = [
            {
              method: paymentMethod === 'upi' ? 'upi' : 'cash',
              amount: paidNow,
              referenceNote: body.referenceNote?.trim() || null,
            },
          ];
        }
      }

      const paymentStatus: PaymentStatus =
        finalAmount === 0 || paidNow >= finalAmount
          ? 'paid'
          : paidNow > 0
            ? 'partial'
            : 'unpaid';

      db.prepare(
        `UPDATE sessions
         SET status = 'completed',
             ended_at = ?,
             paused_at = NULL,
             accumulated_paused_seconds = ?,
             billable_minutes = ?,
             free_minutes_redeemed = ?,
             base_amount = ?,
             additional_charges = ?,
             discount_amount = ?,
             discount_reason = ?,
             discount_authorized_by = ?,
             final_amount = ?,
             paid_amount = ?,
             payment_status = ?,
             ended_by = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        nowIso,
        metrics.totalPausedSeconds,
        billableMinutes,
        freeRedeemed,
        baseAmount,
        extra,
        disc,
        body.discountReason?.trim() || null,
        disc > 0 ? auth.staff.staffId : null,
        finalAmount,
        paidNow,
        paymentStatus,
        auth.staff.staffId,
        nowIso,
        id
      );

      db.prepare(
        "UPDATE gaming_stations SET status = 'available', updated_at = ? WHERE id = ?"
      ).run(nowIso, ses.station_id);

      if (ses.customer_id) {
        db.prepare(
          'UPDATE customers SET last_visit_at = ?, updated_at = ? WHERE id = ?'
        ).run(nowIso, nowIso, ses.customer_id);
      }

      if (ses.booking_id) {
        db.prepare(
          `UPDATE bookings
           SET status = 'completed',
               payment_status = ?,
               updated_at = ?
           WHERE id = ?`
        ).run(
          ses.session_type === 'free_reward' ? 'free_reward' : paymentStatus,
          nowIso,
          ses.booking_id
        );
      }

      let receiptNumber = ses.session_code;
      for (const entry of paymentEntries) {
        receiptNumber = generateCode(db, 'RCP', 'payments', 'receipt_number');
        db.prepare(
          `INSERT INTO payments
           (id, receipt_number, session_id, customer_id, amount, method, status, reference_note, received_by, paid_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?)`
        ).run(
          `pay_${crypto.randomUUID().slice(0, 12)}`,
          receiptNumber,
          id,
          ses.customer_id,
          entry.amount,
          entry.method,
          entry.referenceNote,
          auth.staff.staffId,
          nowIso,
          nowIso
        );
      }

      createSessionEvent(db, {
        sessionId: id,
        eventType: 'completed',
        payload: {
          sessionType: ses.session_type,
          billableMinutes,
          freeRedeemed,
          finalAmount,
          paidNow,
          paymentStatus,
          payments: paymentEntries.map((p) => ({ method: p.method, amount: p.amount })),
        },
        actorStaffId: auth.staff.staffId,
        createdAt: nowIso,
      });

      logActivity({
        staff: auth.staff,
        action: 'session_completed',
        entityType: 'session',
        entityId: id,
        summary:
          ses.session_type === 'free_reward'
            ? `Ended FREE reward session ${ses.session_code} (${freeRedeemed}m redeemed)`
            : `Ended ${ses.session_code} on ${ses.station_name} · ₹${finalAmount} (${paymentStatus})`,
        createdAt: nowIso,
      });

      // Credit loyalty ONLY for completed, fully paid, non-free sessions
      const unlockedRewards =
        ses.session_type === 'paid' && paymentStatus === 'paid'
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

      const receipt: ReceiptData | null =
        paidNow > 0 || ses.session_type === 'free_reward'
          ? {
              zoneName: settings.zone_name || 'BookMyZone',
              zoneAddress: settings.zone_address || '',
              zonePhone: settings.zone_phone || '',
              receiptNumber,
              issuedAt: nowIso,
              session: updatedSession,
              payments,
            }
          : null;

      return {
        ok: true as const,
        session: updatedSession,
        receipt,
        unlockedRewards,
      };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Checkout failed' },
      { status: 500 }
    );
  }
}
