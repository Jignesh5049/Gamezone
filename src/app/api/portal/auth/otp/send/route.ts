import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { hashOtp, toPlain, withTransaction } from '@/lib/server/db';
import { isValidMobileNumber, normalizeMobileNumber } from '@/lib/phone';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      mobileNumber?: string;
      purpose?: 'register' | 'login' | 'verify';
    };

    const mobile = normalizeMobileNumber(body.mobileNumber || '');
    if (!isValidMobileNumber(mobile)) {
      return NextResponse.json(
        { error: 'Enter a valid 10-digit mobile number' },
        { status: 400 }
      );
    }

    const purpose =
      body.purpose === 'login' || body.purpose === 'verify' ? body.purpose : 'register';

    const result = withTransaction((db) => {
      const existingAcc = toPlain<{ id: string }>(
        db.prepare('SELECT id FROM customer_accounts WHERE mobile_number = ?').get(mobile)
      );
      const existingCustomer = toPlain<{ id: string }>(
        db.prepare('SELECT id FROM customers WHERE mobile_number = ? LIMIT 1').get(mobile)
      );

      if (purpose === 'register' && existingAcc) {
        return {
          error: 'An account already exists for this mobile number — please sign in instead',
          status: 409 as const,
        };
      }
      if (purpose === 'login' && !existingAcc && !existingCustomer) {
        return {
          error: 'No account found for this mobile number — please register first',
          status: 404 as const,
        };
      }

      const otpCode = String(crypto.randomInt(100000, 1000000));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + 10 * 60_000).toISOString();

      db.prepare(
        `UPDATE otp_verifications
         SET consumed_at = ?
         WHERE mobile_number = ? AND purpose = ? AND consumed_at IS NULL`
      ).run(nowIso, mobile, purpose);

      db.prepare(
        `INSERT INTO otp_verifications (id, mobile_number, purpose, otp_hash, expires_at, consumed_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      ).run(
        `otp_${crypto.randomUUID().slice(0, 12)}`,
        mobile,
        purpose,
        hashOtp(otpCode),
        expiresIso,
        nowIso
      );

      return { ok: true as const, otpCode };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    // In production with an SMS provider configured, send SMS and omit devOtp.
    // For local/demo deployments without an SMS gateway, return devOtp so verification works cleanly.
    const hasSmsGateway = Boolean(process.env.SMS_API_KEY);
    return NextResponse.json({
      ok: true,
      expiresInSeconds: 600,
      ...(hasSmsGateway ? {} : { devOtp: result.otpCode }),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to send OTP' },
      { status: 500 }
    );
  }
}
