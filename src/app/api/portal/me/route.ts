import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { getCustomerFromRequest } from '@/lib/server/auth';
import { getCustomerSummaryById } from '@/lib/server/customers';

export async function GET(req: NextRequest) {
  const authCustomer = getCustomerFromRequest(req);
  if (!authCustomer) {
    return NextResponse.json({ customer: null }, { status: 401 });
  }

  const db = getDb();
  const summary = getCustomerSummaryById(db, authCustomer.customerId);
  if (!summary) {
    return NextResponse.json({ customer: null }, { status: 401 });
  }
  return NextResponse.json({ customer: summary });
}
