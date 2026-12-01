import { NextRequest, NextResponse } from 'next/server';
import { requireStaffAuth, logActivity } from '@/lib/server/auth';
import { getDb, withTransaction } from '@/lib/server/db';
import { policyFields, policySchema, readPolicies } from '@/lib/server/policies';

export function GET(req: NextRequest) {
  const auth = requireStaffAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  return NextResponse.json({ policy: readPolicies(getDb()) });
}

export async function PUT(req: NextRequest) {
  const auth = requireStaffAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Object.keys(policyFields).some((key) => !Object.hasOwn(body, key))) {
    return NextResponse.json({ error: 'Submit all booking and loyalty policy fields' }, { status: 400 });
  }
  const result = policySchema.safeParse(body);
  if (!result.success) {
    return NextResponse.json({ error: result.error.issues.map((issue) => [issue.path.join('.'), issue.message].filter(Boolean).join(' ')).join('. ') }, { status: 400 });
  }
  withTransaction((db) => {
    const updatedAt = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    for (const [key, value] of Object.entries(result.data)) upsert.run(key, String(value), updatedAt);
    logActivity({
      staff: auth.staff, action: 'policies_updated', entityType: 'settings',
      summary: 'Updated booking and loyalty policies', createdAt: updatedAt,
    });
  });
  return NextResponse.json({ policy: result.data });
}
