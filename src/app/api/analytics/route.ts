import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireStaffAuth } from '@/lib/server/auth';
import { computeAnalytics } from '@/lib/server/queries';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const sp = req.nextUrl.searchParams;
  const preset = (sp.get('preset') || '30d') as
    | 'today'
    | 'yesterday'
    | '7d'
    | '30d'
    | 'custom';
  const from = sp.get('from') || undefined;
  const to = sp.get('to') || undefined;

  const db = getDb();
  const data = computeAnalytics(db, preset, from, to);
  return NextResponse.json(data);
}
