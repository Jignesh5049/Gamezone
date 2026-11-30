import { NextResponse } from 'next/server';
import { clearAuthCookie, STAFF_COOKIE_NAME } from '@/lib/server/auth';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  clearAuthCookie(res, STAFF_COOKIE_NAME);
  return res;
}
