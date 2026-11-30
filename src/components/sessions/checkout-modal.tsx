'use client';

import * as React from 'react';
import { Banknote, Gift, Smartphone } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { FieldLabel, Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useGameZone } from '@/context/gamezone-context';
import { apiFetch } from '@/lib/api-client';
import { formatDurationHMS, formatMinutesReadable } from '@/lib/timer';
import { formatISTDateTime } from '@/lib/timezone';
import { formatINR, sanitizeNumberInput } from '@/lib/utils';
import type {
  CheckoutPreview,
  LoyaltyRewardRecord,
  PaymentMethod,
  ReceiptData,
  SessionRecord,
} from '@/lib/types';

export function CheckoutModal() {
  const { checkoutSessionId, closeCheckoutModal } = useGameZone();
  if (!checkoutSessionId) return null;

  return (
    <CheckoutModalBody
      key={checkoutSessionId}
      sessionId={checkoutSessionId}
      onClose={closeCheckoutModal}
    />
  );
}

function CheckoutModalBody({
  sessionId,
  onClose,
}: {
  sessionId: string;
  onClose: () => void;
}) {
  const { openReceiptModal, refresh, notify, celebrateRewards } = useGameZone();

  const [preview, setPreview] = React.useState<CheckoutPreview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [additionalChargesStr, setAdditionalChargesStr] = React.useState('');
  const [discountAmountStr, setDiscountAmountStr] = React.useState('');
  const [discountReason, setDiscountReason] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>('cash');
  const [paymentMode, setPaymentMode] = React.useState<'full' | 'split' | 'unpaid'>('full');
  const [cashSplitStr, setCashSplitStr] = React.useState('');
  const [upiSplitStr, setUpiSplitStr] = React.useState('');
  const [referenceNote, setReferenceNote] = React.useState('');
  const [redeemedFreeMinutesStr, setRedeemedFreeMinutesStr] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    apiFetch<{ preview: CheckoutPreview }>(`/api/sessions/${sessionId}/checkout`)
      .then((res) => {
        if (!active) return;
        setPreview(res.preview);
        const base = res.preview.calculation.baseAmount ?? 0;
        const half = Math.floor(base / 2);
        setCashSplitStr(half > 0 ? String(half) : '');
        setUpiSplitStr(base - half > 0 ? String(base - half) : '');
        if (res.preview.session.session_type === 'free_reward') {
          const alloc = res.preview.session.free_minutes_allocated || 60;
          const elapsedMins =
            res.preview.metrics.billableElapsedSeconds >= 60
              ? Math.min(alloc, Math.max(1, Math.ceil(res.preview.metrics.billableElapsedSeconds / 60)))
              : alloc;
          setRedeemedFreeMinutesStr(String(elapsedMins));
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load checkout preview');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

  const isFreeReward = preview?.session.session_type === 'free_reward';
  const baseAmount = isFreeReward ? 0 : (preview?.calculation.baseAmount ?? 0);
  const additionalCharges = Math.max(0, Number(additionalChargesStr) || 0);
  const discountAmount = Math.max(0, Number(discountAmountStr) || 0);
  const redeemedFreeMinutes = Math.min(
    preview?.session.free_minutes_allocated || 180,
    Math.max(1, Number(redeemedFreeMinutesStr) || 1)
  );
  const finalPayable = Math.max(
    0,
    Math.round(baseAmount + additionalCharges - discountAmount)
  );
  const cleanCashSplit = Math.max(0, Math.round(Number(cashSplitStr) || 0));
  const cleanUpiSplit = Math.max(0, Math.round(Number(upiSplitStr) || 0));
  const splitTotal = cleanCashSplit + cleanUpiSplit;
  const splitInvalid = paymentMode === 'split' && finalPayable > 0 && (splitTotal <= 0 || splitTotal > finalPayable);

  const paidAmount =
    finalPayable === 0
      ? 0
      : paymentMode === 'full'
        ? finalPayable
        : paymentMode === 'split'
          ? Math.min(finalPayable, splitTotal)
          : 0;

  const syncSplitToPayable = (nextPayable: number, preferredCash: number) => {
    const clampedCash = Math.min(nextPayable, Math.max(0, preferredCash));
    setCashSplitStr(clampedCash > 0 ? String(clampedCash) : '0');
    setUpiSplitStr(String(Math.max(0, nextPayable - clampedCash)));
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview) return;
    if (splitInvalid) {
      setError(
        splitTotal > finalPayable
          ? `Split total (${formatINR(splitTotal)}) exceeds final payable (${formatINR(finalPayable)})`
          : 'Enter Cash and/or UPI amount to collect'
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const splitPaymentsPayload =
        paymentMode === 'split' && finalPayable > 0
          ? [
              ...(cleanCashSplit > 0 ? [{ method: 'cash' as const, amount: cleanCashSplit }] : []),
              ...(cleanUpiSplit > 0
                ? [
                    {
                      method: 'upi' as const,
                      amount: cleanUpiSplit,
                      referenceNote: referenceNote.trim() || null,
                    },
                  ]
                : []),
            ]
          : undefined;

      const res = await apiFetch<{
        ok: boolean;
        session: SessionRecord;
        receipt: ReceiptData | null;
        unlockedRewards: LoyaltyRewardRecord[];
      }>(`/api/sessions/${sessionId}/checkout`, {
        method: 'POST',
        body: JSON.stringify({
          additionalCharges: Number(additionalCharges) || 0,
          discountAmount: Number(discountAmount) || 0,
          discountReason: discountReason.trim() || null,
          paymentMethod,
          paidAmount,
          referenceNote: referenceNote.trim() || null,
          redeemedFreeMinutes: isFreeReward ? redeemedFreeMinutes : undefined,
          ...(splitPaymentsPayload ? { payments: splitPaymentsPayload } : {}),
        }),
      });

      notify(
        isFreeReward
          ? `Ended FREE reward session on ${preview.session.station_name} (${redeemedFreeMinutes}m deducted)`
          : `Ended ${preview.session.station_name} • ${
              paidAmount >= finalPayable
                ? `Paid ${formatINR(paidAmount)}`
                : `Pending ${formatINR(finalPayable - paidAmount)}`
            }`,
        'success'
      );

      if (res.unlockedRewards && res.unlockedRewards.length > 0) {
        celebrateRewards(res.unlockedRewards, preview.session.customer_name);
      }

      onClose();
      await refresh();
      if (res.receipt) {
        openReceiptModal(res.receipt);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isFreeReward ? 'End Free Reward Session' : 'End Session & Checkout'}
      subtitle={
        preview
          ? `${preview.session.station_name} • ${preview.session.session_code}`
          : 'Session checkout'
      }
      maxWidth="max-w-xl"
    >
      {loading ? (
        <div className="py-8 text-center text-xs text-[#707973]">Loading checkout summary...</div>
      ) : preview ? (
        <form onSubmit={handleCheckout} className="space-y-4">
          <div className="rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9] p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#707973]">Customer</span>
              <span className="font-medium text-[#1E2420]">
                {preview.session.customer_name || 'Walk-in'}{' '}
                {preview.session.customer_mobile ? `(${preview.session.customer_mobile})` : ''} ·{' '}
                {preview.session.player_count || 1}{' '}
                {(preview.session.player_count || 1) === 1 ? 'Player' : 'Players'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#707973]">Station &amp; type</span>
              <div className="flex items-center gap-2">
                <span className="font-medium text-[#1E2420]">
                  {preview.session.station_name}
                </span>
                {isFreeReward ? (
                  <Badge tone="amber">
                    <Gift className="h-3 w-3" /> Free Reward
                  </Badge>
                ) : (
                  <Badge tone="green">Paid Session</Badge>
                )}
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#707973]">Start to end (IST)</span>
              <span className="font-mono text-xs text-[#1E2420] tabular-nums">
                {formatISTDateTime(preview.session.started_at)} →{' '}
                {formatISTDateTime(preview.serverNow)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3 pt-2 border-t border-[#1E2420]/10">
              <div>
                <div className="text-xs text-[#707973]">Total playing</div>
                <div className="font-mono font-medium text-[#1E2420] tabular-nums mt-0.5">
                  {formatDurationHMS(preview.metrics.billableElapsedSeconds)}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#707973]">Paused</div>
                <div className="font-mono font-medium text-[#8E5B13] tabular-nums mt-0.5">
                  {formatDurationHMS(preview.metrics.totalPausedSeconds)}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#707973]">
                  {isFreeReward ? 'Reserved free time' : 'Billable time'}
                </div>
                <div className="font-mono font-medium text-[#285943] tabular-nums mt-0.5">
                  {isFreeReward
                    ? formatMinutesReadable(preview.session.free_minutes_allocated)
                    : formatMinutesReadable(preview.calculation.billableMinutes)}
                </div>
              </div>
            </div>
          </div>

          {isFreeReward && (
            <div className="rounded-[8px] border border-[#B77922]/35 bg-[#B77922]/10 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#1E2420]">
                  Free loyalty minutes to deduct
                </span>
                <span className="font-mono text-[#8E5B13]">
                  Max {preview.session.free_minutes_allocated}m reserved
                </span>
              </div>
              <div className="flex items-center gap-3">
                <Input
                  type="number"
                  min={1}
                  max={preview.session.free_minutes_allocated || 180}
                  placeholder="1"
                  value={redeemedFreeMinutesStr}
                  onChange={(e) => {
                    const cleaned = sanitizeNumberInput(e.target.value);
                    if (cleaned === '') {
                      setRedeemedFreeMinutesStr('');
                    } else {
                      const clamped = Math.min(
                        preview.session.free_minutes_allocated || 180,
                        Math.max(0, Number(cleaned) || 0)
                      );
                      setRedeemedFreeMinutesStr(String(clamped));
                    }
                  }}
                  className="w-32"
                />
                <span className="text-[#525B55]">
                  ({formatMinutesReadable(redeemedFreeMinutes)}) · Unused reserved minutes are automatically restored
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-white p-3">
              <div className="text-xs text-[#707973]">Base rental</div>
              <div className="font-mono text-base font-medium text-[#1E2420] tabular-nums mt-1">
                {formatINR(baseAmount)}
              </div>
              {isFreeReward ? (
                <Badge tone="amber" className="mt-1">
                  Loyalty Free
                </Badge>
              ) : (
                preview.calculation.overtimeMinutes > 0 && (
                  <Badge tone="red" className="mt-1">
                    +{preview.calculation.overtimeMinutes}m overtime
                  </Badge>
                )
              )}
            </div>

            <div>
              <FieldLabel htmlFor="add-charges">Additional charges (₹)</FieldLabel>
              <Input
                id="add-charges"
                type="number"
                min={0}
                value={additionalChargesStr}
                onChange={(e) => {
                  const cleaned = sanitizeNumberInput(e.target.value);
                  setAdditionalChargesStr(cleaned);
                  if (paymentMode === 'split') {
                    const nextExtra = Math.max(0, Number(cleaned) || 0);
                    const nextPayable = Math.max(0, Math.round(baseAmount + nextExtra - discountAmount));
                    syncSplitToPayable(nextPayable, cleanCashSplit);
                  }
                }}
                placeholder="0 (Snacks/drinks)"
              />
            </div>

            <div>
              <FieldLabel htmlFor="disc-amount">Discount (₹)</FieldLabel>
              <Input
                id="disc-amount"
                type="number"
                min={0}
                max={baseAmount + additionalCharges}
                placeholder="0"
                value={discountAmountStr}
                onChange={(e) => {
                  const cleaned = sanitizeNumberInput(e.target.value);
                  setDiscountAmountStr(cleaned);
                  if (paymentMode === 'split') {
                    const nextDisc = Math.max(0, Number(cleaned) || 0);
                    const nextPayable = Math.max(0, Math.round(baseAmount + additionalCharges - nextDisc));
                    syncSplitToPayable(nextPayable, cleanCashSplit);
                  }
                }}
              />
            </div>
          </div>

          {discountAmount > 0 && (
            <div className="rounded-[8px] border border-[#B77922]/30 bg-[#B77922]/10 p-3">
              <FieldLabel htmlFor="disc-reason" hint="Optional">
                Discount reason
              </FieldLabel>
              <Input
                id="disc-reason"
                value={discountReason}
                onChange={(e) => setDiscountReason(e.target.value)}
                placeholder="Promo or goodwill"
              />
            </div>
          )}

          <div className="flex items-center justify-between rounded-[8px] bg-[#1E2420] text-[#F2EFE7] px-4 py-3">
            <span className="text-xs font-medium text-[#B4BCB5]">
              Final amount payable
            </span>
            <span className="font-mono text-2xl font-medium tabular-nums">
              {formatINR(finalPayable)}
            </span>
          </div>

          {finalPayable > 0 && (
            <div className="space-y-3">
              <div className="space-y-2">
                <FieldLabel>Payment mode</FieldLabel>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'full', label: 'Full' },
                      { id: 'split', label: 'Split (Cash + UPI)' },
                      { id: 'unpaid', label: 'Unpaid' },
                    ] as const
                  ).map((m) => (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => {
                        setPaymentMode(m.id);
                        setError(null);
                        if (m.id === 'split') {
                          const half = Math.floor(finalPayable / 2);
                          setCashSplitStr(String(half));
                          setUpiSplitStr(String(Math.max(0, finalPayable - half)));
                        }
                      }}
                      className={`h-8 rounded-[8px] border px-2.5 text-xs font-medium cursor-pointer transition-colors duration-150 ${
                        paymentMode === m.id
                          ? 'border-[#285943] bg-[#285943] text-white'
                          : 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {paymentMode === 'split' ? (
                <div className="rounded-[10px] border border-[#1E2420]/12 bg-[#F5F2E9]/70 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#1E2420]">
                      Split payment (Cash + UPI)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const half = Math.floor(finalPayable / 2);
                        setCashSplitStr(String(half));
                        setUpiSplitStr(String(Math.max(0, finalPayable - half)));
                      }}
                      className="rounded-[6px] border border-[#1E2420]/15 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E2420] hover:bg-[#EDE9DD] cursor-pointer"
                    >
                      50 / 50
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <FieldLabel htmlFor="split-cash">Cash amount (₹)</FieldLabel>
                      <Input
                        id="split-cash"
                        type="number"
                        min={0}
                        max={finalPayable}
                        placeholder="0"
                        value={cashSplitStr}
                        onChange={(e) => {
                          const cleaned = sanitizeNumberInput(e.target.value);
                          setCashSplitStr(cleaned);
                          const cashVal =
                            cleaned === '' ? 0 : Math.max(0, Math.round(Number(cleaned) || 0));
                          setUpiSplitStr(String(Math.max(0, finalPayable - cashVal)));
                        }}
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="split-upi">UPI amount (₹)</FieldLabel>
                      <Input
                        id="split-upi"
                        type="number"
                        min={0}
                        max={finalPayable}
                        placeholder="0"
                        value={upiSplitStr}
                        onChange={(e) => {
                          const cleaned = sanitizeNumberInput(e.target.value);
                          setUpiSplitStr(cleaned);
                          const upiVal =
                            cleaned === '' ? 0 : Math.max(0, Math.round(Number(cleaned) || 0));
                          setCashSplitStr(String(Math.max(0, finalPayable - upiVal)));
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#1E2420]/10 bg-white px-3 py-2 text-xs">
                    <span className="font-mono text-[#525B55] tabular-nums">
                      Cash: {formatINR(cleanCashSplit)} · UPI: {formatINR(cleanUpiSplit)} · Total:{' '}
                      <strong className="text-[#1E2420]">{formatINR(splitTotal)}</strong>
                    </span>
                    {splitTotal > finalPayable ? (
                      <Badge tone="red">Exceeds by {formatINR(splitTotal - finalPayable)}</Badge>
                    ) : splitTotal === finalPayable ? (
                      <Badge tone="green">Fully Paid</Badge>
                    ) : (
                      <Badge tone="amber">{formatINR(finalPayable - splitTotal)} Pending</Badge>
                    )}
                  </div>

                  {cleanUpiSplit > 0 && (
                    <div>
                      <FieldLabel htmlFor="split-ref-note" hint="Optional">
                        UPI reference / transaction ID
                      </FieldLabel>
                      <Input
                        id="split-ref-note"
                        value={referenceNote}
                        onChange={(e) => setReferenceNote(e.target.value)}
                        placeholder="UPI transaction ID or note"
                      />
                    </div>
                  )}
                </div>
              ) : (
                paymentMode !== 'unpaid' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'cash', label: 'Cash', Icon: Banknote },
                          { id: 'upi', label: 'UPI', Icon: Smartphone },
                        ] as const
                      ).map(({ id, label, Icon }) => (
                        <button
                          type="button"
                          key={id}
                          onClick={() => setPaymentMethod(id)}
                          className={`flex items-center justify-center gap-2 h-9 rounded-[8px] border text-xs font-medium cursor-pointer transition-colors duration-150 ${
                            paymentMethod === id
                              ? 'border-[#285943] bg-[#285943]/10 text-[#285943]'
                              : 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                          }`}
                        >
                          <Icon className="h-4 w-4" strokeWidth={1.5} />
                          {label}
                        </button>
                      ))}
                    </div>

                    <div>
                      <FieldLabel htmlFor="ref-note" hint="Optional">
                        Payment reference
                      </FieldLabel>
                      <Input
                        id="ref-note"
                        value={referenceNote}
                        onChange={(e) => setReferenceNote(e.target.value)}
                        placeholder="UPI transaction ID or note"
                      />
                    </div>
                  </>
                )
              )}
            </div>
          )}

          {error && (
            <div className="rounded-[8px] border border-[#C65D50]/25 bg-[#C65D50]/10 px-3 py-2 text-xs text-[#A74438]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#1E2420]/8">
            <Button variant="outline" onClick={onClose}>
              Keep running
            </Button>
            <Button type="submit" disabled={submitting || splitInvalid}>
              {submitting
                ? 'Finalizing'
                : finalPayable === 0
                  ? 'Complete free session'
                  : paymentMode === 'unpaid'
                    ? 'End & mark unpaid'
                    : `Confirm & collect ${formatINR(paidAmount)}`}
            </Button>
          </div>
        </form>
      ) : (
        <div className="py-6 text-center text-sm text-[#C65D50]">{error}</div>
      )}
    </Modal>
  );
}
