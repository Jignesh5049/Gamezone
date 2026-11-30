import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { toPlain, toPlainAll } from './db';
import { listCustomerSummaries } from './customers';
import { formatISTMonthLabel, getISTMonthKey } from '@/lib/timezone';
import type {
  LoyaltyDashboardPayload,
  LoyaltyRedemptionRecord,
  LoyaltyRewardRecord,
  SessionRecord,
  StaffProfile,
} from '@/lib/types';

export const LOYALTY_TARGET_MINUTES = 420; // 7 hours paid gameplay per IST calendar month
export const LOYALTY_REWARD_MINUTES = 180; // 3 hours free gameplay per milestone

/**
 * Credits loyalty progress and issues 3-hour free rewards for a completed, paid session.
 * MUST be invoked inside an active `BEGIN IMMEDIATE` transaction.
 * Enforces:
 * - Only completed, paid, non-free sessions count (`status='completed'`, `session_type='paid'`, `payment_status='paid'`)
 * - Idempotent via `sessions.loyalty_credited` and `UNIQUE(milestone_key)`
 * - Calendar month calculated in Asia/Kolkata (`started_at`)
 * - Supports crossing 7h, 14h, 21h, etc. in a single month
 */
export function creditLoyaltyForPaidSession(
  db: DatabaseSync,
  sessionId: string,
  actorStaff?: StaffProfile | null
): LoyaltyRewardRecord[] {
  const session = toPlain<SessionRecord>(
    db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId)
  );

  if (
    !session ||
    session.status !== 'completed' ||
    session.session_type !== 'paid' ||
    session.payment_status !== 'paid' ||
    session.loyalty_credited === 1 ||
    !session.customer_id ||
    session.billable_minutes <= 0
  ) {
    return [];
  }

  const monthKey = getISTMonthKey(session.started_at);
  const nowIso = new Date().toISOString();

  const existingProgress = toPlain<{
    id: string;
    paid_minutes: number;
    milestones_awarded: number;
  }>(
    db
      .prepare(
        `SELECT id, paid_minutes, milestones_awarded
         FROM loyalty_monthly_progress
         WHERE customer_id = ? AND month_key = ?`
      )
      .get(session.customer_id, monthKey)
  );

  const prevPaidMinutes = existingProgress ? Number(existingProgress.paid_minutes) : 0;
  const newPaidMinutes = prevPaidMinutes + Number(session.billable_minutes);
  const targetMilestones = Math.floor(newPaidMinutes / LOYALTY_TARGET_MINUTES);

  if (existingProgress) {
    db.prepare(
      `UPDATE loyalty_monthly_progress
       SET paid_minutes = ?, updated_at = ?
       WHERE id = ?`
    ).run(newPaidMinutes, nowIso, existingProgress.id);
  } else {
    db.prepare(
      `INSERT INTO loyalty_monthly_progress (id, customer_id, month_key, paid_minutes, milestones_awarded, updated_at)
       VALUES (?, ?, ?, ?, 0, ?)`
    ).run(
      `lmp_${crypto.randomUUID().slice(0, 12)}`,
      session.customer_id,
      monthKey,
      newPaidMinutes,
      nowIso
    );
  }

  const customerRow = toPlain<{ full_name: string; mobile_number: string }>(
    db
      .prepare('SELECT full_name, mobile_number FROM customers WHERE id = ?')
      .get(session.customer_id)
  );

  const unlockedRewards: LoyaltyRewardRecord[] = [];

  for (let m = 1; m <= targetMilestones; m++) {
    const milestoneKey = `${session.customer_id}:${monthKey}:m${m}`;
    const rewardId = `rew_${crypto.randomUUID().slice(0, 12)}`;
    const qualifyingMinutes = m * LOYALTY_TARGET_MINUTES;

    const info = db
      .prepare(
        `INSERT OR IGNORE INTO loyalty_rewards
         (id, customer_id, month_key, milestone_index, milestone_key, qualifying_minutes, awarded_minutes, trigger_session_id, earned_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        rewardId,
        session.customer_id,
        monthKey,
        m,
        milestoneKey,
        qualifyingMinutes,
        LOYALTY_REWARD_MINUTES,
        session.id,
        session.ended_at || nowIso,
        nowIso
      );

    if (Number(info.changes) === 1) {
      const inserted = toPlain<LoyaltyRewardRecord>(
        db.prepare('SELECT * FROM loyalty_rewards WHERE id = ?').get(rewardId)
      );
      if (inserted) {
        unlockedRewards.push({
          ...inserted,
          customer_name: customerRow?.full_name,
          customer_mobile: customerRow?.mobile_number,
        });

        db.prepare(
          `INSERT INTO activity_logs
           (id, actor_staff_id, actor_name, actor_role, action, entity_type, entity_id, summary, metadata_json, created_at)
           VALUES (?, ?, ?, ?, 'loyalty_reward_unlocked', 'loyalty_reward', ?, ?, ?, ?)`
        ).run(
          `log_${crypto.randomUUID().slice(0, 12)}`,
          actorStaff?.staffId ?? null,
          actorStaff?.fullName ?? 'Loyalty Engine',
          actorStaff?.role ?? 'system',
          rewardId,
          `${customerRow?.full_name || 'Customer'} unlocked 3h free gameplay (${monthKey} · Milestone #${m})`,
          JSON.stringify({
            customerId: session.customer_id,
            monthKey,
            milestoneIndex: m,
            awardedMinutes: LOYALTY_REWARD_MINUTES,
          }),
          nowIso
        );
      }
    }
  }

  db.prepare(
    `UPDATE loyalty_monthly_progress
     SET milestones_awarded = MAX(milestones_awarded, ?), updated_at = ?
     WHERE customer_id = ? AND month_key = ?`
  ).run(targetMilestones, nowIso, session.customer_id, monthKey);

  db.prepare(
    `UPDATE sessions SET loyalty_credited = 1, updated_at = ? WHERE id = ?`
  ).run(nowIso, session.id);

  return unlockedRewards;
}

