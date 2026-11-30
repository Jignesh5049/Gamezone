import { NextResponse } from 'next/server';
import { clearAuthCookie, CUSTOMER_COOKIE_NAME } from '@/lib/server/auth';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  clearAuthCookie(res, CUSTOMER_COOKIE_NAME);
  return res;
}
