import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { readPolicies } from '@/lib/server/policies';
import { getAvailableSlotsForStationDate, getBookingDateRange, isBookingDateInRange } from '@/lib/server/availability';
import { getISTDateKey } from '@/lib/timezone';

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const stationId = sp.get('stationId') || '';
  const dateKey = sp.get('date') || getISTDateKey();
  const durationMinutes = Number(sp.get('duration') || 60);

  if (!stationId) {
    return NextResponse.json({ error: 'stationId is required' }, { status: 400 });
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440) {
    return NextResponse.json({ error: 'Invalid booking duration' }, { status: 400 });
  }

  const db = getDb();
  const policy = readPolicies(db);
  const nowMs = Date.now();
  const range = getBookingDateRange(policy, nowMs);
  if (!isBookingDateInRange(dateKey, policy, nowMs)) {
    return NextResponse.json({ error: 'Date is outside the booking horizon', ...range }, { status: 400 });
  }
  if (!db.prepare('SELECT 1 FROM gaming_stations WHERE id = ?').get(stationId)) {
    return NextResponse.json({ error: 'Station not found' }, { status: 404 });
  }
  const slots = getAvailableSlotsForStationDate(db, { stationId, dateKey, durationMinutes, nowMs });
  return NextResponse.json({ dateKey, durationMinutes, slots, ...range });
}
