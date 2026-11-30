import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, verifyPassword } from '@/lib/server/db';
import {
  setAuthCookie,
  signAuthToken,
  STAFF_COOKIE_NAME,
} from '@/lib/server/auth';
import type { StaffRole } from '@/lib/types';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
    }

    const db = getDb();
    const row = toPlain<{
      userId: string;
      email: string;
      password_hash: string;
      fullName: string;
      staffId: string;
      role: StaffRole;
      phone: string | null;
      isActive: number;
    }>(
      db
        .prepare(
          `SELECT u.id AS userId, u.email, u.password_hash, u.full_name AS fullName,
                  s.id AS staffId, s.role, s.phone, (u.is_active AND s.is_active) AS isActive
           FROM users u
           JOIN staff s ON s.user_id = u.id
           WHERE LOWER(u.email) = ?
           LIMIT 1`
        )
        .get(email)
    );

    if (!row || !row.isActive || !verifyPassword(password, row.password_hash)) {
      return NextResponse.json(
        { error: 'Invalid credentials. Use owner@gamezone.in / demo123' },
        { status: 401 }
      );
    }

    const token = signAuthToken({
      aud: 'staff',
      sub: row.userId,
      email: row.email,
      name: row.fullName,
      role: row.role,
    });

    const res = NextResponse.json({
      staff: {
        staffId: row.staffId,
        userId: row.userId,
        email: row.email,
        fullName: row.fullName,
        role: row.role,
        phone: row.phone,
        isActive: true,
      },
    });
    setAuthCookie(res, STAFF_COOKIE_NAME, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Login failed' },
      { status: 500 }
    );
  }
}
