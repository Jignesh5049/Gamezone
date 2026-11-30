import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireStaffAuth } from '@/lib/server/auth';
import { getCustomerSummaryByMobile } from '@/lib/server/customers';
import { isValidMobileNumber, normalizeMobileNumber } from '@/lib/phone';

export async function GET(req: NextRequest) {
  const auth = requireStaffAuth(req);
  if ('error' in auth) return auth.error;

  const rawMobile = req.nextUrl.searchParams.get('mobile') || '';
  const normalized = normalizeMobileNumber(rawMobile);
  if (!isValidMobileNumber(normalized)) {
    return NextResponse.json({ found: false, normalized, customer: null });
  }

  const db = getDb();
  const customer = getCustomerSummaryByMobile(db, normalized);
  return NextResponse.json({
    found: Boolean(customer),
    normalized,
    customer,
  });
}
