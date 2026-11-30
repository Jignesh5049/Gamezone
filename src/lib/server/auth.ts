import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDb, toPlain } from './db';
import type { StaffProfile, StaffRole } from '@/lib/types';

export const STAFF_COOKIE_NAME = 'gz_staff_session';
export const CUSTOMER_COOKIE_NAME = 'gz_customer_session';

const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

function getAuthSecret(): string {
  return process.env.AUTH_SECRET || 'apex-arena-dev-secret-change-in-production-2026';
}

export interface SignedTokenPayload {
  aud: 'staff' | 'customer';
  sub: string;
  email?: string;
  mobile?: string;
  name: string;
  role?: StaffRole;
  iat: number;
  exp: number;
}

function b64uEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function b64uDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signAuthToken(
  payload: Omit<SignedTokenPayload, 'iat' | 'exp'>,
  ttlSeconds: number = TOKEN_TTL_SECONDS
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: SignedTokenPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const header = b64uEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64uEncode(JSON.stringify(fullPayload));
  const sig = b64uEncode(
    crypto.createHmac('sha256', getAuthSecret()).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${sig}`;
}

export function verifyAuthToken(
  token: string | null | undefined,
  expectedAud: 'staff' | 'customer'
): SignedTokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return null;

  try {
    const expectedSig = b64uEncode(
      crypto.createHmac('sha256', getAuthSecret()).update(`${header}.${body}`).digest()
    );
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const parsed = JSON.parse(b64uDecode(body)) as SignedTokenPayload;
    if (parsed.aud !== expectedAud) return null;
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setAuthCookie(
  res: NextResponse,
  cookieName: string,
  token: string
): void {
  res.cookies.set({
    name: cookieName,
    value: token,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: TOKEN_TTL_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  });
}

export function clearAuthCookie(res: NextResponse, cookieName: string): void {
  res.cookies.set({
    name: cookieName,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export function getStaffFromRequest(req: NextRequest): StaffProfile | null {
  const token = req.cookies.get(STAFF_COOKIE_NAME)?.value;
  const payload = verifyAuthToken(token, 'staff');
  if (!payload) return null;

  const db = getDb();
  const row = toPlain<{
    staffId: string;
    userId: string;
    email: string;
    fullName: string;
    role: StaffRole;
    phone: string | null;
    isActive: number;
  }>(
    db
      .prepare(
        `SELECT s.id AS staffId, u.id AS userId, u.email, u.full_name AS fullName, s.role, s.phone,
                (u.is_active AND s.is_active) AS isActive
         FROM staff s
         JOIN users u ON u.id = s.user_id
         WHERE u.id = ? AND s.is_active = 1 AND u.is_active = 1
         LIMIT 1`
      )
      .get(payload.sub)
  );

  if (!row) return null;
  return {
    staffId: row.staffId,
    userId: row.userId,
    email: row.email,
    fullName: row.fullName,
    role: row.role,
    phone: row.phone,
    isActive: Boolean(row.isActive),
  };
}

export function requireStaffAuth(
  req: NextRequest,
  allowedRoles?: StaffRole[]
): { staff: StaffProfile } | { error: NextResponse } {
  const staff = getStaffFromRequest(req);
  if (!staff) {
    return {
      error: NextResponse.json({ error: 'Unauthorized: staff login required' }, { status: 401 }),
    };
  }
  if (allowedRoles && !allowedRoles.includes(staff.role)) {
    return {
      error: NextResponse.json({ error: 'Forbidden: insufficient permissions' }, { status: 403 }),
    };
  }
  return { staff };
}

export interface AuthenticatedCustomer {
  accountId: string;
  customerId: string;
  customerCode: string;
  fullName: string;
  mobileNumber: string;
}

export function getCustomerFromRequest(req: NextRequest): AuthenticatedCustomer | null {
  const token = req.cookies.get(CUSTOMER_COOKIE_NAME)?.value;
  const payload = verifyAuthToken(token, 'customer');
  if (!payload) return null;

  const db = getDb();
  const row = toPlain<AuthenticatedCustomer>(
    db
      .prepare(
        `SELECT ca.id AS accountId, c.id AS customerId, c.customer_code AS customerCode,
                c.full_name AS fullName, c.mobile_number AS mobileNumber
         FROM customer_accounts ca
         JOIN customers c ON c.id = ca.customer_id
         WHERE ca.id = ? AND c.id = ?
         LIMIT 1`
      )
      .get(payload.sub, payload.mobile ? payload.email || '' : '')
  );

  if (row) return row;

  // Lookup by account id directly
  const fallback = toPlain<AuthenticatedCustomer>(
    db
      .prepare(
        `SELECT ca.id AS accountId, c.id AS customerId, c.customer_code AS customerCode,
                c.full_name AS fullName, c.mobile_number AS mobileNumber
         FROM customer_accounts ca
         JOIN customers c ON c.id = ca.customer_id
         WHERE ca.id = ?
         LIMIT 1`
      )
      .get(payload.sub)
  );
  return fallback;
}

export function requireCustomerAuth(
  req: NextRequest
): { customer: AuthenticatedCustomer } | { error: NextResponse } {
  const customer = getCustomerFromRequest(req);
  if (!customer) {
    return {
      error: NextResponse.json({ error: 'Customer login required' }, { status: 401 }),
    };
  }
  return { customer };
}

export function logActivity(params: {
  staff: StaffProfile | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO activity_logs
     (id, actor_staff_id, actor_name, actor_role, action, entity_type, entity_id, summary, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `log_${crypto.randomUUID().slice(0, 12)}`,
    params.staff?.staffId ?? null,
    params.staff?.fullName ?? 'System',
    params.staff?.role ?? 'system',
    params.action,
    params.entityType,
    params.entityId ?? null,
    params.summary,
    params.metadata ? JSON.stringify(params.metadata) : null,
    params.createdAt ?? new Date().toISOString()
  );
}