export function buildLoyaltyDashboard(
  db: DatabaseSync,
  requestedMonthKey?: string
): LoyaltyDashboardPayload {
  const monthKey = requestedMonthKey || getISTMonthKey();
  const customers = listCustomerSummaries(db, { monthKey });

  const customersEarnedThisMonthRow = toPlain<{ cnt: number }>(
    db
      .prepare(
        `SELECT COUNT(DISTINCT customer_id) AS cnt
         FROM loyalty_rewards
         WHERE month_key = ?`
      )
      .get(monthKey)
  );

  const totalsRow = toPlain<{ issued: number; redeemed: number; reserved: number }>(
    db
      .prepare(
        `SELECT
           COALESCE((SELECT SUM(awarded_minutes) FROM loyalty_rewards), 0) AS issued,
           COALESCE((SELECT SUM(redeemed_minutes) FROM loyalty_redemptions WHERE status = 'completed'), 0) AS redeemed,
           COALESCE((SELECT SUM(reserved_minutes) FROM loyalty_redemptions WHERE status = 'reserved'), 0) AS reserved`
      )
      .get()
  );

  const totalIssued = Number(totalsRow?.issued ?? 0);
  const totalRedeemed = Number(totalsRow?.redeemed ?? 0);
  const totalReserved = Number(totalsRow?.reserved ?? 0);
  const totalRemaining = Math.max(0, totalIssued - totalRedeemed - totalReserved);

  const customerMap = new Map(customers.map((c) => [c.id, c]));

  const customerProgress = customers
    .map((c) => {
      const paidMins = c.current_month_paid_minutes;
      const milestones = c.current_month_milestones;
      const nextMilestone = (milestones + 1) * LOYALTY_TARGET_MINUTES;
      const currentBandMinutes = paidMins % LOYALTY_TARGET_MINUTES;
      const progressPercent =
        milestones > 0 && currentBandMinutes === 0
          ? 100
          : Math.min(100, Math.floor((paidMins / LOYALTY_TARGET_MINUTES) * 100));
      const completedThisMonth = paidMins >= LOYALTY_TARGET_MINUTES;

      return {
        customer_id: c.id,
        customer_code: c.customer_code,
        full_name: c.full_name,
        mobile_number: c.mobile_number,
        monthly_paid_minutes: paidMins,
        milestones_awarded: milestones,
        progress_percent: completedThisMonth ? 100 : progressPercent,
        next_milestone_minutes: nextMilestone,
        minutes_to_next: Math.max(0, nextMilestone - paidMins),
        completed_this_month: completedThisMonth,
        free_minutes_earned_total: c.free_minutes_earned,
        free_minutes_used_total: c.free_minutes_used,
        remaining_free_minutes: c.remaining_free_minutes,
        loyalty_status: c.loyalty_status,
      };
    })
    .sort(
      (a, b) =>
        b.monthly_paid_minutes - a.monthly_paid_minutes ||
        b.remaining_free_minutes - a.remaining_free_minutes
    );

  const rawRewards = toPlainAll<LoyaltyRewardRecord>(
    db
      .prepare(
        `SELECT lr.*, c.full_name AS customer_name, c.mobile_number AS customer_mobile,
                c.customer_code, s.session_code AS trigger_session_code
         FROM loyalty_rewards lr
         JOIN customers c ON c.id = lr.customer_id
         LEFT JOIN sessions s ON s.id = lr.trigger_session_id
         ORDER BY lr.earned_at DESC`
      )
      .all()
  );

  const rewardHistory = rawRewards.map((r) => {
    const cust = customerMap.get(r.customer_id);
    return {
      ...r,
      customer_free_earned: cust?.free_minutes_earned ?? r.awarded_minutes,
      customer_free_redeemed: cust?.free_minutes_used ?? 0,
      customer_free_remaining: cust?.remaining_free_minutes ?? 0,
    };
  });

  const redemptionHistory = toPlainAll<LoyaltyRedemptionRecord>(
    db
      .prepare(
        `SELECT lred.*, c.full_name AS customer_name, c.mobile_number AS customer_mobile,
                s.session_code, st.name AS station_name
         FROM loyalty_redemptions lred
         JOIN customers c ON c.id = lred.customer_id
         JOIN sessions s ON s.id = lred.session_id
         JOIN gaming_stations st ON st.id = s.station_id
         ORDER BY lred.redeemed_at DESC`
      )
      .all()
  );

  return {
    monthKey,
    monthLabel: formatISTMonthLabel(monthKey),
    targetMinutes: LOYALTY_TARGET_MINUTES,
    rewardMinutes: LOYALTY_REWARD_MINUTES,
    summary: {
      totalMembers: customers.length,
      customersEarnedThisMonth: Number(customersEarnedThisMonthRow?.cnt ?? 0),
      totalFreeMinutesIssued: totalIssued,
      totalFreeMinutesRedeemed: totalRedeemed,
      totalFreeMinutesRemaining: totalRemaining,
    },
    customerProgress,
    rewardHistory,
    redemptionHistory,
  };
}
