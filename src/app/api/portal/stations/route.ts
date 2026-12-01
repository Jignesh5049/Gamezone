import { NextResponse } from 'next/server';
import { readLoyaltyMonthPolicy, readPolicies } from '@/lib/server/policies';
import { getBookingDateRange } from '@/lib/server/availability';
import { getISTMonthKey } from '@/lib/timezone';
import { getDb } from '@/lib/server/db';
import { getAllSettings, listStationsWithDetails } from '@/lib/server/queries';
import { computeSessionMetrics } from '@/lib/timer';
import type { PortalStation } from '@/lib/types';

export async function GET() {
  const db = getDb();
  const stations = listStationsWithDetails(db);
  const settings = getAllSettings(db);
  const policy = readPolicies(db);
  const nowMs = Date.now();

  const portalStations: PortalStation[] = stations.map((st) => {
    let activeEndsAt: string | null = null;
    if (st.active_session) {
      const m = computeSessionMetrics(st.active_session, nowMs);
      activeEndsAt = m.estimatedEndAtIso;
    }

    return {
      id: st.id,
      name: st.name,
      code: st.code,
      status: st.status,
      category_name: st.category_name,
      equipment_model: st.equipment_model,
      rate_30min: st.effective_pricing?.rate_30min ?? 100,
      offer_discount_percent: st.effective_pricing?.offer_discount_percent ?? 0,
      rate_60min: st.effective_pricing?.rate_60min ?? 200,
      active_session_ends_at: activeEndsAt,
    };
  });

  return NextResponse.json({
    zoneName: settings.zone_name || 'BookMyZone',
    zoneAddress: settings.zone_address || '',
    zonePhone: settings.zone_phone || '',
    openHour: policy.booking_open_hour,
    closeHour: policy.booking_close_hour,
    cancellationCutoffMinutes: policy.cancellation_cutoff_minutes,
    ...getBookingDateRange(policy, nowMs),
    loyalty: readLoyaltyMonthPolicy(db, getISTMonthKey(nowMs)),
    stations: portalStations,
  });
}
