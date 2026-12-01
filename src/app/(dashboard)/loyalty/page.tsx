'use client';

import * as React from 'react';
import Link from 'next/link';
import { Award, CheckCircle2, Gift } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useGameZone } from '@/context/gamezone-context';
import { apiFetch } from '@/lib/api-client';
import { formatMobileNumber } from '@/lib/phone';
import { formatHoursDecimal, formatMinutesReadable } from '@/lib/timer';
import { formatISTDateTime, formatISTMonthLabel, getISTMonthKey } from '@/lib/timezone';
import type { LoyaltyDashboardPayload } from '@/lib/types';

export default function LoyaltyPage() {
  const { data } = useGameZone();
  const [monthKey, setMonthKey] = React.useState(() => getISTMonthKey());
  const [loyalty, setLoyalty] = React.useState<LoyaltyDashboardPayload | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let active = true;
    apiFetch<LoyaltyDashboardPayload>(`/api/loyalty?month=${encodeURIComponent(monthKey)}`)
      .then((res) => {
        if (active) setLoyalty(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [monthKey, data.serverNow]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
            Loyalty program
          </h1>
          <p className="text-sm text-[#525B55] mt-1">
            {loyalty && `Play ${formatMinutesReadable(loyalty.targetMinutes)} in a calendar month (IST) to earn ${formatMinutesReadable(loyalty.rewardMinutes)} free`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-[#707973]">Month (IST):</span>
          <Input
            type="month"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="w-44 h-9 text-xs font-mono"
          />
        </div>
      </div>

      {loading || !loyalty ? (
        <div className="p-6 text-xs text-[#707973]">Loading loyalty dashboard...</div>
      ) : (
        <>
          {/* 5 Summary KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <Card className="p-4">
              <div className="text-xs text-[#707973]">Total loyalty members</div>
              <div className="font-mono text-[26px] leading-none font-medium text-[#1E2420] mt-2 tabular-nums">
                {loyalty.summary.totalMembers}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#707973]">Earned rewards ({loyalty.monthLabel})</div>
              <div className="font-mono text-[26px] leading-none font-medium text-[#285943] mt-2 tabular-nums">
                {loyalty.summary.customersEarnedThisMonth}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#707973]">Total free hours issued</div>
              <div className="font-mono text-[26px] leading-none font-medium text-[#1E2420] mt-2 tabular-nums">
                {formatHoursDecimal(loyalty.summary.totalFreeMinutesIssued)}h
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#707973]">Total free hours redeemed</div>
              <div className="font-mono text-[26px] leading-none font-medium text-[#525B55] mt-2 tabular-nums">
                {formatHoursDecimal(loyalty.summary.totalFreeMinutesRedeemed)}h
              </div>
            </Card>
            <Card className="p-4 border-[#B77922]/30 bg-[#B77922]/8">
              <div className="text-xs text-[#8E5B13]">Total free hours remaining</div>
              <div className="font-mono text-[26px] leading-none font-medium text-[#8E5B13] mt-2 tabular-nums">
                {formatHoursDecimal(loyalty.summary.totalFreeMinutesRemaining)}h
              </div>
            </Card>
          </div>

          {loyalty.rewardHistory.some((r) => r.month_key === loyalty.monthKey) && (
            <div className="rounded-xl border border-[#D89B45]/45 bg-[#D89B45]/15 px-4 py-3 flex items-center gap-3 text-xs text-[#1E2420]">
              <Award className="h-4 w-4 text-[#8E5B13] shrink-0" strokeWidth={1.5} />
              <span>
                <strong>Monthly milestones in {loyalty.monthLabel}:</strong>{' '}
                {loyalty.summary.customersEarnedThisMonth} customer(s) earned 3+ free gameplay hours this month
              </span>
            </div>
          )}

          {/* Customer Loyalty Progress Table */}
          <Card className="overflow-hidden">
            <CardHeader
              title={`Customer loyalty progress (${loyalty.monthLabel})`}
              subtitle="Only completed and paid gameplay hours count toward the 7-hour monthly milestone"
            />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Customer</th>
                    <th className="px-4 py-3 font-medium">Mobile</th>
                    <th className="px-4 py-3 font-medium">Monthly Paid Hours</th>
                    <th className="px-4 py-3 font-medium">Progress</th>
                    <th className="px-4 py-3 font-medium">Free Hours Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2420]/8">
                  {loyalty.customerProgress.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#707973]">
                        No customers recorded yet
                      </td>
                    </tr>
                  ) : (
                    loyalty.customerProgress.map((row) => (
                      <tr key={row.customer_id} className="hover:bg-[#F5F2E9]/50">
                        <td className="px-4 py-3">
                          <Link
                            href={`/customers/${row.customer_id}`}
                            className="font-medium text-[#1E2420] hover:text-[#285943] hover:underline"
                          >
                            {row.full_name}
                          </Link>
                          <div className="font-mono text-[11px] text-[#707973]">
                            {row.customer_code}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[#525B55]">
                          {formatMobileNumber(row.mobile_number)}
                        </td>
                        <td className="px-4 py-3 font-mono font-medium tabular-nums">
                          {formatHoursDecimal(row.monthly_paid_minutes)} / 7
                          {row.milestones_awarded > 1 && (
                            <span className="ml-2 text-[11px] text-[#285943]">
                              ({row.milestones_awarded}x)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 min-w-[200px]">
                          <div className="flex items-center gap-3">
                            <div className="flex-1 h-2 rounded-full bg-[#1E2420]/10 overflow-hidden">
                              <div
                                className={`h-full w-full origin-left transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                  row.completed_this_month ? 'bg-[#285943]' : 'bg-[#D89B45]'
                                }`}
                                style={{ transform: `scaleX(${row.progress_percent / 100})` }}
                              />
                            </div>
                            {row.completed_this_month ? (
                              <Badge tone="green">
                                <CheckCircle2 className="h-3 w-3" strokeWidth={1.5} /> Completed
                              </Badge>
                            ) : (
                              <span className="font-mono text-[#525B55] tabular-nums w-10 text-right">
                                {row.progress_percent}%
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div className="flex items-center gap-1.5 font-medium text-[#1E2420]">
                            <Gift className="h-3.5 w-3.5 text-[#B77922]" strokeWidth={1.5} />
                            <span>{formatHoursDecimal(row.remaining_free_minutes)} hrs</span>
                          </div>
                          <div className="text-[11px] text-[#707973]">
                            Earned {formatHoursDecimal(row.free_minutes_earned_total)}h · Used{' '}
                            {formatHoursDecimal(row.free_minutes_used_total)}h
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Loyalty History Section */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Card className="overflow-hidden">
              <CardHeader
                title="Reward issuance history"
                subtitle="Every 7-hour monthly milestone award"
              />
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Customer</th>
                      <th className="px-4 py-3 font-medium">Earned Date</th>
                      <th className="px-4 py-3 font-medium">Month</th>
                      <th className="px-4 py-3 font-medium">Completed</th>
                      <th className="px-4 py-3 font-medium">Awarded</th>
                      <th className="px-4 py-3 font-medium">Redeemed / Rem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2420]/8">
                    {loyalty.rewardHistory.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-[#707973]">
                          No loyalty rewards issued yet
                        </td>
                      </tr>
                    ) : (
                      loyalty.rewardHistory.map((r) => (
                        <tr key={r.id}>
                          <td className="px-4 py-3">
                            <Link
                              href={`/customers/${r.customer_id}`}
                              className="font-medium text-[#285943] hover:underline"
                            >
                              {r.customer_name}
                            </Link>
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums">
                            {formatISTDateTime(r.earned_at)}
                          </td>
                          <td className="px-4 py-3">{formatISTMonthLabel(r.month_key)}</td>
                          <td className="px-4 py-3 font-mono">
                            {formatHoursDecimal(r.qualifying_minutes)}h
                          </td>
                          <td className="px-4 py-3 font-mono font-medium text-[#285943]">
                            +{formatHoursDecimal(r.awarded_minutes)}h
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#525B55]">
                            {formatHoursDecimal(r.customer_free_redeemed)}h /{' '}
                            {formatHoursDecimal(r.customer_free_remaining)}h
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card className="overflow-hidden">
              <CardHeader
                title="Free reward redemption log"
                subtitle="Free gameplay sessions do not count toward next rewards"
              />
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Customer</th>
                      <th className="px-4 py-3 font-medium">Session / Station</th>
                      <th className="px-4 py-3 font-medium">Redeemed</th>
                      <th className="px-4 py-3 font-medium">Date (IST)</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2420]/8">
                    {loyalty.redemptionHistory.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-[#707973]">
                          No free gameplay redemptions yet
                        </td>
                      </tr>
                    ) : (
                      loyalty.redemptionHistory.map((red) => (
                        <tr key={red.id}>
                          <td className="px-4 py-3 font-medium text-[#1E2420]">
                            {red.customer_name}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-mono">{red.session_code}</div>
                            <div className="text-[11px] text-[#707973]">{red.station_name}</div>
                          </td>
                          <td className="px-4 py-3 font-mono font-medium">
                            {formatMinutesReadable(
                              red.status === 'reserved'
                                ? red.reserved_minutes
                                : red.redeemed_minutes
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums">
                            {formatISTDateTime(red.redeemed_at)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge
                              tone={
                                red.status === 'completed'
                                  ? 'green'
                                  : red.status === 'reserved'
                                    ? 'amber'
                                    : 'grey'
                              }
                              className="capitalize"
                            >
                              {red.status}
                            </Badge>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
