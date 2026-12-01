'use client';

import * as React from 'react';
import Link from 'next/link';
import { Award, Gift, LogIn } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LoyaltyHourBars } from '@/components/portal/loyalty-hour-bars';
import { useCustomerPortal } from '@/context/customer-portal-context';
import { apiFetch } from '@/lib/api-client';
import { formatHoursDecimal, formatMinutesReadable } from '@/lib/timer';
import { formatISTDateTime, formatISTMonthLabel } from '@/lib/timezone';
import type { PortalRewardsPayload } from '@/lib/types';

export default function PortalRewardsPage() {
  const { customer, loading: authLoading } = useCustomerPortal();
  const [rewardsData, setRewardsData] = React.useState<PortalRewardsPayload | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!customer) return;
    let active = true;
    apiFetch<PortalRewardsPayload>('/api/portal/rewards')
      .then((res) => {
        if (active) setRewardsData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [customer]);

  if (!authLoading && !customer) {
    return (
      <div className="mx-auto max-w-lg py-6">
        <Card className="p-8 text-center space-y-4">
          <LogIn className="h-8 w-8 mx-auto text-[#285943]" strokeWidth={1.5} />
          <h1 className="text-xl font-medium text-[#1E2420]">
            Sign in to view your Loyalty Rewards
          </h1>
          <p className="text-xs text-[#525B55]">
            Track your monthly gameplay and redeem earned rewards
          </p>
          <Link href="/book/login?next=/book/rewards">
            <Button size="lg">Customer Login / Register</Button>
          </Link>
        </Card>
      </div>
    );
  }

  if (loading || !rewardsData) {
    return <div className="p-6 text-xs text-[#707973]">Loading your rewards...</div>;
  }

  const paidHrs = formatHoursDecimal(rewardsData.monthlyPaidMinutes);
  const rewardHrs = formatHoursDecimal(rewardsData.rewardMinutes);
  const targetHrs = formatHoursDecimal(rewardsData.targetMinutes);
  const remainingHrs = formatHoursDecimal(rewardsData.minutesRemainingToNextReward);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
          My loyalty rewards
        </h1>
        <p className="text-sm text-[#525B55] mt-1">
          Play {targetHrs}h in a calendar month (IST) to earn {rewardHrs}h free on any station
        </p>
      </div>

      <Card className="p-4 border-[#285943]/20 bg-[#285943]/6">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-medium text-[#1E2420]">
            <Award className="h-4 w-4 text-[#285943] shrink-0" strokeWidth={1.5} />
            <span>
              Monthly Reset Rule: Paid gameplay progress resets on the 1st of every month
              (Asia/Kolkata). Earned &amp; unused free hours never expire.
            </span>
          </div>
          <Badge tone="green">{targetHrs}h paid earns {rewardHrs}h free</Badge>
        </div>
      </Card>

      {rewardsData.milestonesUnlockedThisMonth > 0 && (
        <div className="rounded-xl border border-[#D89B45]/50 bg-[#D89B45]/15 p-4 flex items-center gap-3 text-xs text-[#1E2420]">
          <Award className="h-5 w-5 text-[#8E5B13] shrink-0" strokeWidth={1.5} />
          <div>
            <div className="font-medium text-sm">
              You earned {rewardsData.milestonesUnlockedThisMonth * 3} free gameplay hours in{' '}
              {rewardsData.monthLabel}
            </div>
            <div className="text-[#525B55] mt-0.5">
              Earned free hours never expire across monthly resets — ask the desk staff to apply
              them on your next session
            </div>
          </div>
        </div>
      )}

      {/* Hero Progress & Balance Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Monthly Progress Card */}
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-xs font-medium text-[#707973]">
              Monthly reward progress ({rewardsData.monthLabel})
            </div>
            <Award className="h-5 w-5 text-[#285943]" strokeWidth={1.5} />
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="font-mono text-3xl font-medium text-[#1E2420] tabular-nums">
              {paidHrs} / {targetHrs} hrs
            </div>
            <Badge tone={rewardsData.progressPercent >= 100 ? 'green' : 'amber'}>
              {rewardsData.progressPercent}% completed
            </Badge>
          </div>

          <LoyaltyHourBars
            paidMinutes={rewardsData.monthlyPaidMinutes}
            targetMinutes={rewardsData.targetMinutes}
            variant="light"
          />

          <p className="text-xs text-[#525B55]">
            {rewardsData.milestonesUnlockedThisMonth > 0 && rewardsData.progressPercent === 100
              ? `Milestone completed. Play another ${targetHrs}h this month to earn ${rewardHrs}h free.`
              : `${remainingHrs}h remaining until your next reward of ${rewardHrs}h`}
          </p>
        </Card>

        {/* Free Gameplay Balance Card */}
        <Card className="p-6 bg-[#1B211E] text-[#F2EFE7] border-[#1B211E] flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-xs font-medium text-[#B4BCB5]">
              Free gameplay balance
            </div>
            <Gift className="h-5 w-5 text-[#D89B45]" strokeWidth={1.5} />
          </div>

          <div>
            <div className="font-mono text-4xl font-medium text-[#D89B45] tabular-nums">
              {formatMinutesReadable(rewardsData.availableFreeMinutes)} available
            </div>
            <p className="text-xs text-[#B4BCB5] mt-2">
              Redeem all at once, 1 hour at a time, 30 minutes at a time, or any remaining minutes
              on any available station
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[#F2EFE7]/10 text-xs">
            <div>
              <div className="text-[#8B958D]">Total rewards earned</div>
              <div className="font-mono text-base font-medium text-[#F2EFE7] mt-0.5">
                {formatHoursDecimal(rewardsData.totalEarnedMinutes)} hrs
              </div>
            </div>
            <div>
              <div className="text-[#8B958D]">Total rewards redeemed</div>
              <div className="font-mono text-base font-medium text-[#7EC49E] mt-0.5">
                {formatHoursDecimal(rewardsData.totalRedeemedMinutes)} hrs
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Reward & Redemption History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="overflow-hidden">
          <CardHeader title="Reward history" subtitle="3-hour free gameplay awards earned" />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                <tr>
                  <th className="px-4 py-3 font-medium">Month</th>
                  <th className="px-4 py-3 font-medium">Completed</th>
                  <th className="px-4 py-3 font-medium">Free Hours</th>
                  <th className="px-4 py-3 font-medium">Earned On (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2420]/8">
                {rewardsData.rewards.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-[#707973]">
                      Play {targetHrs}h in a month to earn your first {rewardHrs}h free
                    </td>
                  </tr>
                ) : (
                  rewardsData.rewards.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-medium">{formatISTMonthLabel(r.month_key)}</td>
                      <td className="px-4 py-3 font-mono">
                        {formatHoursDecimal(r.qualifying_minutes)}h
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-[#285943]">
                        +{formatHoursDecimal(r.awarded_minutes)}h
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {formatISTDateTime(r.earned_at)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Redemption history" subtitle="Free gameplay hours used" />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                <tr>
                  <th className="px-4 py-3 font-medium">Station</th>
                  <th className="px-4 py-3 font-medium">Free Time</th>
                  <th className="px-4 py-3 font-medium">Date (IST)</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2420]/8">
                {rewardsData.redemptions.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-[#707973]">
                      No free hours redeemed yet
                    </td>
                  </tr>
                ) : (
                  rewardsData.redemptions.map((red) => (
                    <tr key={red.id}>
                      <td className="px-4 py-3 font-medium">{red.station_name}</td>
                      <td className="px-4 py-3 font-mono">
                        {formatMinutesReadable(
                          red.status === 'reserved' ? red.reserved_minutes : red.redeemed_minutes
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {formatISTDateTime(red.redeemed_at)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={red.status === 'completed' ? 'green' : 'amber'}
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
    </div>
  );
}
