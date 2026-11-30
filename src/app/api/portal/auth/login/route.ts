import { NextRequest, NextResponse } from 'next/server';
import { getDb, toPlain, verifyPassword } from '@/lib/server/db';
import {
  CUSTOMER_COOKIE_NAME,
  setAuthCookie,
  signAuthToken,
} from '@/lib/server/auth';
import { getCustomerSummaryById } from '@/lib/server/customers';
import { isValidMobileNumber, normalizeMobileNumber } from '@/lib/phone';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      mobileNumber?: string;
      password?: string;
    };

    const mobile = normalizeMobileNumber(body.mobileNumber || '');
    const password = body.password || '';

    if (!isValidMobileNumber(mobile) || !password) {
      return NextResponse.json(
        { error: 'Mobile number and password are required' },
        { status: 400 }
      );
    }

    const db = getDb();
    const account = toPlain<{
      id: string;
      customer_id: string;
      mobile_number: string;
      password_hash: string;
    }>(
      db
        .prepare('SELECT id, customer_id, mobile_number, password_hash FROM customer_accounts WHERE mobile_number = ? LIMIT 1')
        .get(mobile)
    );

    if (!account) {
      const existingCustomer = toPlain<{ id: string }>(
        db.prepare('SELECT id FROM customers WHERE mobile_number = ? LIMIT 1').get(mobile)
      );
      if (existingCustomer) {
        return NextResponse.json(
          {
            error:
              'Your mobile number is registered at the desk, but no password is set yet. Please sign in with Mobile OTP.',
            code: 'PASSWORD_NOT_SET',
          },
          { status: 401 }
        );
      }
      return NextResponse.json(
        { error: 'Invalid mobile number or password' },
        { status: 401 }
      );
    }

    if (!account.password_hash) {
      return NextResponse.json(
        {
          error: 'No password is set for this account yet. Please sign in with Mobile OTP.',
          code: 'PASSWORD_NOT_SET',
        },
        { status: 401 }
      );
    }

    if (!verifyPassword(password, account.password_hash)) {
      return NextResponse.json(
        { error: 'Invalid mobile number or password' },
        { status: 401 }
      );
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE customer_accounts SET last_login_at = ?, updated_at = ? WHERE id = ?').run(
      nowIso,
      nowIso,
      account.id
    );

    const summary = getCustomerSummaryById(db, account.customer_id);
    if (!summary) {
      return NextResponse.json({ error: 'Customer profile not found' }, { status: 404 });
    }

    const token = signAuthToken({
      aud: 'customer',
      sub: account.id,
      mobile: summary.mobile_number,
      name: summary.full_name,
    });

    const res = NextResponse.json({ customer: summary });
    setAuthCookie(res, CUSTOMER_COOKIE_NAME, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Login failed' },
      { status: 500 }
    );
  }
}
