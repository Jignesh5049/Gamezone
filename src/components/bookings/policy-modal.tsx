'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { apiFetch } from '@/lib/api-client';
import type { Policies } from '@/lib/server/policies';

const labels: Record<keyof Policies, string> = {
  booking_grace_minutes: 'Show-up grace (minutes)',
  booking_max_shifts: 'Maximum shifts per booking',
  booking_customer_shifts: 'Allow customers to shift their bookings',
  booking_rescheduling_enabled: 'Enable rescheduling',
  booking_slot_interval_minutes: 'Slot interval (minutes)',
  booking_horizon_days: 'Booking horizon (days after today)',
  booking_open_hour: 'Opening hour (IST, 0–23)',
  booking_close_hour: 'Closing hour (IST, 1–24)',
  cancellation_cutoff_minutes: 'Online cancellation cutoff (minutes)',
  loyalty_target_minutes: 'Paid minutes per loyalty milestone',
  loyalty_reward_minutes: 'Free minutes per loyalty milestone',
  loyalty_regular_visits: 'Visits for Regular status',
  loyalty_regular_paid_minutes: 'Monthly paid minutes for Regular status',
  loyalty_vip_visits: 'Visits for VIP status',
  loyalty_vip_earned_minutes: 'Earned free minutes for VIP status',
};

export function PolicyModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [policy, setPolicy] = React.useState<Policies>();
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    apiFetch<{ policy: Policies }>('/api/booking-policy', { signal: controller.signal })
      .then((response) => setPolicy(response.policy))
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, []);

  return (
    <Modal open title="Booking and loyalty policies" onClose={onClose} maxWidth="max-w-2xl">
      <form className="space-y-4 text-sm" onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setError('');
        try {
          await apiFetch('/api/booking-policy', { method: 'PUT', body: JSON.stringify(policy) });
          onSaved();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not save policies');
        } finally {
          setSaving(false);
        }
      }}>
        {policy && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {(Object.keys(labels) as (keyof Policies)[]).map((key) => (
                typeof policy[key] === 'boolean' ? (
                  <label key={key} className="flex items-center gap-2">
                    <input type="checkbox" checked={policy[key]} disabled={saving}
                      onChange={(event) => setPolicy({ ...policy, [key]: event.target.checked })} />
                    {labels[key]}
                  </label>
                ) : (
                  <label key={key}>
                    {labels[key]}
                    <Input required type="number" step={1} value={Number.isNaN(policy[key]) ? '' : Number(policy[key])} disabled={saving}
                      onChange={(event) => setPolicy({ ...policy, [key]: event.target.valueAsNumber })} />
                  </label>
                )
              ))}
            </div>
            <p className="text-xs text-[#525B55]">Loyalty milestone changes apply to months where nobody has earned progress yet.</p>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save policies'}</Button>
          </>
        )}
        {!policy && !error && <p>Loading policies…</p>}
        {error && <p role="alert" className="text-[#A74438]">{error}</p>}
      </form>
    </Modal>
  );
}
