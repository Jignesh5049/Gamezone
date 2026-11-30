import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireStaffAuth } from '@/lib/server/auth';
import { computeDailyClosing } from '@/lib/server/queries';
import { getISTDateKey } from '@/lib/timezone';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const dateKey = req.nextUrl.searchParams.get('date') || getISTDateKey();
  const db = getDb();
  return NextResponse.json(computeDailyClosing(db, dateKey));
}
