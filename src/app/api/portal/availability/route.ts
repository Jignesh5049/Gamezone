import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { getAvailableSlotsForStationDate } from '@/lib/server/availability';
import { getISTDateKey } from '@/lib/timezone';

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const stationId = sp.get('stationId') || '';
  const dateKey = sp.get('date') || getISTDateKey();
  const durationMinutes = Number(sp.get('duration') || 60);

  if (!stationId) {
    return NextResponse.json({ error: 'stationId is required' }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  }

  const db = getDb();
  const slots = getAvailableSlotsForStationDate(db, {
    stationId,
    dateKey,
    durationMinutes: Math.max(30, Math.min(240, durationMinutes)),
  });

  return NextResponse.json({ dateKey, durationMinutes, slots });
}
