import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireStaffAuth } from '@/lib/server/auth';
import { listCustomerSummaries } from '@/lib/server/customers';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const sp = req.nextUrl.searchParams;
  const search = sp.get('search') || '';
  const filter = (sp.get('filter') || 'all') as
    | 'all'
    | 'regular'
    | 'new'
    | 'eligible'
    | 'free_hours';

  const db = getDb();
  const customers = listCustomerSummaries(db, { search, filter });
  return NextResponse.json({ customers });
}
