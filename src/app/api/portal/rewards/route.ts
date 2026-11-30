import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireCustomerAuth } from '@/lib/server/auth';
import { getCustomerDetail } from '@/lib/server/customers';
import { LOYALTY_REWARD_MINUTES, LOYALTY_TARGET_MINUTES } from '@/lib/server/loyalty';
import { formatISTMonthLabel, getISTMonthKey } from '@/lib/timezone';
import type { PortalRewardsPayload } from '@/lib/types';

export async function GET(req: NextRequest) {
  const auth = requireCustomerAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const detail = getCustomerDetail(db, auth.customer.customerId);
  if (!detail) {
    return NextResponse.json({ error: 'Customer profile not found' }, { status: 404 });
  }

  const monthKey = getISTMonthKey();
  const paidMins = detail.customer.current_month_paid_minutes;
  const completedBand = Math.floor(paidMins / LOYALTY_TARGET_MINUTES);
  const progressIntoCurrentTarget = paidMins % LOYALTY_TARGET_MINUTES;
  const isExactMilestone = completedBand > 0 && progressIntoCurrentTarget === 0;
  const progressPercent = isExactMilestone
    ? 100
    : Math.min(100, Math.floor((progressIntoCurrentTarget / LOYALTY_TARGET_MINUTES) * 100));
  const remainingToNext = isExactMilestone
    ? LOYALTY_TARGET_MINUTES
    : Math.max(0, LOYALTY_TARGET_MINUTES - progressIntoCurrentTarget);

  const payload: PortalRewardsPayload = {
    customer: detail.customer,
    targetMinutes: LOYALTY_TARGET_MINUTES,
    rewardMinutes: LOYALTY_REWARD_MINUTES,
    monthKey,
    monthLabel: formatISTMonthLabel(monthKey),
    monthlyPaidMinutes: paidMins,
    progressPercent: paidMins === 0 ? 0 : progressPercent,
    minutesRemainingToNextReward: paidMins === 0 ? LOYALTY_TARGET_MINUTES : remainingToNext,
    milestonesUnlockedThisMonth: detail.customer.current_month_milestones,
    availableFreeMinutes: detail.customer.remaining_free_minutes,
    totalEarnedMinutes: detail.customer.free_minutes_earned,
    totalRedeemedMinutes: detail.customer.free_minutes_used,
    rewards: detail.rewards,
    redemptions: detail.redemptions,
    monthlyProgress: detail.monthlyProgress,
  };

  return NextResponse.json(payload);
}
