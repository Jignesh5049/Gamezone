import { readLoyaltyMonthPolicy, readPolicies, type Policies } from './policies';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { toPlain, toPlainAll } from './db';
import { isValidMobileNumber, normalizeMobileNumber } from '@/lib/phone';
import { getISTMonthKey } from '@/lib/timezone';
import type {
  BookingRecord,
  CustomerDetailPayload,
  CustomerLoyaltyStatus,
  CustomerProfileSummary,
  CustomerRecord,
  LoyaltyMonthlyProgressRecord,
  LoyaltyRedemptionRecord,
  LoyaltyRewardRecord,
  PaymentRecord,
  SessionRecord,
} from '@/lib/types';

export function nextCustomerCode(db: DatabaseSync): string {
  const row = toPlain<{ cnt: number }>(
    db.prepare('SELECT COUNT(*) AS cnt FROM customers').get()
  );
  let num = (row?.cnt ?? 0) + 1;
  while (true) {
    const candidate = `CUST-${String(num).padStart(4, '0')}`;
    const exists = db
      .prepare('SELECT 1 FROM customers WHERE customer_code = ?')
      .get(candidate);
    if (!exists) return candidate;
    num += 1;
  }
}

export function findOrCreateCustomer(
  db: DatabaseSync,
  params: {
    fullName: string;
    mobileNumber: string;
    visitAtIso?: string;
    updateNameIfProvided?: boolean;
  }
): CustomerRecord {
  const normalized = normalizeMobileNumber(params.mobileNumber);
  if (!isValidMobileNumber(normalized)) {
    throw new Error('Enter a valid 10-digit mobile number');
  }
  const cleanName = params.fullName.trim();
  const nowIso = new Date().toISOString();
  const visitIso = params.visitAtIso ?? nowIso;

  const existing = toPlain<CustomerRecord>(
    db.prepare('SELECT * FROM customers WHERE mobile_number = ? LIMIT 1').get(normalized)
  );

  if (existing) {
    const nextName =
      cleanName && (!existing.full_name || params.updateNameIfProvided)
        ? cleanName
        : existing.full_name;
    const firstVisit = existing.first_visit_at || visitIso;
    const lastVisit =
      !existing.last_visit_at || visitIso > existing.last_visit_at
        ? visitIso
        : existing.last_visit_at;

    db.prepare(
      `UPDATE customers
       SET full_name = ?, first_visit_at = COALESCE(first_visit_at, ?), last_visit_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextName, firstVisit, lastVisit, nowIso, existing.id);

    return toPlain<CustomerRecord>(
      db.prepare('SELECT * FROM customers WHERE id = ?').get(existing.id)
    )!;
  }

  if (!cleanName) {
    throw new Error('Customer full name is required for a new profile');
  }

  const id = `cust_${crypto.randomUUID().slice(0, 12)}`;
  const code = nextCustomerCode(db);

  db.prepare(
    `INSERT INTO customers
     (id, customer_code, full_name, mobile_number, notes, first_visit_at, last_visit_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`
  ).run(id, code, cleanName, normalized, params.visitAtIso ?? null, params.visitAtIso ?? null, nowIso, nowIso);

  return toPlain<CustomerRecord>(
    db.prepare('SELECT * FROM customers WHERE id = ?').get(id)
  )!;
}

export interface CustomerFreeBalance {
  earnedMinutes: number;
  redeemedMinutes: number;
  reservedMinutes: number;
  availableMinutes: number;
}

export function getCustomerFreeBalance(db: DatabaseSync, customerId: string): CustomerFreeBalance {
  const earnedRow = toPlain<{ total: number }>(
    db
      .prepare('SELECT COALESCE(SUM(awarded_minutes), 0) AS total FROM loyalty_rewards WHERE customer_id = ?')
      .get(customerId)
  );
  const redeemedRow = toPlain<{ redeemed: number; reserved: number }>(
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'completed' THEN redeemed_minutes ELSE 0 END), 0) AS redeemed,
           COALESCE(SUM(CASE WHEN status = 'reserved' THEN reserved_minutes ELSE 0 END), 0) AS reserved
         FROM loyalty_redemptions
         WHERE customer_id = ?`
      )
      .get(customerId)
  );

  const earnedMinutes = Number(earnedRow?.total ?? 0);
  const redeemedMinutes = Number(redeemedRow?.redeemed ?? 0);
  const reservedMinutes = Number(redeemedRow?.reserved ?? 0);
  const availableMinutes = Math.max(0, earnedMinutes - redeemedMinutes - reservedMinutes);

  return {
    earnedMinutes,
    redeemedMinutes,
    reservedMinutes,
    availableMinutes,
  };
}

function deriveLoyaltyStatus(policy: Policies, params: {
  totalVisits: number;
  remainingFreeMinutes: number;
  freeMinutesEarned: number;
  currentMonthPaidMinutes: number;
}): CustomerLoyaltyStatus {
  if (params.freeMinutesEarned >= policy.loyalty_vip_earned_minutes || params.totalVisits >= policy.loyalty_vip_visits) return 'VIP';
  if (params.remainingFreeMinutes > 0) return 'Reward Unlocked';
  if (params.totalVisits >= policy.loyalty_regular_visits || params.currentMonthPaidMinutes >= policy.loyalty_regular_paid_minutes) return 'Regular';
  if (params.totalVisits >= 1) return 'Active';
  return 'New';
}

export function listCustomerSummaries(
  db: DatabaseSync,
  options?: {
    search?: string;
    filter?: 'all' | 'regular' | 'new' | 'eligible' | 'free_hours';
    monthKey?: string;
  }
): CustomerProfileSummary[] {
  const monthKey = options?.monthKey || getISTMonthKey();
  const search = (options?.search || '').trim().toLowerCase();
  const filter = options?.filter || 'all';

  const rows = toPlainAll<{
    id: string;
    customer_code: string;
    full_name: string;
    mobile_number: string;
    notes: string | null;
    first_visit_at: string | null;
    last_visit_at: string | null;
    created_at: string;
    has_online_account: number;
    total_visits: number;
    total_gameplay_minutes: number;
    total_paid_minutes: number;
    total_free_minutes: number;
    total_amount_spent: number;
    free_minutes_earned: number;
    free_minutes_used: number;
    free_minutes_reserved: number;
    current_month_paid_minutes: number;
    current_month_milestones: number;
  }>(
    db
      .prepare(
        `SELECT
           c.id,
           c.customer_code,
           c.full_name,
           c.mobile_number,
           c.notes,
           c.first_visit_at,
           c.last_visit_at,
           c.created_at,
           CASE WHEN EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.customer_id = c.id) THEN 1 ELSE 0 END AS has_online_account,
           COALESCE((
             SELECT COUNT(*) FROM sessions s
             WHERE s.customer_id = c.id AND s.status IN ('active', 'paused', 'completed')
           ), 0) AS total_visits,
           COALESCE((
             SELECT SUM(s.billable_minutes) FROM sessions s
             WHERE s.customer_id = c.id AND s.status = 'completed'
           ), 0) AS total_gameplay_minutes,
           COALESCE((
             SELECT SUM(s.billable_minutes) FROM sessions s
             WHERE s.customer_id = c.id AND s.status = 'completed' AND s.session_type = 'paid'
           ), 0) AS total_paid_minutes,
           COALESCE((
             SELECT SUM(s.free_minutes_redeemed) FROM sessions s
             WHERE s.customer_id = c.id AND s.status = 'completed' AND s.session_type = 'free_reward'
           ), 0) AS total_free_minutes,
           COALESCE((
             SELECT SUM(p.amount) FROM payments p
             WHERE p.customer_id = c.id AND p.status = 'completed'
           ), 0) AS total_amount_spent,
           COALESCE((
             SELECT SUM(lr.awarded_minutes) FROM loyalty_rewards lr
             WHERE lr.customer_id = c.id
           ), 0) AS free_minutes_earned,
           COALESCE((
             SELECT SUM(lred.redeemed_minutes) FROM loyalty_redemptions lred
             WHERE lred.customer_id = c.id AND lred.status = 'completed'
           ), 0) AS free_minutes_used,
           COALESCE((
             SELECT SUM(lred.reserved_minutes) FROM loyalty_redemptions lred
             WHERE lred.customer_id = c.id AND lred.status = 'reserved'
           ), 0) AS free_minutes_reserved,
           COALESCE((
             SELECT lmp.paid_minutes FROM loyalty_monthly_progress lmp
             WHERE lmp.customer_id = c.id AND lmp.month_key = ?
           ), 0) AS current_month_paid_minutes,
           COALESCE((
             SELECT lmp.milestones_awarded FROM loyalty_monthly_progress lmp
             WHERE lmp.customer_id = c.id AND lmp.month_key = ?
           ), 0) AS current_month_milestones
         FROM customers c
         ORDER BY COALESCE(c.last_visit_at, c.created_at) DESC, c.created_at DESC`
      )
      .all(monthKey, monthKey)
  );

  const policies = readPolicies(db);
  const { targetMinutes, rewardMinutes } = readLoyaltyMonthPolicy(db, monthKey);
  const mapped: CustomerProfileSummary[] = rows.map((r) => {
    const remainingFree = Math.max(
      0,
      Number(r.free_minutes_earned) - Number(r.free_minutes_used) - Number(r.free_minutes_reserved)
    );
    const loyalty_status = deriveLoyaltyStatus(policies, {
      totalVisits: Number(r.total_visits),
      remainingFreeMinutes: remainingFree,
      freeMinutesEarned: Number(r.free_minutes_earned),
      currentMonthPaidMinutes: Number(r.current_month_paid_minutes),
    });

    return {
      id: r.id,
      customer_code: r.customer_code,
      full_name: r.full_name,
      mobile_number: r.mobile_number,
      notes: r.notes,
      has_online_account: Boolean(r.has_online_account),
      total_gameplay_minutes: Number(r.total_gameplay_minutes),
      total_paid_minutes: Number(r.total_paid_minutes),
      total_free_minutes: Number(r.total_free_minutes),
      total_visits: Number(r.total_visits),
      total_amount_spent: Number(r.total_amount_spent),
      free_minutes_earned: Number(r.free_minutes_earned),
      free_minutes_used: Number(r.free_minutes_used),
      free_minutes_reserved: Number(r.free_minutes_reserved),
      remaining_free_minutes: remainingFree,
      current_month_key: monthKey,
      loyalty_target_minutes: targetMinutes,
      loyalty_reward_minutes: rewardMinutes,
      current_month_paid_minutes: Number(r.current_month_paid_minutes),
      current_month_milestones: Number(r.current_month_milestones),
      loyalty_status,
      first_visit_at: r.first_visit_at,
      last_visit_at: r.last_visit_at,
      created_at: r.created_at,
    };
  });

  return mapped.filter((c) => {
    if (search) {
      const normalizedSearch = search.replace(/[^\d]/g, '');
      const matchName = c.full_name.toLowerCase().includes(search);
      const matchCode = c.customer_code.toLowerCase().includes(search);
      const matchMobile =
        c.mobile_number.includes(search) ||
        (normalizedSearch.length > 0 && c.mobile_number.includes(normalizedSearch));
      if (!matchName && !matchCode && !matchMobile) return false;
    }

    if (filter === 'regular') {
      return c.total_visits >= 3 || c.loyalty_status === 'Regular' || c.loyalty_status === 'VIP';
    }
    if (filter === 'new') {
      return c.total_visits <= 1;
    }
    if (filter === 'eligible') {
      return c.current_month_paid_minutes > 0 || c.remaining_free_minutes > 0;
    }
    if (filter === 'free_hours') {
      return c.remaining_free_minutes > 0;
    }
    return true;
  });
}

export function getCustomerSummaryById(
  db: DatabaseSync,
  customerId: string,
  monthKey?: string
): CustomerProfileSummary | null {
  const all = listCustomerSummaries(db, { monthKey });
  return all.find((c) => c.id === customerId) ?? null;
}

export function getCustomerSummaryByMobile(
  db: DatabaseSync,
  rawMobile: string,
  monthKey?: string
): CustomerProfileSummary | null {
  const normalized = normalizeMobileNumber(rawMobile);
  if (!normalized) return null;
  const row = toPlain<{ id: string }>(
    db.prepare('SELECT id FROM customers WHERE mobile_number = ? LIMIT 1').get(normalized)
  );
  if (!row) return null;
  return getCustomerSummaryById(db, row.id, monthKey);
}

export function getCustomerDetail(
  db: DatabaseSync,
  customerId: string
): CustomerDetailPayload | null {
  const customer = getCustomerSummaryById(db, customerId);
  if (!customer) return null;

  const sessions = toPlainAll<SessionRecord>(
    db
      .prepare(
        `SELECT s.*,
                st.name AS station_name,
                st.code AS station_code,
                st.category_id,
                gc.name AS category_name,
                u1.full_name AS started_by_name,
                u2.full_name AS ended_by_name
         FROM sessions s
         JOIN gaming_stations st ON st.id = s.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         LEFT JOIN staff sf1 ON sf1.id = s.started_by
         LEFT JOIN users u1 ON u1.id = sf1.user_id
         LEFT JOIN staff sf2 ON sf2.id = s.ended_by
         LEFT JOIN users u2 ON u2.id = sf2.user_id
         WHERE s.customer_id = ?
         ORDER BY s.started_at DESC`
      )
      .all(customerId)
  );

  const payments = toPlainAll<PaymentRecord>(
    db
      .prepare(
        `SELECT p.*,
                s.session_code,
                st.name AS station_name,
                u.full_name AS received_by_name
         FROM payments p
         JOIN sessions s ON s.id = p.session_id
         JOIN gaming_stations st ON st.id = s.station_id
         LEFT JOIN staff sf ON sf.id = p.received_by
         LEFT JOIN users u ON u.id = sf.user_id
         WHERE p.customer_id = ?
         ORDER BY p.paid_at DESC`
      )
      .all(customerId)
  );

  const rewards = toPlainAll<LoyaltyRewardRecord>(
    db
      .prepare(
        `SELECT lr.*, s.session_code AS trigger_session_code
         FROM loyalty_rewards lr
         LEFT JOIN sessions s ON s.id = lr.trigger_session_id
         WHERE lr.customer_id = ?
         ORDER BY lr.earned_at DESC`
      )
      .all(customerId)
  );

  const redemptions = toPlainAll<LoyaltyRedemptionRecord>(
    db
      .prepare(
        `SELECT lred.*, s.session_code, st.name AS station_name
         FROM loyalty_redemptions lred
         JOIN sessions s ON s.id = lred.session_id
         JOIN gaming_stations st ON st.id = s.station_id
         WHERE lred.customer_id = ?
         ORDER BY lred.redeemed_at DESC`
      )
      .all(customerId)
  );

  const monthlyProgress = toPlainAll<LoyaltyMonthlyProgressRecord>(
    db
      .prepare(
        `SELECT * FROM loyalty_monthly_progress
         WHERE customer_id = ?
         ORDER BY month_key DESC`
      )
      .all(customerId)
  );

  const bookings = toPlainAll<BookingRecord>(
    db
      .prepare(
        `SELECT b.*, st.name AS station_name, st.code AS station_code, gc.name AS category_name
         FROM bookings b
         JOIN gaming_stations st ON st.id = b.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         WHERE b.customer_id = ?
         ORDER BY b.scheduled_start_at DESC`
      )
      .all(customerId)
  );

  return {
    customer,
    sessions,
    payments,
    rewards,
    redemptions,
    monthlyProgress,
    bookings,
  };
}
