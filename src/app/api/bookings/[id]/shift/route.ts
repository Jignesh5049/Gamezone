import type { NextRequest } from 'next/server';
import { requireStaffAuth } from '@/lib/server/auth';
import { handleBookingShift } from '@/lib/server/booking-shift-handler';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireStaffAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  return handleBookingShift(req, (await ctx.params).id, { type: 'admin', id: auth.staff.staffId });
}

export const POST = GET;
