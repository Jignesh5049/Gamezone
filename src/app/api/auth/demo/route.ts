import { NextResponse } from 'next/server';
import { getDb, toPlain } from '@/lib/server/db';
import {
  setAuthCookie,
  signAuthToken,
  STAFF_COOKIE_NAME,
} from '@/lib/server/auth';
import type { StaffRole } from '@/lib/types';

export async function POST() {
  try {
    const db = getDb();
    const row = toPlain<{
      userId: string;
      email: string;
      fullName: string;
      staffId: string;
      role: StaffRole;
      phone: string | null;
    }>(
      db
        .prepare(
          `SELECT u.id AS userId, u.email, u.full_name AS fullName,
                  s.id AS staffId, s.role, s.phone
           FROM users u
           JOIN staff s ON s.user_id = u.id
           WHERE u.is_active = 1 AND s.is_active = 1
           ORDER BY CASE u.email WHEN 'owner@gamezone.in' THEN 0 ELSE 1 END
           LIMIT 1`
        )
        .get()
    );

    if (!row) {
      return NextResponse.json({ error: 'No active owner account found' }, { status: 404 });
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
      { error: err instanceof Error ? err.message : 'Demo sign-in failed' },
      { status: 500 }
    );
  }
}
