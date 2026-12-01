'use client';

import * as React from 'react';
import Link from 'next/link';
import { Award, CalendarPlus, Clock, Gamepad2, Glasses, Gauge, Monitor } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LoyaltyHourBars } from '@/components/portal/loyalty-hour-bars';
import { useCustomerPortal } from '@/context/customer-portal-context';
import { apiFetch } from '@/lib/api-client';
import { formatHoursDecimal } from '@/lib/timer';
import { formatISTTime } from '@/lib/timezone';
import { formatINR } from '@/lib/utils';
import type { PortalStation } from '@/lib/types';

interface PortalStationsResponse {
  zoneName: string;
  zoneAddress: string;
  zonePhone: string;
  openHour: number;
  closeHour: number;
  loyalty: { targetMinutes: number; rewardMinutes: number };
  stations: PortalStation[];
}

export default function PortalHomePage() {
  const { customer } = useCustomerPortal();
  const [info, setInfo] = React.useState<PortalStationsResponse | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    apiFetch<PortalStationsResponse>('/api/portal/stations')
      .then(setInfo)
      .finally(() => setLoading(false));
  }, []);

  const targetMinutes = customer?.loyalty_target_minutes ?? info?.loyalty.targetMinutes;
  const rewardMinutes = customer?.loyalty_reward_minutes ?? info?.loyalty.rewardMinutes;
  const stations = info?.stations ?? [];
  const availableCount = stations.filter((s) => s.status === 'available').length;

  const stationIcon = (st: PortalStation) => {
    if (st.category_name.toLowerCase().includes('vr')) return Glasses;
    if (st.category_name.toLowerCase().includes('wheel')) return Gauge;
    if (st.category_name.toLowerCase().includes('pc')) return Monitor;
    return Gamepad2;
  };

  return (
    <div className="space-y-8">
      {/* Hero Banner */}
      <section className="rounded-2xl border border-[#1E2420]/10 bg-[#1B211E] text-[#F2EFE7] p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 font-mono text-xs text-[#7EC49E] tabular-nums">
              <span className="h-2 w-2 rounded-full bg-[#7EC49E]" />
              {availableCount} of {stations.length || 7} stations available
            </div>
            <h1 className="text-3xl sm:text-4xl font-medium tracking-[-0.02em] leading-tight">
              Book your next gaming session at {info?.zoneName || 'BookMyZone'}
            </h1>
            <p className="text-sm text-[#B4BCB5] leading-relaxed">
              Reserve PS5 bays, high-refresh PC gaming, force-feedback steering wheel sim racing,
              or room-scale VR headsets in real time — synced directly with our floor desk
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link href="/book/reserve">
                <Button size="lg">
                  <CalendarPlus className="h-4 w-4" strokeWidth={1.5} /> Book a station now
                </Button>
              </Link>
              {!customer ? (
                <Link href="/book/login">
                  <Button
                    size="lg"
                    variant="outline"
                    className="bg-[#262E2A] text-[#F2EFE7] border-[#F2EFE7]/15 hover:bg-[#313B36]"
                  >
                    Customer Login / Register
                  </Button>
                </Link>
              ) : (
                <Link href="/book/rewards">
                  <Button size="lg" variant="amber">
                    <Award className="h-4 w-4" strokeWidth={1.5} /> My Loyalty Rewards
                  </Button>
                </Link>
              )}
            </div>
          </div>

          {/* Loyalty Promo Box */}
          <div className="rounded-xl border border-[#F2EFE7]/10 bg-[#262E2A] p-5 lg:w-80 shrink-0 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[#D89B45]">
                <Award className="h-4 w-4" strokeWidth={1.5} /> Monthly loyalty reward
              </div>
              {customer && (
                <span className="font-mono text-xs text-[#7EC49E] tabular-nums">
                  {formatHoursDecimal(customer.current_month_paid_minutes)} / {formatHoursDecimal(customer.loyalty_target_minutes)}h
                </span>
              )}
            </div>
            {targetMinutes && rewardMinutes && (
              <p className="text-lg font-medium text-[#F2EFE7]">
                Play {formatHoursDecimal(targetMinutes)}h, get {formatHoursDecimal(rewardMinutes)}h free
              </p>
            )}
            {customer ? (
              <LoyaltyHourBars
                paidMinutes={customer.current_month_paid_minutes}
                targetMinutes={customer.loyalty_target_minutes}
                variant="dark"
              />
            ) : (
              <p className="text-xs text-[#B4BCB5] leading-relaxed">
                Earn free gameplay by playing during the same calendar month.
              </p>
            )}
            <div className="pt-1 text-xs font-mono text-[#8B958D]">
              Open daily: {info?.openHour ?? 10}:00 – {info?.closeHour ?? 23}:00 IST
            </div>
          </div>
        </div>
      </section>

      {/* Live Stations Grid */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
          <div>
            <h2 className="text-xl font-medium text-[#1E2420]">Available gaming stations</h2>
            <p className="text-xs text-[#525B55] mt-1">
              Live floor availability and transparent hourly pricing
            </p>
          </div>
          <Link href="/book/reserve" className="text-xs font-medium text-[#285943] hover:underline">
            Check time slot calendar →
          </Link>
        </div>

        {loading ? (
          <Card className="p-8 text-center text-xs text-[#707973]">Loading stations...</Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {stations.map((st) => {
              const Icon = stationIcon(st);
              const isMaint = st.status === 'maintenance' || st.status === 'disabled';
              const isOccupied = st.status === 'occupied';

              return (
                <Card key={st.id} className="p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-[10px] bg-[#EDE9DD] flex items-center justify-center shrink-0">
                          <Icon className="h-5 w-5 text-[#285943]" strokeWidth={1.5} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono text-[#707973]">{st.code}</div>
                          <h3 className="text-sm font-medium text-[#1E2420] truncate">{st.name}</h3>
                        </div>
                      </div>
                      <Badge
                        tone={isMaint ? 'grey' : isOccupied ? 'red' : 'green'}
                        className="capitalize shrink-0"
                      >
                        {st.status}
                      </Badge>
                    </div>

                    <div className="text-xs text-[#525B55]">
                      {st.equipment_model || st.category_name}
                    </div>

                    <div className="rounded-[8px] border border-[#1E2420]/8 bg-[#F5F2E9] p-3 flex items-center justify-between text-xs">
                      <div>
                        <div className="text-[#707973]">30 min / 1 hour</div>
                        <div className="font-mono font-medium text-[#1E2420] mt-0.5 tabular-nums">
                          {formatINR(st.rate_30min)} · {formatINR(st.rate_60min)}
                        </div>
                      </div>
                      {isOccupied && st.active_session_ends_at ? (
                        <div className="text-right">
                          <div className="text-[11px] text-[#707973]">Free around</div>
                          <div className="font-mono text-[#A74438]">
                            {formatISTTime(st.active_session_ends_at)}
                          </div>
                        </div>
                      ) : (
                        <Clock className="h-4 w-4 text-[#707973]" strokeWidth={1.5} />
                      )}
                    </div>
                  </div>

                  {isMaint ? (
                    <Button size="sm" variant="outline" disabled className="w-full">
                      Temporarily unavailable
                    </Button>
                  ) : (
                    <Link href={`/book/reserve?stationId=${encodeURIComponent(st.id)}`}>
                      <Button size="sm" className="w-full">
                        <CalendarPlus className="h-4 w-4" strokeWidth={1.5} />
                        Book {st.name}
                      </Button>
                    </Link>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
