import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireStaffAuth } from '@/lib/server/auth';
import { buildBootstrapPayload } from '@/lib/server/queries';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const payload = buildBootstrapPayload(db, auth.staff);
  return NextResponse.json(payload);
}
