import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlainAll } from '@/lib/server/db';
import { requireStaffAuth } from '@/lib/server/auth';
import { listCustomerSummaries } from '@/lib/server/customers';
import { computeAnalytics, listFilteredSessions } from '@/lib/server/queries';
import { formatISTDateTime, getISTDateKey } from '@/lib/timezone';
import { buildCsv } from '@/lib/utils';
import type { PaymentRecord } from '@/lib/types';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const sp = req.nextUrl.searchParams;
  const type = sp.get('type') || 'sessions';
  const db = getDb();

  let csv = '';
  let filename = `apex-arena-${type}-${getISTDateKey()}.csv`;

  if (type === 'sessions') {
    const rows = listFilteredSessions(db, {
      preset: sp.get('preset') || 'all',
      from: sp.get('from') || undefined,
      to: sp.get('to') || undefined,
      categoryId: sp.get('categoryId') || 'all',
      stationId: sp.get('stationId') || 'all',
      paymentStatus: sp.get('paymentStatus') || 'all',
      sessionType: sp.get('sessionType') || 'all',
      search: sp.get('search') || undefined,
    });
    csv = buildCsv(
      [
        'Session ID',
        'Station',
        'Customer Name',
        'Mobile',
        'Players',
        'Session Type',
        'Started (IST)',
        'Ended (IST)',
        'Billable Minutes',
        'Free Minutes Redeemed',
        'Final Amount (INR)',
        'Paid Amount (INR)',
        'Payment Status',
        'Status',
      ],
      rows.map((s) => [
        s.session_code,
        s.station_name || s.station_id,
        s.customer_name || '',
        s.customer_mobile || '',
        s.player_count,
        s.session_type === 'free_reward' ? 'Free Reward' : 'Paid',
        formatISTDateTime(s.started_at),
        s.ended_at ? formatISTDateTime(s.ended_at) : 'Running',
        s.billable_minutes,
        s.free_minutes_redeemed,
        s.final_amount,
        s.paid_amount,
        s.payment_status,
        s.status,
      ])
    );
  } else if (type === 'payments') {
    const payments = toPlainAll<PaymentRecord>(
      db
        .prepare(
          `SELECT p.*, s.session_code, st.name AS station_name, c.full_name AS customer_name, c.mobile_number AS customer_mobile
           FROM payments p
           JOIN sessions s ON s.id = p.session_id
           JOIN gaming_stations st ON st.id = s.station_id
           LEFT JOIN customers c ON c.id = p.customer_id
           ORDER BY p.paid_at DESC`
        )
        .all()
    );
    csv = buildCsv(
      ['Receipt Number', 'Session ID', 'Station', 'Customer', 'Mobile', 'Method', 'Amount (INR)', 'Status', 'Paid At (IST)'],
      payments.map((p) => [
        p.receipt_number,
        p.session_code || '',
        p.station_name || '',
        p.customer_name || '',
        p.customer_mobile || '',
        p.method.toUpperCase(),
        p.amount,
        p.status,
        formatISTDateTime(p.paid_at),
      ])
    );
  } else if (type === 'customers') {
    const customers = listCustomerSummaries(db, {
      search: sp.get('search') || '',
      filter: (sp.get('filter') || 'all') as 'all',
    });
    csv = buildCsv(
      [
        'Customer ID',
        'Full Name',
        'Mobile Number',
        'Total Visits',
        'Total Gameplay Hours',
        'Total Spent (INR)',
        'Current Month Paid Hours',
        'Free Hours Earned',
        'Free Hours Used',
        'Remaining Free Hours',
        'Loyalty Status',
        'First Visit (IST)',
        'Last Visit (IST)',
      ],
      customers.map((c) => [
        c.customer_code,
        c.full_name,
        c.mobile_number,
        c.total_visits,
        (c.total_gameplay_minutes / 60).toFixed(2),
        c.total_amount_spent,
        (c.current_month_paid_minutes / 60).toFixed(2),
        (c.free_minutes_earned / 60).toFixed(2),
        (c.free_minutes_used / 60).toFixed(2),
        (c.remaining_free_minutes / 60).toFixed(2),
        c.loyalty_status,
        formatISTDateTime(c.first_visit_at),
        formatISTDateTime(c.last_visit_at),
      ])
    );
  } else {
    const analytics = computeAnalytics(db, '30d');
    csv = buildCsv(
      ['Station', 'Category', 'Completed Sessions', 'Hours Played', 'Collected Revenue (INR)'],
      analytics.revenueByStation.map((r) => [
        r.stationName,
        r.categoryName,
        r.sessions,
        r.hours,
        r.revenue,
      ])
    );
    filename = `apex-arena-revenue-${getISTDateKey()}.csv`;
  }

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
