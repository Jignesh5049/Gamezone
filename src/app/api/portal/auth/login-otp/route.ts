import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { hashOtp, toPlain, withTransaction } from '@/lib/server/db';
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
      otp?: string;
    };

    const mobile = normalizeMobileNumber(body.mobileNumber || '');
    const otp = (body.otp || '').trim();

    if (!isValidMobileNumber(mobile) || !/^\d{6}$/.test(otp)) {
      return NextResponse.json(
        { error: 'Valid mobile number and 6-digit OTP are required' },
        { status: 400 }
      );
    }

    const result = withTransaction((db) => {
      const account = toPlain<{ id: string; customer_id: string }>(
        db
          .prepare('SELECT id, customer_id FROM customer_accounts WHERE mobile_number = ? LIMIT 1')
          .get(mobile)
      );
      const customerRow = !account
        ? toPlain<{ id: string }>(
            db.prepare('SELECT id FROM customers WHERE mobile_number = ? LIMIT 1').get(mobile)
          )
        : null;

      if (!account && !customerRow) {
        return { error: 'Account not found for this mobile number', status: 404 as const };
      }

      const nowIso = new Date().toISOString();
      const otpRow = toPlain<{ id: string; otp_hash: string; expires_at: string }>(
        db
          .prepare(
            `SELECT id, otp_hash, expires_at
             FROM otp_verifications
             WHERE mobile_number = ? AND purpose = 'login' AND consumed_at IS NULL
             ORDER BY created_at DESC
             LIMIT 1`
          )
          .get(mobile)
      );

      if (!otpRow || otpRow.expires_at < nowIso || otpRow.otp_hash !== hashOtp(otp)) {
        return { error: 'Invalid or expired OTP', status: 400 as const };
      }

      db.prepare('UPDATE otp_verifications SET consumed_at = ? WHERE id = ?').run(
        nowIso,
        otpRow.id
      );

      let accountId: string;
      let customerId: string;

      if (account) {
        accountId = account.id;
        customerId = account.customer_id;
        db.prepare('UPDATE customer_accounts SET last_login_at = ?, updated_at = ? WHERE id = ?').run(
          nowIso,
          nowIso,
          account.id
        );
      } else {
        accountId = `cacc_${crypto.randomUUID().slice(0, 12)}`;
        customerId = customerRow!.id;
        db.prepare(
          `INSERT INTO customer_accounts
           (id, customer_id, mobile_number, password_hash, is_verified, last_login_at, created_at, updated_at)
           VALUES (?, ?, ?, '', 1, ?, ?, ?)`
        ).run(accountId, customerId, mobile, nowIso, nowIso, nowIso);
      }

      const summary = getCustomerSummaryById(db, customerId);
      if (!summary) {
        return { error: 'Customer profile not found', status: 404 as const };
      }
      return { ok: true as const, accountId, customer: summary };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const token = signAuthToken({
      aud: 'customer',
      sub: result.accountId,
      mobile: result.customer.mobile_number,
      name: result.customer.full_name,
    });

    const res = NextResponse.json({ customer: result.customer });
    setAuthCookie(res, CUSTOMER_COOKIE_NAME, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'OTP login failed' },
      { status: 500 }
    );
  }
}
