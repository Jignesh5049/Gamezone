import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { toPlain, toPlainAll } from './db';
import { calculateRentalAmount, computeSessionMetrics } from '@/lib/timer';
import {
  addDaysToISTDateKey,
  getDateRangeBoundsUTC,
  getISTDateKey,
  getISTDayBoundsUTC,
  getISTHour,
} from '@/lib/timezone';
import type {
  ActivityLogRecord,
  BookingRecord,
  BootstrapPayload,
  DashboardNotification,
  GameCategory,
  GamingStation,
  MaintenanceRecord,
  PaymentRecord,
  PricingRule,
  SessionEventRecord,
  SessionRecord,
  StaffProfile,
  TodaySummary,
} from '@/lib/types';

export function getAllSettings(db: DatabaseSync): Record<string, string> {
  const rows = toPlainAll<{ key: string; value: string }>(
    db.prepare('SELECT key, value FROM settings').all()
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function generateCode(
  db: DatabaseSync,
  prefix: 'SES' | 'RCP' | 'BK',
  table: 'sessions' | 'payments' | 'bookings',
  col: 'session_code' | 'receipt_number' | 'booking_code'
): string {
  const dateCompact = getISTDateKey().replace(/-/g, '').slice(2);
  const row = toPlain<{ cnt: number }>(
    db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get()
  );
  let seq = (row?.cnt ?? 0) + 1;
  while (true) {
    const candidate = `${prefix}-${dateCompact}-${String(seq).padStart(4, '0')}`;
    const exists = db.prepare(`SELECT 1 FROM ${table} WHERE ${col} = ?`).get(candidate);
    if (!exists) return candidate;
    seq += 1;
  }
}

export function getEffectivePricingForStation(
  db: DatabaseSync,
  stationId: string,
  categoryId: string
): PricingRule | null {
  const override = toPlain<PricingRule>(
    db
      .prepare(
        `SELECT pr.*, gc.name AS category_name, gs.name AS station_name
         FROM pricing_rules pr
         JOIN game_categories gc ON gc.id = pr.category_id
         LEFT JOIN gaming_stations gs ON gs.id = pr.station_id
         WHERE pr.station_id = ? AND pr.is_active = 1
         ORDER BY pr.updated_at DESC
         LIMIT 1`
      )
      .get(stationId)
  );
  if (override) return override;

  return toPlain<PricingRule>(
    db
      .prepare(
        `SELECT pr.*, gc.name AS category_name, NULL AS station_name
         FROM pricing_rules pr
         JOIN game_categories gc ON gc.id = pr.category_id
         WHERE pr.category_id = ? AND pr.station_id IS NULL AND pr.is_active = 1
         ORDER BY pr.updated_at DESC
         LIMIT 1`
      )
      .get(categoryId)
  );
}

export function listCategories(db: DatabaseSync): GameCategory[] {
  return toPlainAll<GameCategory>(
    db.prepare('SELECT * FROM game_categories ORDER BY sort_order ASC, name ASC').all()
  );
}

export function listActiveSessions(db: DatabaseSync): SessionRecord[] {
  return toPlainAll<SessionRecord>(
    db
      .prepare(
        `SELECT s.*,
                st.name AS station_name,
                st.code AS station_code,
                st.category_id,
                gc.name AS category_name,
                u1.full_name AS started_by_name,
                c.mobile_number AS customer_phone
         FROM sessions s
         JOIN gaming_stations st ON st.id = s.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         LEFT JOIN customers c ON c.id = s.customer_id
         LEFT JOIN staff sf1 ON sf1.id = s.started_by
         LEFT JOIN users u1 ON u1.id = sf1.user_id
         WHERE s.status IN ('active', 'paused')
         ORDER BY s.started_at ASC`
      )
      .all()
  );
}

export function listStationsWithDetails(db: DatabaseSync): GamingStation[] {
  const rawStations = toPlainAll<{
    id: string;
    category_id: string;
    name: string;
    code: string;
    status: GamingStation['status'];
    equipment_model: string | null;
    purchase_date: string | null;
    purchase_cost: number | null;
    notes: string | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
    category_name: string;
    category_slug: string;
    category_icon: string;
  }>(
    db
      .prepare(
        `SELECT st.*, gc.name AS category_name, gc.slug AS category_slug, gc.icon AS category_icon
         FROM gaming_stations st
         JOIN game_categories gc ON gc.id = st.category_id
         ORDER BY st.sort_order ASC, st.name ASC`
      )
      .all()
  );

  const activeSessions = listActiveSessions(db);
  const activeByStation = new Map(activeSessions.map((s) => [s.station_id, s]));

  return rawStations.map((st) => ({
    ...st,
    effective_pricing: getEffectivePricingForStation(db, st.id, st.category_id),
    active_session: activeByStation.get(st.id) ?? null,
  }));
}

export function listFilteredSessions(
  db: DatabaseSync,
  filters?: {
    preset?: string;
    from?: string;
    to?: string;
    categoryId?: string;
    stationId?: string;
    paymentStatus?: string;
    sessionType?: string;
    status?: string;
    search?: string;
    limit?: number;
  }
): SessionRecord[] {
  const preset = (filters?.preset || '30d') as
    | 'today'
    | 'yesterday'
    | '7d'
    | '30d'
    | 'all'
    | 'custom';
  const bounds = getDateRangeBoundsUTC(preset, filters?.from, filters?.to);

  const clauses: string[] = ['s.started_at >= ? AND s.started_at <= ?'];
  const params: Array<string | number> = [bounds.startIso, bounds.endIso];

  if (filters?.categoryId && filters.categoryId !== 'all') {
    clauses.push('st.category_id = ?');
    params.push(filters.categoryId);
  }
  if (filters?.stationId && filters.stationId !== 'all') {
    clauses.push('s.station_id = ?');
    params.push(filters.stationId);
  }
  if (filters?.paymentStatus && filters.paymentStatus !== 'all') {
    clauses.push('s.payment_status = ?');
    params.push(filters.paymentStatus);
  }
  if (filters?.sessionType && filters.sessionType !== 'all') {
    clauses.push('s.session_type = ?');
    params.push(filters.sessionType);
  }
  if (filters?.status && filters.status !== 'all') {
    clauses.push('s.status = ?');
    params.push(filters.status);
  }

  const limitSql = filters?.limit ? `LIMIT ${Math.max(1, Math.min(500, filters.limit))}` : '';

  const rows = toPlainAll<SessionRecord>(
    db
      .prepare(
        `SELECT s.*,
                st.name AS station_name,
                st.code AS station_code,
                st.category_id,
                gc.name AS category_name,
                u1.full_name AS started_by_name,
                u2.full_name AS ended_by_name,
                c.mobile_number AS customer_phone
         FROM sessions s
         JOIN gaming_stations st ON st.id = s.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         LEFT JOIN customers c ON c.id = s.customer_id
         LEFT JOIN staff sf1 ON sf1.id = s.started_by
         LEFT JOIN users u1 ON u1.id = sf1.user_id
         LEFT JOIN staff sf2 ON sf2.id = s.ended_by
         LEFT JOIN users u2 ON u2.id = sf2.user_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY s.started_at DESC
         ${limitSql}`
      )
      .all(...params)
  );

  const q = (filters?.search || '').trim().toLowerCase();
  if (!q) return rows;

  return rows.filter(
    (s) =>
      s.session_code.toLowerCase().includes(q) ||
      (s.station_name || '').toLowerCase().includes(q) ||
      (s.customer_name || '').toLowerCase().includes(q) ||
      (s.customer_mobile || '').toLowerCase().includes(q)
  );
}

export function getSessionDetailById(db: DatabaseSync, sessionId: string) {
  const session = toPlain<SessionRecord>(
    db
      .prepare(
        `SELECT s.*,
                st.name AS station_name,
                st.code AS station_code,
                st.category_id,
                gc.name AS category_name,
                u1.full_name AS started_by_name,
                u2.full_name AS ended_by_name,
                c.mobile_number AS customer_phone
         FROM sessions s
         JOIN gaming_stations st ON st.id = s.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         LEFT JOIN customers c ON c.id = s.customer_id
         LEFT JOIN staff sf1 ON sf1.id = s.started_by
         LEFT JOIN users u1 ON u1.id = sf1.user_id
         LEFT JOIN staff sf2 ON sf2.id = s.ended_by
         LEFT JOIN users u2 ON u2.id = sf2.user_id
         WHERE s.id = ?`
      )
      .get(sessionId)
  );
  if (!session) return null;

  const events = toPlainAll<SessionEventRecord>(
    db
      .prepare(
        `SELECT se.*, u.full_name AS actor_name
         FROM session_events se
         LEFT JOIN staff sf ON sf.id = se.actor_staff_id
         LEFT JOIN users u ON u.id = sf.user_id
         WHERE se.session_id = ?
         ORDER BY se.created_at ASC`
      )
      .all(sessionId)
  );

  const payments = toPlainAll<PaymentRecord>(
    db
      .prepare(
        `SELECT p.*, u.full_name AS received_by_name
         FROM payments p
         LEFT JOIN staff sf ON sf.id = p.received_by
         LEFT JOIN users u ON u.id = sf.user_id
         WHERE p.session_id = ?
         ORDER BY p.paid_at ASC`
      )
      .all(sessionId)
  );

  const settings = getAllSettings(db);
  const nowMs = Date.now();
  const metrics = computeSessionMetrics(
    session,
    nowMs,
    Number(settings.warning_minutes ?? 10),
    Number(settings.critical_minutes ?? 5)
  );
  const calculation =
    session.session_type === 'free_reward'
      ? {
          billableMinutes: Math.min(
            session.free_minutes_allocated || session.planned_duration_minutes || 60,
            Math.max(1, Math.ceil(metrics.billableElapsedSeconds / 60))
          ),
          plannedAmount: 0,
          overtimeMinutes: 0,
          overtimeAmount: 0,
          offerDiscountAmount: 0,
          baseAmount: 0,
        }
      : calculateRentalAmount({
          billableElapsedSeconds: metrics.billableElapsedSeconds,
          plannedDurationMinutes: session.planned_duration_minutes,
          billingMode: session.billing_mode,
          billingIncrementMinutes: session.billing_increment_minutes,
          ratePer30Min: session.rate_30min,
          ratePer60Min: session.rate_60min,
          offerDiscountPercent: session.offer_discount_percent,
        });

  return { session, events, payments, metrics, calculation };
}

export function buildBootstrapPayload(db: DatabaseSync, staff: StaffProfile): BootstrapPayload {
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const settings = getAllSettings(db);
  const categories = listCategories(db);
  const stations = listStationsWithDetails(db);
  const activeSessions = stations
    .map((s) => s.active_session)
    .filter((s): s is SessionRecord => Boolean(s));

  const todayBounds = getISTDayBoundsUTC(getISTDateKey(nowMs));

  const todayPayRow = toPlain<{ total: number }>(
    db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS total
         FROM payments
         WHERE status = 'completed' AND paid_at >= ? AND paid_at <= ?`
      )
      .get(todayBounds.startIso, todayBounds.endIso)
  );

  const todaySessionsRow = toPlain<{ cnt: number; avgMins: number }>(
    db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(AVG(billable_minutes), 0) AS avgMins
         FROM sessions
         WHERE status = 'completed' AND ended_at >= ? AND ended_at <= ?`
      )
      .get(todayBounds.startIso, todayBounds.endIso)
  );

  const pendingRow = toPlain<{ cnt: number; amt: number }>(
    db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                COALESCE(SUM(MAX(0, final_amount - paid_amount)), 0) AS amt
         FROM sessions
         WHERE status = 'completed'
           AND payment_status IN ('unpaid', 'partial')
           AND final_amount > paid_amount`
      )
      .get()
  );

  const todaySummary: TodaySummary = {
    totalStations: stations.length,
    occupiedStations: stations.filter((s) => s.status === 'occupied').length,
    availableStations: stations.filter((s) => s.status === 'available').length,
    maintenanceStations: stations.filter(
      (s) => s.status === 'maintenance' || s.status === 'disabled'
    ).length,
    activeSessionsCount: activeSessions.length,
    todayRevenue: Number(todayPayRow?.total ?? 0),
    todayCompletedSessions: Number(todaySessionsRow?.cnt ?? 0),
    avgSessionDurationMinutes: Math.round(Number(todaySessionsRow?.avgMins ?? 0)),
    pendingPaymentsCount: Number(pendingRow?.cnt ?? 0),
    pendingPaymentsAmount: Number(pendingRow?.amt ?? 0),
  };

  const notifications: DashboardNotification[] = [];
  const warnMins = Number(settings.warning_minutes ?? 10);
  const critMins = Number(settings.critical_minutes ?? 5);

  for (const ses of activeSessions) {
    const m = computeSessionMetrics(ses, nowMs, warnMins, critMins);
    if (m.alertLevel === 'expired' || m.alertLevel === 'critical' || m.alertLevel === 'warning') {
      notifications.push({
        id: `notif_ses_${ses.id}`,
        type: m.alertLevel,
        title:
          m.alertLevel === 'expired'
            ? `${ses.station_name} time exceeded`
            : `${ses.station_name} ending soon`,
        message:
          m.alertLevel === 'expired'
            ? `Session ${ses.session_code} is running in overtime`
            : `Session ${ses.session_code} has under ${Math.max(1, Math.ceil((m.remainingSeconds || 0) / 60))}m left`,
        stationId: ses.station_id,
        sessionId: ses.id,
        createdAt: nowIso,
      });
    }
  }

  if (todaySummary.pendingPaymentsCount > 0) {
    notifications.push({
      id: 'notif_pending_payments',
      type: 'pending_payment',
      title: 'Pending payments',
      message: `${todaySummary.pendingPaymentsCount} completed session(s) have ₹${todaySummary.pendingPaymentsAmount} unpaid`,
      createdAt: nowIso,
    });
  }

  const pendingOnlineBookings = toPlain<{ cnt: number }>(
    db.prepare("SELECT COUNT(*) AS cnt FROM bookings WHERE status = 'pending'").get()
  );
  if ((pendingOnlineBookings?.cnt ?? 0) > 0) {
    notifications.push({
      id: 'notif_pending_bookings',
      type: 'booking',
      title: 'Pending online bookings',
      message: `${pendingOnlineBookings?.cnt} online booking request(s) awaiting confirmation`,
      createdAt: nowIso,
    });
  }

  for (const st of stations) {
    if (st.status === 'maintenance') {
      notifications.push({
        id: `notif_maint_${st.id}`,
        type: 'maintenance',
        title: `${st.name} in maintenance`,
        message: st.notes || 'Equipment temporarily unavailable',
        stationId: st.id,
        createdAt: st.updated_at,
      });
    }
  }

  const recentActivity = toPlainAll<ActivityLogRecord>(
    db.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 20').all()
  );

  const recentSessions = listFilteredSessions(db, { preset: '30d', limit: 15 });

  return {
    serverNow: nowIso,
    staff,
    settings,
    categories,
    stations,
    activeSessions,
    recentActivity,
    recentSessions,
    todaySummary,
    notifications,
  };
}

export function listBookings(
  db: DatabaseSync,
  options?: { status?: string; search?: string }
): BookingRecord[] {
  const status = options?.status || 'all';
  const search = (options?.search || '').trim().toLowerCase();

  const clauses: string[] = ['1=1'];
  const params: string[] = [];
  if (status !== 'all') {
    clauses.push('b.status = ?');
    params.push(status);
  }

  const rows = toPlainAll<BookingRecord>(
    db
      .prepare(
        `SELECT b.*,
                st.name AS station_name,
                st.code AS station_code,
                gc.name AS category_name,
                u.full_name AS created_by_name,
                c.customer_code
         FROM bookings b
         JOIN gaming_stations st ON st.id = b.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         LEFT JOIN staff sf ON sf.id = b.created_by
         LEFT JOIN users u ON u.id = sf.user_id
         LEFT JOIN customers c ON c.id = b.customer_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY b.scheduled_start_at DESC, b.created_at DESC`
      )
      .all(...params)
  );

  if (!search) return rows;
  return rows.filter(
    (b) =>
      b.booking_code.toLowerCase().includes(search) ||
      b.customer_name.toLowerCase().includes(search) ||
      (b.customer_phone || '').toLowerCase().includes(search) ||
      (b.station_name || '').toLowerCase().includes(search)
  );
}

export function listPricingRules(db: DatabaseSync): PricingRule[] {
  return toPlainAll<PricingRule>(
    db
      .prepare(
        `SELECT pr.*, gc.name AS category_name, gs.name AS station_name
         FROM pricing_rules pr
         JOIN game_categories gc ON gc.id = pr.category_id
         LEFT JOIN gaming_stations gs ON gs.id = pr.station_id
         WHERE pr.is_active = 1
         ORDER BY gc.sort_order ASC, pr.station_id IS NOT NULL ASC, pr.name ASC`
      )
      .all()
  );
}

export function listMaintenance(db: DatabaseSync): MaintenanceRecord[] {
  return toPlainAll<MaintenanceRecord>(
    db
      .prepare(
        `SELECT mr.*, st.name AS station_name, gc.name AS category_name, u.full_name AS recorded_by_name
         FROM maintenance_records mr
         JOIN gaming_stations st ON st.id = mr.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         LEFT JOIN staff sf ON sf.id = mr.recorded_by
         LEFT JOIN users u ON u.id = sf.user_id
         ORDER BY mr.started_at DESC`
      )
      .all()
  );
}

export function computeAnalytics(
  db: DatabaseSync,
  preset: 'today' | 'yesterday' | '7d' | '30d' | 'custom' = '30d',
  from?: string,
  to?: string
) {
  const nowMs = Date.now();
  const todayKey = getISTDateKey(nowMs);
  const todayBounds = getISTDayBoundsUTC(todayKey);
  const weekBounds = getDateRangeBoundsUTC('7d', undefined, undefined, nowMs);
  const monthBounds = getDateRangeBoundsUTC('30d', undefined, undefined, nowMs);
  const rangeBounds = getDateRangeBoundsUTC(preset, from, to, nowMs);

  const sumPaymentsBetween = (startIso: string, endIso: string): number => {
    const r = toPlain<{ total: number }>(
      db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) AS total
           FROM payments
           WHERE status = 'completed' AND paid_at >= ? AND paid_at <= ?`
        )
        .get(startIso, endIso)
    );
    return Number(r?.total ?? 0);
  };

  const todayRevenue = sumPaymentsBetween(todayBounds.startIso, todayBounds.endIso);
  const weeklyRevenue = sumPaymentsBetween(weekBounds.startIso, weekBounds.endIso);
  const monthlyRevenue = sumPaymentsBetween(monthBounds.startIso, monthBounds.endIso);
  const totalRevenue = sumPaymentsBetween(rangeBounds.startIso, rangeBounds.endIso);

  const completedInRange = toPlainAll<SessionRecord>(
    db
      .prepare(
        `SELECT s.*, st.name AS station_name, st.category_id, gc.name AS category_name
         FROM sessions s
         JOIN gaming_stations st ON st.id = s.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         WHERE s.status = 'completed' AND s.started_at >= ? AND s.started_at <= ?`
      )
      .all(rangeBounds.startIso, rangeBounds.endIso)
  );

  const paymentsInRange = toPlainAll<
    PaymentRecord & { station_id: string; category_id: string; category_name: string }
  >(
    db
      .prepare(
        `SELECT p.*, s.station_id, st.name AS station_name, st.category_id, gc.name AS category_name
         FROM payments p
         JOIN sessions s ON s.id = p.session_id
         JOIN gaming_stations st ON st.id = s.station_id
         JOIN game_categories gc ON gc.id = st.category_id
         WHERE p.status = 'completed' AND p.paid_at >= ? AND p.paid_at <= ?`
      )
      .all(rangeBounds.startIso, rangeBounds.endIso)
  );

  const pendingRow = toPlain<{ cnt: number; amt: number }>(
    db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                COALESCE(SUM(MAX(0, final_amount - paid_amount)), 0) AS amt
         FROM sessions
         WHERE status = 'completed' AND payment_status IN ('unpaid', 'partial') AND final_amount > paid_amount`
      )
      .get()
  );

  const totalMinutes = completedInRange.reduce((acc, s) => acc + Number(s.billable_minutes || 0), 0);
  const totalGamingHours = Math.round((totalMinutes / 60) * 10) / 10;
  const avgSessionDurationMinutes =
    completedInRange.length > 0 ? Math.round(totalMinutes / completedInRange.length) : 0;

  const categories = listCategories(db);
  const stations = listStationsWithDetails(db);

  const revenueByCategory = categories
    .map((c) => {
      const rev = paymentsInRange
        .filter((p) => p.category_id === c.id)
        .reduce((acc, p) => acc + Number(p.amount), 0);
      const sesCount = completedInRange.filter((s) => s.category_id === c.id).length;
      return {
        categoryId: c.id,
        categoryName: c.name,
        revenue: Math.round(rev),
        sessions: sesCount,
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.sessions - a.sessions);

  const revenueByStation = stations
    .map((st) => {
      const rev = paymentsInRange
        .filter((p) => p.station_id === st.id)
        .reduce((acc, p) => acc + Number(p.amount), 0);
      const stSes = completedInRange.filter((s) => s.station_id === st.id);
      const mins = stSes.reduce((acc, s) => acc + Number(s.billable_minutes || 0), 0);
      return {
        stationId: st.id,
        stationName: st.name,
        categoryName: st.category_name,
        sessions: stSes.length,
        hours: Math.round((mins / 60) * 10) / 10,
        revenue: Math.round(rev),
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.hours - a.hours);

  const dailySeries: Array<{ label: string; revenue: number }> = [];
  for (let i = 13; i >= 0; i--) {
    const key = addDaysToISTDateKey(todayKey, -i);
    const b = getISTDayBoundsUTC(key);
    const rev = sumPaymentsBetween(b.startIso, b.endIso);
    dailySeries.push({ label: key.slice(5), revenue: Math.round(rev) });
  }

  const weeklySeries: Array<{ label: string; revenue: number }> = [];
  for (let w = 5; w >= 0; w--) {
    const endKey = addDaysToISTDateKey(todayKey, -w * 7);
    const startKey = addDaysToISTDateKey(endKey, -6);
    const sBounds = getISTDayBoundsUTC(startKey);
    const eBounds = getISTDayBoundsUTC(endKey);
    weeklySeries.push({
      label: `${startKey.slice(5)}`,
      revenue: Math.round(sumPaymentsBetween(sBounds.startIso, eBounds.endIso)),
    });
  }

  const allCompletedPayments = toPlainAll<PaymentRecord>(
    db.prepare("SELECT * FROM payments WHERE status = 'completed'").all()
  );
  const monthBuckets = new Map<string, number>();
  for (const p of allCompletedPayments) {
    const mKey = getISTDateKey(p.paid_at).slice(0, 7);
    monthBuckets.set(mKey, (monthBuckets.get(mKey) ?? 0) + Number(p.amount));
  }
  const monthlySeries = Array.from(monthBuckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-6)
    .map(([label, revenue]) => ({ label, revenue: Math.round(revenue) }));

  const peakHours = Array.from({ length: 24 }, (_, hour) => ({
    label: `${String(hour).padStart(2, '0')}:00`,
    sessions: completedInRange.filter((s) => getISTHour(s.started_at) === hour).length,
  })).filter((h) => Number(h.label.slice(0, 2)) >= 9 || h.sessions > 0);

  return {
    summary: {
      todayRevenue: Math.round(todayRevenue),
      weeklyRevenue: Math.round(weeklyRevenue),
      monthlyRevenue: Math.round(monthlyRevenue),
      totalRevenue: Math.round(totalRevenue),
      pendingPaymentsCount: Number(pendingRow?.cnt ?? 0),
      pendingPaymentsAmount: Math.round(Number(pendingRow?.amt ?? 0)),
      totalSessions: completedInRange.length,
      totalGamingHours,
      avgSessionDurationMinutes,
      mostPopularGame: revenueByCategory[0]?.categoryName || '—',
      mostProfitableStation: revenueByStation[0]?.stationName || '—',
    },
    dailySeries,
    weeklySeries,
    monthlySeries,
    revenueByCategory,
    revenueByStation,
    peakHours,
  };
}

export function computeDailyClosing(db: DatabaseSync, dateKey: string) {
  const bounds = getISTDayBoundsUTC(dateKey);

  const payments = toPlainAll<PaymentRecord>(
    db
      .prepare(
        `SELECT p.*, s.session_code, st.name AS station_name, c.full_name AS customer_name, c.mobile_number AS customer_mobile
         FROM payments p
         JOIN sessions s ON s.id = p.session_id
         JOIN gaming_stations st ON st.id = s.station_id
         LEFT JOIN customers c ON c.id = p.customer_id
         WHERE p.status = 'completed' AND p.paid_at >= ? AND p.paid_at <= ?
         ORDER BY p.paid_at DESC`
      )
      .all(bounds.startIso, bounds.endIso)
  );

  const sessions = toPlainAll<SessionRecord>(
    db
      .prepare(
        `SELECT * FROM sessions
         WHERE status = 'completed' AND ended_at >= ? AND ended_at <= ?`
      )
      .all(bounds.startIso, bounds.endIso)
  );

  const pendingRow = toPlain<{ amt: number }>(
    db
      .prepare(
        `SELECT COALESCE(SUM(MAX(0, final_amount - paid_amount)), 0) AS amt
         FROM sessions
         WHERE status = 'completed' AND payment_status IN ('unpaid', 'partial')`
      )
      .get()
  );

  let cashReceived = 0;
  let upiReceived = 0;
  let cardReceived = 0;
  let otherReceived = 0;
  for (const p of payments) {
    const amt = Number(p.amount);
    if (p.method === 'cash') cashReceived += amt;
    else if (p.method === 'upi') upiReceived += amt;
    else if (p.method === 'card') cardReceived += amt;
    else otherReceived += amt;
  }

  const netRevenue = cashReceived + upiReceived + cardReceived + otherReceived;
  const totalMinutes = sessions.reduce((acc, s) => acc + Number(s.billable_minutes || 0), 0);
  const totalDiscounts = sessions.reduce((acc, s) => acc + Number(s.discount_amount || 0), 0);

  return {
    date: dateKey,
    netRevenue: Math.round(netRevenue),
    cashReceived: Math.round(cashReceived),
    upiReceived: Math.round(upiReceived),
    cardReceived: Math.round(cardReceived),
    otherReceived: Math.round(otherReceived),
    pendingPaymentsAmount: Math.round(Number(pendingRow?.amt ?? 0)),
    totalSessions: sessions.length,
    totalGamingHours: Math.round((totalMinutes / 60) * 10) / 10,
    totalDiscounts: Math.round(totalDiscounts),
    payments,
  };
}

export function createSessionEvent(
  db: DatabaseSync,
  params: {
    sessionId: string;
    eventType: string;
    payload?: Record<string, unknown>;
    actorStaffId?: string | null;
    createdAt?: string;
  }
) {
  db.prepare(
    `INSERT INTO session_events (id, session_id, event_type, payload_json, actor_staff_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    `ev_${crypto.randomUUID().slice(0, 12)}`,
    params.sessionId,
    params.eventType,
    params.payload ? JSON.stringify(params.payload) : null,
    params.actorStaffId ?? null,
    params.createdAt ?? new Date().toISOString()
  );
}
