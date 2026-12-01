'use client';

import * as React from 'react';
import { use } from 'react';
import Link from 'next/link';
import { ArrowLeft, Award, Edit2, Gift, Phone, UserCheck } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { FieldLabel, Input, Textarea } from '@/components/ui/input';
import { useGameZone } from '@/context/gamezone-context';
import { apiFetch } from '@/lib/api-client';
import { formatMobileNumber } from '@/lib/phone';
import { formatHoursDecimal, formatMinutesReadable } from '@/lib/timer';
import { formatISTDateTime, formatISTMonthLabel } from '@/lib/timezone';
import { formatINR } from '@/lib/utils';
import type { CustomerDetailPayload } from '@/lib/types';

export default function CustomerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { data, openSessionDetailModal, notify, refresh } = useGameZone();

  const [detail, setDetail] = React.useState<CustomerDetailPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [tab, setTab] = React.useState<'sessions' | 'payments' | 'loyalty' | 'bookings'>('sessions');

  const [editOpen, setEditOpen] = React.useState(false);
  const [fullName, setFullName] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const loadDetail = React.useCallback(async () => {
    try {
      const res = await apiFetch<CustomerDetailPayload>(`/api/customers/${id}`);
      setDetail(res);
      setFullName(res.customer.full_name);
      setNotes(res.customer.notes || '');
    } catch {
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  React.useEffect(() => {
    let active = true;
    apiFetch<CustomerDetailPayload>(`/api/customers/${id}`)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        setFullName(res.customer.full_name);
        setNotes(res.customer.notes || '');
      })
      .catch(() => {
        if (active) setDetail(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, data.serverNow]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/api/customers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ fullName, notes: notes || null }),
      });
      notify('Customer profile updated', 'success');
      setEditOpen(false);
      await loadDetail();
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update customer', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-xs text-[#707973]">Loading customer profile...</div>;
  }

  if (!detail) {
    return (
      <div className="space-y-4">
        <Link href="/customers" className="inline-flex items-center gap-2 text-xs text-[#285943]">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.5} /> Back to Customers
        </Link>
        <Card className="p-8 text-center text-sm text-[#707973]">Customer profile not found</Card>
      </div>
    );
  }

  const c = detail.customer;
  const monthTarget = c.loyalty_target_minutes;
  const monthPct = Math.min(100, Math.round((c.current_month_paid_minutes / monthTarget) * 100));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/customers"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#285943] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} /> All customers
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
              {c.full_name}
            </h1>
            <Badge tone="charcoal" className="font-mono">
              {c.customer_code}
            </Badge>
            <Badge tone={c.remaining_free_minutes > 0 ? 'amber' : 'green'}>
              {c.loyalty_status}
            </Badge>
            {c.has_online_account && (
              <Badge tone="outline">
                <UserCheck className="h-3 w-3 text-[#285943]" strokeWidth={1.5} /> Online Portal Linked
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#525B55]">
            <span className="inline-flex items-center gap-1 font-mono">
              <Phone className="h-3.5 w-3.5 text-[#707973]" strokeWidth={1.5} />
              {formatMobileNumber(c.mobile_number)}
            </span>
            <span>First visit: {formatISTDateTime(c.first_visit_at)}</span>
            <span>Last visit: {formatISTDateTime(c.last_visit_at)}</span>
          </div>
        </div>

        <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
          <Edit2 className="h-4 w-4 text-[#707973]" strokeWidth={1.5} /> Edit profile
        </Button>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Total visits</div>
          <div className="font-mono text-2xl font-medium text-[#1E2420] mt-1 tabular-nums">
            {c.total_visits}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Gameplay hours</div>
          <div className="font-mono text-2xl font-medium text-[#1E2420] mt-1 tabular-nums">
            {formatHoursDecimal(c.total_gameplay_minutes)}h
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Total spent</div>
          <div className="font-mono text-2xl font-medium text-[#285943] mt-1 tabular-nums">
            {formatINR(c.total_amount_spent)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Free hours earned</div>
          <div className="font-mono text-2xl font-medium text-[#1E2420] mt-1 tabular-nums">
            {formatHoursDecimal(c.free_minutes_earned)}h
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Free hours used</div>
          <div className="font-mono text-2xl font-medium text-[#525B55] mt-1 tabular-nums">
            {formatHoursDecimal(c.free_minutes_used)}h
          </div>
        </Card>
        <Card className="p-4 border-[#B77922]/30 bg-[#B77922]/8">
          <div className="text-xs text-[#8E5B13]">Remaining free hours</div>
          <div className="font-mono text-2xl font-medium text-[#8E5B13] mt-1 tabular-nums">
            {formatMinutesReadable(c.remaining_free_minutes)}
          </div>
        </Card>
      </div>

      {/* Current Month Loyalty Progress Card */}
      <Card className="p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-medium text-[#1E2420]">
              <Award className="h-4 w-4 text-[#285943]" strokeWidth={1.5} />
              Current month loyalty progress ({formatISTMonthLabel(c.current_month_key)})
            </div>
            <p className="text-xs text-[#525B55] mt-1">
              {c.current_month_milestones > 0
                ? `Earned ${c.current_month_milestones} reward milestone(s) this month (${c.current_month_milestones * 3} free hours)`
                : `Play ${formatMinutesReadable(monthTarget)} in a month to earn ${formatMinutesReadable(c.loyalty_reward_minutes)} free`}
            </p>
          </div>
          <div className="font-mono text-lg font-medium text-[#285943] tabular-nums">
            {formatHoursDecimal(c.current_month_paid_minutes)} / {formatHoursDecimal(monthTarget)} hrs ({monthPct}%)
          </div>
        </div>
        <div className="mt-3 h-2 w-full rounded-full bg-[#1E2420]/10 overflow-hidden">
          <div
            className="h-full w-full origin-left bg-[#285943] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ transform: `scaleX(${monthPct / 100})` }}
          />
        </div>
        {c.notes && (
          <div className="mt-3 pt-3 border-t border-[#1E2420]/8 text-xs text-[#525B55]">
            Notes: {c.notes}
          </div>
        )}
      </Card>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'sessions', label: `Sessions (${detail.sessions.length})` },
            { id: 'payments', label: `Payments (${detail.payments.length})` },
            { id: 'loyalty', label: `Loyalty Rewards (${detail.rewards.length})` },
            { id: 'bookings', label: `Bookings (${detail.bookings.length})` },
          ] as const
        ).map((t) => (
          <button
            type="button"
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`h-8 rounded-[8px] px-3 text-xs font-medium cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-[#1E2420] text-[#F2EFE7]'
                : 'bg-[#FCFBF7] border border-[#1E2420]/10 text-[#525B55] hover:bg-[#EDE9DD]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'sessions' && (
        <Card className="overflow-hidden">
          <CardHeader title="Complete gameplay history" />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                <tr>
                  <th className="px-4 py-3 font-medium">Session</th>
                  <th className="px-4 py-3 font-medium">Station</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Players</th>
                  <th className="px-4 py-3 font-medium">Started (IST)</th>
                  <th className="px-4 py-3 font-medium">Duration</th>
                  <th className="px-4 py-3 font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2420]/8">
                {detail.sessions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[#707973]">
                      No sessions recorded yet
                    </td>
                  </tr>
                ) : (
                  detail.sessions.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => openSessionDetailModal(s.id)}
                      className="hover:bg-[#F5F2E9]/60 cursor-pointer"
                    >
                      <td className="px-4 py-3 font-mono font-medium text-[#285943]">
                        {s.session_code}
                      </td>
                      <td className="px-4 py-3">{s.station_name}</td>
                      <td className="px-4 py-3">
                        {s.session_type === 'free_reward' ? (
                          <Badge tone="amber">
                            <Gift className="h-3 w-3" strokeWidth={1.5} /> Free Reward
                          </Badge>
                        ) : (
                          <Badge tone="green">Paid</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono">{s.player_count || 1}P</td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {formatISTDateTime(s.started_at)}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {formatMinutesReadable(
                          s.session_type === 'free_reward'
                            ? s.free_minutes_redeemed || s.free_minutes_allocated
                            : s.billable_minutes || s.planned_duration_minutes || 0
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium tabular-nums">
                        {formatINR(s.final_amount)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            s.status === 'completed'
                              ? 'green'
                              : s.status === 'cancelled'
                                ? 'grey'
                                : 'amber'
                          }
                          className="capitalize"
                        >
                          {s.status}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'payments' && (
        <Card className="overflow-hidden">
          <CardHeader title="Payments history" />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                <tr>
                  <th className="px-4 py-3 font-medium">Receipt #</th>
                  <th className="px-4 py-3 font-medium">Session</th>
                  <th className="px-4 py-3 font-medium">Station</th>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium">Paid at (IST)</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2420]/8">
                {detail.payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#707973]">
                      No payments recorded yet
                    </td>
                  </tr>
                ) : (
                  detail.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-mono font-medium">{p.receipt_number}</td>
                      <td className="px-4 py-3 font-mono">{p.session_code}</td>
                      <td className="px-4 py-3">{p.station_name}</td>
                      <td className="px-4 py-3 uppercase font-mono">{p.method}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {formatISTDateTime(p.paid_at)}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-[#285943] text-right tabular-nums">
                        {formatINR(p.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'loyalty' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="overflow-hidden">
            <CardHeader title="Rewards earned" />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Month</th>
                    <th className="px-4 py-3 font-medium">Milestone</th>
                    <th className="px-4 py-3 font-medium">Awarded</th>
                    <th className="px-4 py-3 font-medium">Earned at (IST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2420]/8">
                  {detail.rewards.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-[#707973]">
                        No rewards earned yet
                      </td>
                    </tr>
                  ) : (
                    detail.rewards.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3 font-medium">
                          {formatISTMonthLabel(r.month_key)}
                        </td>
                        <td className="px-4 py-3 font-mono">
                          #{r.milestone_index} ({formatHoursDecimal(r.qualifying_minutes)}h paid)
                        </td>
                        <td className="px-4 py-3 font-mono font-medium text-[#285943]">
                          +{formatMinutesReadable(r.awarded_minutes)}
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
            <CardHeader title="Free hours redeemed" />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Session</th>
                    <th className="px-4 py-3 font-medium">Station</th>
                    <th className="px-4 py-3 font-medium">Redeemed</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2420]/8">
                  {detail.redemptions.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-[#707973]">
                        No redemptions yet
                      </td>
                    </tr>
                  ) : (
                    detail.redemptions.map((red) => (
                      <tr key={red.id}>
                        <td className="px-4 py-3 font-mono font-medium">{red.session_code}</td>
                        <td className="px-4 py-3">{red.station_name}</td>
                        <td className="px-4 py-3 font-mono">
                          {formatMinutesReadable(
                            red.status === 'reserved' ? red.reserved_minutes : red.redeemed_minutes
                          )}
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
      )}

      {tab === 'bookings' && (
        <Card className="overflow-hidden">
          <CardHeader title="Booking history" />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-[#525B55]">
                <tr>
                  <th className="px-4 py-3 font-medium">Booking ID</th>
                  <th className="px-4 py-3 font-medium">Station</th>
                  <th className="px-4 py-3 font-medium">Scheduled (IST)</th>
                  <th className="px-4 py-3 font-medium">Duration</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2420]/8">
                {detail.bookings.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#707973]">
                      No bookings found
                    </td>
                  </tr>
                ) : (
                  detail.bookings.map((b) => (
                    <tr key={b.id}>
                      <td className="px-4 py-3 font-mono font-medium">{b.booking_code}</td>
                      <td className="px-4 py-3">{b.station_name}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {formatISTDateTime(b.scheduled_start_at)}
                      </td>
                      <td className="px-4 py-3 font-mono">{b.duration_minutes}m</td>
                      <td className="px-4 py-3">
                        <Badge tone="outline" className="capitalize">
                          {b.status.replace('_', ' ')}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit customer profile">
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div>
            <FieldLabel>Full name</FieldLabel>
            <Input required value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div>
            <FieldLabel hint="Optional">Staff notes</FieldLabel>
            <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#1E2420]/8">
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving' : 'Save changes'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
