import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from './db';
import { confirmBookingShift, searchBookingShifts, type ShiftActor } from './booking-shifts';

const shiftInput = z.strictObject({
  stationId: z.string().min(1),
  startAt: z.iso.datetime({ offset: true }),
  expectedStartAt: z.string().min(1),
  expectedStationId: z.string().min(1),
  expectedShiftCount: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(500),
});

export async function handleBookingShift(req: NextRequest, bookingId: string, actor: ShiftActor) {
  const query = req.nextUrl.searchParams;
  const input = req.method === 'POST' ? shiftInput.safeParse(await req.json().catch(() => null)) : null;
  if (input && !input.success) return NextResponse.json({ error: 'Valid shift time, station, booking version and reason are required' }, { status: 400 });
  const result = input
    ? confirmBookingShift(bookingId, actor, input.data)
    : searchBookingShifts(getDb(), bookingId, actor, query.get('date') ?? undefined, query.get('stationId') ?? undefined);

  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
