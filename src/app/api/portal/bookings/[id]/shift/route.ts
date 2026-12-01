import type { NextRequest } from 'next/server';
import { requireCustomerAuth } from '@/lib/server/auth';
import { handleBookingShift } from '@/lib/server/booking-shift-handler';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireCustomerAuth(req);
  if ('error' in auth) return auth.error;
  return handleBookingShift(req, (await ctx.params).id, { type: 'customer', id: auth.customer.customerId });
}

export const POST = GET;
