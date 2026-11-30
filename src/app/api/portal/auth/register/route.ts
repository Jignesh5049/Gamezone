import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { hashOtp, hashPassword, toPlain, withTransaction } from '@/lib/server/db';
import {
  CUSTOMER_COOKIE_NAME,
  setAuthCookie,
  signAuthToken,
} from '@/lib/server/auth';
import { findOrCreateCustomer, getCustomerSummaryById } from '@/lib/server/customers';
import { isValidMobileNumber, normalizeMobileNumber } from '@/lib/phone';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      fullName?: string;
      mobileNumber?: string;
      password?: string;
      otp?: string;
    };

    const fullName = (body.fullName || '').trim();
    const mobile = normalizeMobileNumber(body.mobileNumber || '');
    const password = body.password || '';
    const otp = (body.otp || '').trim();

    if (!fullName) {
      return NextResponse.json({ error: 'Full name is required' }, { status: 400 });
    }
    if (!isValidMobileNumber(mobile)) {
      return NextResponse.json(
        { error: 'Enter a valid 10-digit mobile number' },
        { status: 400 }
      );
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: 'Password must be at least 6 characters' },
        { status: 400 }
      );
    }
    if (!/^\d{6}$/.test(otp)) {
      return NextResponse.json(
        { error: 'Enter the 6-digit verification OTP' },
        { status: 400 }
      );
    }

    const result = withTransaction((db) => {
      const existingAccount = db
        .prepare('SELECT id FROM customer_accounts WHERE mobile_number = ?')
        .get(mobile);
      if (existingAccount) {
        return {
          error: 'An account already exists for this mobile number',
          status: 409 as const,
        };
      }

      const nowIso = new Date().toISOString();
      const otpRow = toPlain<{ id: string; otp_hash: string; expires_at: string }>(
        db
          .prepare(
            `SELECT id, otp_hash, expires_at
             FROM otp_verifications
             WHERE mobile_number = ? AND purpose = 'register' AND consumed_at IS NULL
             ORDER BY created_at DESC
             LIMIT 1`
          )
          .get(mobile)
      );

      if (!otpRow || otpRow.expires_at < nowIso || otpRow.otp_hash !== hashOtp(otp)) {
        return {
          error: 'Invalid or expired OTP — please request a new verification code',
          status: 400 as const,
        };
      }

      db.prepare('UPDATE otp_verifications SET consumed_at = ? WHERE id = ?').run(
        nowIso,
        otpRow.id
      );

      // Link to existing customer profile if they visited in-person before, or create a single new profile
      const customer = findOrCreateCustomer(db, {
        fullName,
        mobileNumber: mobile,
        updateNameIfProvided: false,
      });

      const accountId = `cacc_${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO customer_accounts
         (id, customer_id, mobile_number, password_hash, is_verified, last_login_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(accountId, customer.id, mobile, hashPassword(password), nowIso, nowIso, nowIso);

      const summary = getCustomerSummaryById(db, customer.id)!;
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

    const res = NextResponse.json({ customer: result.customer }, { status: 201 });
    setAuthCookie(res, CUSTOMER_COOKIE_NAME, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Registration failed' },
      { status: 500 }
    );
  }
}
