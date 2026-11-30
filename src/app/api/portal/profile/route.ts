import { NextRequest, NextResponse } from 'next/server';
import { hashPassword, toPlain, verifyPassword, withTransaction } from '@/lib/server/db';
import { requireCustomerAuth } from '@/lib/server/auth';
import { getCustomerSummaryById } from '@/lib/server/customers';

export async function PATCH(req: NextRequest) {
  const auth = requireCustomerAuth(req);
  if ('error' in auth) return auth.error;

  try {
    const body = (await req.json()) as {
      fullName?: string;
      currentPassword?: string;
      newPassword?: string;
    };

    const result = withTransaction((db) => {
      const nowIso = new Date().toISOString();

      if (body.fullName !== undefined) {
        const cleanName = body.fullName.trim();
        if (!cleanName) {
          return { error: 'Full name cannot be empty', status: 400 as const };
        }
        db.prepare('UPDATE customers SET full_name = ?, updated_at = ? WHERE id = ?').run(
          cleanName,
          nowIso,
          auth.customer.customerId
        );
      }

      if (body.newPassword !== undefined && body.newPassword.length > 0) {
        if (body.newPassword.length < 6) {
          return {
            error: 'New password must be at least 6 characters',
            status: 400 as const,
          };
        }
        const acc = toPlain<{ password_hash: string }>(
          db
            .prepare('SELECT password_hash FROM customer_accounts WHERE id = ?')
            .get(auth.customer.accountId)
        );
        if (!acc) {
          return { error: 'Account not found', status: 404 as const };
        }
        const hasExistingPassword = Boolean(acc.password_hash);
        if (
          hasExistingPassword &&
          (!body.currentPassword || !verifyPassword(body.currentPassword, acc.password_hash))
        ) {
          return { error: 'Current password is incorrect', status: 400 as const };
        }
        db.prepare(
          'UPDATE customer_accounts SET password_hash = ?, updated_at = ? WHERE id = ?'
        ).run(hashPassword(body.newPassword), nowIso, auth.customer.accountId);
      }

      const updated = getCustomerSummaryById(db, auth.customer.customerId);
      return { ok: true as const, customer: updated };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Profile update failed' },
      { status: 500 }
    );
  }
}
