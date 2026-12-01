import type { DatabaseSync } from 'node:sqlite';
import { toPlain, toPlainAll } from './db';
import { z } from 'zod';

export const policyFields = {
  booking_grace_minutes: z.number().int().min(0).max(120).default(15),
  booking_max_shifts: z.number().int().min(0).max(20).default(1),
  booking_customer_shifts: z.boolean().default(false),
  booking_rescheduling_enabled: z.boolean().default(true),
  booking_slot_interval_minutes: z.number().int().min(5).max(120).default(30),
  booking_horizon_days: z.number().int().min(0).max(365).default(14),
  booking_open_hour: z.number().int().min(0).max(23).default(10),
  booking_close_hour: z.number().int().min(1).max(24).default(23),
  cancellation_cutoff_minutes: z.number().int().min(0).max(10080).default(30),
  loyalty_target_minutes: z.number().int().min(15).max(44640).default(420),
  loyalty_reward_minutes: z.number().int().min(1).max(1440).default(180),
  loyalty_regular_visits: z.number().int().min(1).max(10000).default(3),
  loyalty_regular_paid_minutes: z.number().int().min(1).max(44640).default(180),
  loyalty_vip_visits: z.number().int().min(1).max(10000).default(10),
  loyalty_vip_earned_minutes: z.number().int().min(1).max(100000).default(360),
};

export const policySchema = z.strictObject(policyFields).refine(
  (p) => p.booking_close_hour > p.booking_open_hour,
  'Closing hour must be later than opening hour'
);

export type Policies = z.infer<typeof policySchema>;
export const defaultPolicies = policySchema.parse({});

export function readPolicies(db: DatabaseSync): Policies {
  const values = { ...defaultPolicies };
  for (const row of toPlainAll<{ key: string; value: string }>(db.prepare('SELECT key, value FROM settings').all())) {
    const key = row.key as keyof Policies;
    if (!Object.hasOwn(policyFields, key)) continue;
    const raw = String(row.value);
    const parsed = policyFields[key].safeParse(
      typeof defaultPolicies[key] === 'boolean'
        ? (raw === 'true' ? true : raw === 'false' ? false : raw)
        : (raw.trim() ? Number(raw) : raw)
    );
    if (parsed.success) Object.assign(values, { [key]: parsed.data });
  }
  if (values.booking_open_hour >= values.booking_close_hour) {
    values.booking_open_hour = defaultPolicies.booking_open_hour;
    values.booking_close_hour = defaultPolicies.booking_close_hour;
  }
  return values;
}

export function readLoyaltyMonthPolicy(db: DatabaseSync, monthKey: string) {
  const snapshot = toPlain<{ target_minutes: number; reward_minutes: number }>(db.prepare(
    'SELECT target_minutes, reward_minutes FROM loyalty_month_policies WHERE month_key = ?'
  ).get(monthKey));
  if (snapshot) return { targetMinutes: Number(snapshot.target_minutes), rewardMinutes: Number(snapshot.reward_minutes) };
  const policy = readPolicies(db);
  return { targetMinutes: policy.loyalty_target_minutes, rewardMinutes: policy.loyalty_reward_minutes };
}
