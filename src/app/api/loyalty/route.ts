import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireStaffAuth } from '@/lib/server/auth';
import { buildLoyaltyDashboard } from '@/lib/server/loyalty';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const month = req.nextUrl.searchParams.get('month') || undefined;
  const db = getDb();
  const payload = buildLoyaltyDashboard(db, month);
  return NextResponse.json(payload);
}
