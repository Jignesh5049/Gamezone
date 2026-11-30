import { NextRequest, NextResponse } from 'next/server';
import { getStaffFromRequest } from '@/lib/server/auth';

export async function GET(req: NextRequest) {
  const staff = getStaffFromRequest(req);
  if (!staff) {
    return NextResponse.json({ staff: null }, { status: 401 });
  }
  return NextResponse.json({ staff });
}
