'use client';

import * as React from 'react';
import Link from 'next/link';
import { Ban, Banknote, FileText, Gift } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { FieldLabel, Input, Select } from '@/components/ui/input';
import { useGameZone } from '@/context/gamezone-context';
import { apiFetch } from '@/lib/api-client';
import { formatISTDateTime } from '@/lib/timezone';
import { formatDurationHMS, formatMinutesReadable } from '@/lib/timer';
import { formatINR, sanitizeNumberInput } from '@/lib/utils';
import type {
  LiveTimerMetrics,
  LoyaltyRewardRecord,
  PaymentMethod,
  PaymentRecord,
  ReceiptData,
  RentalCalculation,
  SessionEventRecord,
  SessionRecord,
} from '@/lib/types';

interface SessionDetailResponse {
  session: SessionRecord;
  events: SessionEventRecord[];
  payments: PaymentRecord[];
  metrics: LiveTimerMetrics;
  calculation: RentalCalculation;
}

export function SessionDetailModal() {
  const { detailSessionId, closeSessionDetailModal } = useGameZone();
  if (!detailSessionId) return null;

  return (
    <SessionDetailModalBody
      key={detailSessionId}
      sessionId={detailSessionId}
      onClose={closeSessionDetailModal}
    />
  );
}

function SessionDetailModalBody({
  sessionId,
  onClose,
}: {
  sessionId: string;
  onClose: () => void;
}) {
  const { data, openReceiptModal, refresh, notify, celebrateRewards } = useGameZone();
  const [detail, setDetail] = React.useState<SessionDetailResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [notes, setNotes] = React.useState('');
  const [cancelReason, setCancelReason] = React.useState('');
  const [showCancelBox, setShowCancelBox] = React.useState(false);
  const [settleAmountStr, setSettleAmountStr] = React.useState('');
  const [settleMethod, setSettleMethod] = React.useState<PaymentMethod>('upi');

  const loadDetail = React.useCallback(async () => {
    try {
      const res = await apiFetch<SessionDetailResponse>(`/api/sessions/${sessionId}`);
      setDetail(res);
      setNotes(res.session.notes || '');
      const bal = Math.max(0, res.session.final_amount - res.session.paid_amount);
      setSettleAmountStr(bal > 0 ? String(bal) : '');
    } catch {
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  React.useEffect(() => {
    let active = true;
    apiFetch<SessionDetailResponse>(`/api/sessions/${sessionId}`)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        setNotes(res.session.notes || '');
        const bal = Math.max(0, res.session.final_amount - res.session.paid_amount);
        setSettleAmountStr(bal > 0 ? String(bal) : '');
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
  }, [sessionId]);

  const handleSaveDetails = async () => {
    if (!detail) return;
    try {
      await apiFetch(`/api/sessions/${detail.session.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'notes', notes }),
      });
      notify('Session notes updated', 'success');
      await loadDetail();
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update notes', 'error');
    }
  };

  const handleCancelSession = async () => {
    if (!detail || !cancelReason.trim()) {
      notify('Enter a cancellation reason', 'error');
      return;
    }
    try {
      await apiFetch(`/api/sessions/${detail.session.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'cancel', cancelReason }),
      });
      notify('Session cancelled and station freed', 'info');
      onClose();
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel session', 'error');
    }
  };

  const settleAmount = Number(settleAmountStr) || 0;

  const handleSettlePayment = async () => {
    if (!detail || settleAmount <= 0) return;
    try {
      const res = await apiFetch<{
        ok: boolean;
        receipt: ReceiptData;
        unlockedRewards: LoyaltyRewardRecord[];
      }>(`/api/sessions/${detail.session.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ amount: settleAmount, method: settleMethod }),
      });
      notify(`Recorded ₹${settleAmount} payment`, 'success');
      if (res.unlockedRewards && res.unlockedRewards.length > 0) {
        celebrateRewards(res.unlockedRewards, detail.session.customer_name);
      }
      await loadDetail();
      await refresh();
      if (res.receipt) openReceiptModal(res.receipt);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Payment failed', 'error');
    }
  };

  const balance = detail
    ? Math.max(0, detail.session.final_amount - detail.session.paid_amount)
    : 0;

  return (
    <Modal
      open
      onClose={onClose}
      title={detail ? `Session ${detail.session.session_code}` : 'Session Details'}
      subtitle={
        detail
          ? `${detail.session.station_name} • ${detail.session.category_name}`
          : undefined
      }
      maxWidth="max-w-2xl"
    >
      {loading ? (
        <div className="py-8 text-center text-xs text-[#707973]">Loading session details...</div>
      ) : !detail ? (
        <div className="py-8 text-center text-sm text-[#707973]">Session not found</div>
      ) : (
        <div className="space-y-4 text-xs">
          {/* Customer & Type Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#1E2420]/10 bg-white px-4 py-3">
            <div>
              <div className="text-[#707973]">Customer</div>
              <div className="font-medium text-[#1E2420] mt-0.5">
                {detail.session.customer_id ? (
                  <Link
                    href={`/customers/${detail.session.customer_id}`}
                    onClick={onClose}
                    className="text-[#285943] hover:underline"
                  >
                    {detail.session.customer_name}
                  </Link>
                ) : (
                  detail.session.customer_name || 'Walk-in'
                )}{' '}
                {detail.session.customer_mobile && (
                  <span className="font-mono text-[#707973] ml-1">
                    ({detail.session.customer_mobile})
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone="outline">
                {detail.session.player_count || 1}{' '}
                {(detail.session.player_count || 1) === 1 ? 'Player' : 'Players'}
              </Badge>
              {detail.session.session_type === 'free_reward' ? (
                <Badge tone="amber">
                  <Gift className="h-3 w-3" /> Free Loyalty Reward
                </Badge>
              ) : (
                <Badge tone="green">Paid Session</Badge>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9] p-3">
              <div className="text-xs text-[#707973]">Status</div>
              <Badge
                tone={
                  detail.session.status === 'active'
                    ? 'red'
                    : detail.session.status === 'paused'
                      ? 'amber'
                      : detail.session.status === 'completed'
                        ? 'green'
                        : 'grey'
                }
                className="mt-1 capitalize"
              >
                {detail.session.status}
              </Badge>
            </div>
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9] p-3">
              <div className="text-xs text-[#707973]">Playing time</div>
              <div className="font-mono font-medium text-sm tabular-nums mt-1">
                {formatDurationHMS(detail.metrics.billableElapsedSeconds)}
              </div>
            </div>
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9] p-3">
              <div className="text-xs text-[#707973]">Billable</div>
              <div className="font-mono font-medium text-sm tabular-nums mt-1">
                {detail.session.status === 'completed'
                  ? formatMinutesReadable(detail.session.billable_minutes)
                  : formatMinutesReadable(detail.calculation.billableMinutes)}
              </div>
            </div>
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9] p-3">
              <div className="text-xs text-[#707973]">Amount / paid</div>
              <div className="font-mono font-medium text-sm tabular-nums mt-1">
                {formatINR(detail.session.final_amount)} /{' '}
                <span className="text-[#285943]">{formatINR(detail.session.paid_amount)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-[8px] border border-[#1E2420]/10 bg-white p-4 space-y-3">
            <div className="font-medium text-[#1E2420]">Session notes</div>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add a note"
            />
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={handleSaveDetails}>
                Save notes
              </Button>
            </div>
          </div>

          {detail.payments.length > 0 && (
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-white p-4 space-y-2">
              <div className="font-medium text-[#1E2420]">Payments recorded</div>
              <div className="space-y-1.5">
                {detail.payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-[6px] bg-[#F5F2E9] px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge tone="green" className="uppercase font-mono">
                        {p.method}
                      </Badge>
                      <span className="font-mono text-[11px] text-[#707973] truncate">
                        {p.receipt_number}
                        {p.reference_note ? ` · ${p.reference_note}` : ''}
                      </span>
                    </div>
                    <span className="font-mono font-medium text-[#285943] tabular-nums shrink-0">
                      {formatINR(p.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {detail.session.status === 'completed' && balance > 0 && (
            <div className="rounded-[8px] border border-[#B77922]/30 bg-[#B77922]/10 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#8E5B13]">
                  Pending balance: {formatINR(balance)}
                </span>
                <Badge tone="amber" className="capitalize">
                  {detail.session.payment_status}
                </Badge>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="w-32">
                  <FieldLabel>Amount (₹)</FieldLabel>
                  <Input
                    type="number"
                    min={1}
                    max={balance}
                    placeholder={String(balance)}
                    value={settleAmountStr}
                    onChange={(e) => setSettleAmountStr(sanitizeNumberInput(e.target.value))}
                  />
                </div>
                <div className="w-32">
                  <FieldLabel>Method</FieldLabel>
                  <Select
                    value={settleMethod}
                    onChange={(e) => setSettleMethod(e.target.value as PaymentMethod)}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                  </Select>
                </div>
                <Button size="sm" onClick={handleSettlePayment}>
                  <Banknote className="h-4 w-4" strokeWidth={1.5} />
                  Collect payment
                </Button>
              </div>
            </div>
          )}

          <div>
            <div className="font-medium text-[#1E2420] mb-2">Session audit timeline</div>
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-white divide-y divide-[#1E2420]/8 max-h-40 overflow-y-auto">
              {detail.events.length === 0 ? (
                <div className="p-3 text-[#707973]">
                  Started at {formatISTDateTime(detail.session.started_at)}
                </div>
              ) : (
                detail.events.map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between px-3 py-2">
                    <div>
                      <span className="font-medium text-xs text-[#285943] capitalize mr-2">
                        {ev.event_type.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[#525B55]">by {ev.actor_name || 'Owner'}</span>
                    </div>
                    <span className="font-mono text-xs text-[#707973] tabular-nums">
                      {formatISTDateTime(ev.created_at)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {(detail.session.status === 'active' || detail.session.status === 'paused') && (
            <div className="pt-3 border-t border-[#1E2420]/8">
              {!showCancelBox ? (
                <button
                  type="button"
                  onClick={() => setShowCancelBox(true)}
                  className="inline-flex items-center gap-2 text-xs font-medium text-[#C65D50] hover:underline cursor-pointer"
                >
                  <Ban className="h-4 w-4" strokeWidth={1.5} /> Cancel this session with reason
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <Input
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Reason for cancellation"
                  />
                  <Button size="sm" variant="danger" onClick={handleCancelSession}>
                    Confirm cancel
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-[#1E2420]/8">
            {detail.payments.length > 0 ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onClose();
                  openReceiptModal({
                    zoneName: data.settings.zone_name || 'BookMyZone',
                    zoneAddress: data.settings.zone_address || '',
                    zonePhone: data.settings.zone_phone || '',
                    receiptNumber:
                      detail.payments[detail.payments.length - 1].receipt_number,
                    issuedAt: detail.payments[detail.payments.length - 1].paid_at,
                    session: detail.session,
                    payments: detail.payments,
                  });
                }}
              >
                <FileText className="h-4 w-4" strokeWidth={1.5} />
                View receipt
              </Button>
            ) : (
              <div />
            )}
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
