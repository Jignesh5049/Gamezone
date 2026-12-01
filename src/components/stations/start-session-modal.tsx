'use client';

import * as React from 'react';
import { Award, Clock, Gift, Phone, Play, User, UserCheck, UserPlus, Users } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { type StartModalOptions, useGameZone } from '@/context/gamezone-context';
import { apiFetch } from '@/lib/api-client';
import { isValidMobileNumber, normalizeMobileNumber, sanitizePhoneInput } from '@/lib/phone';
import {
  calculateRentalAmount,
  formatHoursDecimal,
  formatMinutesReadable,
} from '@/lib/timer';
import { formatINR, sanitizeNumberInput } from '@/lib/utils';
import type { BillingMode, CustomerProfileSummary, SessionType } from '@/lib/types';

export function StartSessionModal() {
  const { startModalOpts, closeStartModal } = useGameZone();
  if (!startModalOpts) return null;

  return (
    <StartSessionModalBody
      key={`${startModalOpts.stationId || 'any'}-${startModalOpts.bookingId || 'new'}-${Boolean(startModalOpts.groupMode)}`}
      opts={startModalOpts}
      onClose={closeStartModal}
    />
  );
}

function StartSessionModalBody({
  opts,
  onClose,
}: {
  opts: StartModalOptions;
  onClose: () => void;
}) {
  const { data, refresh, notify } = useGameZone();
  const availableStations = React.useMemo(
    () => data.stations.filter((s) => s.status === 'available'),
    [data.stations]
  );

  const initialStation = opts.stationId
    ? availableStations.find((s) => s.id === opts.stationId)
    : availableStations[0];

  const [groupMode, setGroupMode] = React.useState(Boolean(opts.groupMode));
  const [selectedIds, setSelectedIds] = React.useState<string[]>(() =>
    initialStation ? [initialStation.id] : []
  );

  const [customerMobile, setCustomerMobile] = React.useState(() =>
    sanitizePhoneInput(opts.customerMobile || '')
  );
  const [customerName, setCustomerName] = React.useState(opts.customerName || '');
  const [nameEditedManually, setNameEditedManually] = React.useState(false);
  const [playerCount, setPlayerCount] = React.useState<number>(opts.playerCount || 1);

  const [lookupLoading, setLookupLoading] = React.useState(false);
  const [matchedCustomer, setMatchedCustomer] = React.useState<CustomerProfileSummary | null>(null);

  const [sessionType, setSessionType] = React.useState<SessionType>('paid');

  const initialDuration = opts.durationMinutes ?? 60;
  const paidStandardDurations = [30, 60, 90, 120];
  const [durationChoice, setDurationChoice] = React.useState<string>(() =>
    paidStandardDurations.includes(initialDuration) ? String(initialDuration) : 'custom'
  );
  const [customMinutesStr, setCustomMinutesStr] = React.useState<string>(() =>
    String(paidStandardDurations.includes(initialDuration) ? 45 : initialDuration)
  );

  const [freeMinutesToUseStr, setFreeMinutesToUseStr] = React.useState<string>('60');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Live customer identification by mobile number
  React.useEffect(() => {
    const normalized = normalizeMobileNumber(customerMobile);
    if (!isValidMobileNumber(normalized)) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLookupLoading(true);
      try {
        const res = await apiFetch<{
          found: boolean;
          customer: CustomerProfileSummary | null;
        }>(`/api/customers/lookup?mobile=${encodeURIComponent(normalized)}`);
        if (cancelled) return;
        setMatchedCustomer(res.customer);
        if (res.customer && !nameEditedManually) {
          setCustomerName(res.customer.full_name);
        }
        if (res.customer && res.customer.remaining_free_minutes > 0) {
          setFreeMinutesToUseStr((prev) =>
            String(
              Math.min(
                res.customer!.remaining_free_minutes,
                Math.max(1, Number(prev) || 60)
              )
            )
          );
        } else if (!res.customer || res.customer.remaining_free_minutes <= 0) {
          setSessionType('paid');
        }
      } catch {
        // ignore lookup errors
      } finally {
        if (!cancelled) setLookupLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [customerMobile, nameEditedManually]);

  const availableFreeMinutes = matchedCustomer?.remaining_free_minutes ?? 0;

  const billingMode: BillingMode =
    sessionType === 'free_reward'
      ? 'fixed'
      : durationChoice === 'open'
        ? 'pay_as_you_play'
        : 'fixed';

  const freeMinutesNum = Number(freeMinutesToUseStr) || 0;
  const customMinutesNum = Number(customMinutesStr) || 0;

  const plannedMinutes =
    sessionType === 'free_reward'
      ? Math.min(availableFreeMinutes, Math.max(1, freeMinutesNum))
      : billingMode === 'fixed'
        ? durationChoice === 'custom'
          ? Math.max(5, customMinutesNum || 30)
          : Number(durationChoice)
        : null;

  const selectedStations = data.stations.filter((s) => selectedIds.includes(s.id));

  const totalCalculatedPrice =
    sessionType === 'free_reward'
      ? 0
      : selectedStations.reduce((sum, st) => {
          const rate30 = st.effective_pricing?.rate_30min ?? 100;
          const rate60 = st.effective_pricing?.rate_60min ?? rate30 * 2;
          const inc = st.effective_pricing?.billing_increment_minutes ?? 30;
          const offerPct = st.effective_pricing?.offer_discount_percent ?? 0;
          const minsForEstimate = plannedMinutes ?? 60;
          const calc = calculateRentalAmount({
            billableElapsedSeconds: minsForEstimate * 60,
            plannedDurationMinutes: minsForEstimate,
            billingMode: 'fixed',
            billingIncrementMinutes: inc,
            ratePer30Min: rate30,
            ratePer60Min: rate60,
            offerDiscountPercent: offerPct,
          });
          return sum + calc.baseAmount;
        }, 0);

  const toggleStationSelection = (id: string) => {
    if (!groupMode || sessionType === 'free_reward') {
      setSelectedIds([id]);
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalizedMobile = normalizeMobileNumber(customerMobile);
    if (!isValidMobileNumber(normalizedMobile)) {
      setError('Enter a valid 10-digit mobile number');
      return;
    }
    if (!customerName.trim()) {
      setError('Enter customer name');
      return;
    }
    if (selectedIds.length === 0) {
      setError('Select at least one available gaming station');
      return;
    }
    if (sessionType === 'free_reward') {
      if (availableFreeMinutes <= 0) {
        setError('Customer does not have any available free loyalty hours');
        return;
      }
      if (!plannedMinutes || plannedMinutes > availableFreeMinutes) {
        setError(`Select up to ${availableFreeMinutes} available free minutes`);
        return;
      }
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({
          stationIds: selectedIds,
          customerName: customerName.trim(),
          customerMobile: normalizedMobile,
          playerCount,
          sessionType,
          billingMode,
          plannedDurationMinutes: plannedMinutes,
          bookingId: opts.bookingId || null,
        }),
      });
      notify(
        sessionType === 'free_reward'
          ? `Free reward session (${formatMinutesReadable(plannedMinutes || 0)}) started on ${selectedStations[0]?.name}`
          : selectedIds.length > 1
            ? `Started group session across ${selectedIds.length} stations`
            : `Session started on ${selectedStations[0]?.name || 'station'}`,
        'success'
      );
      onClose();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start session');
    } finally {
      setSubmitting(false);
    }
  };

  const monthlyPct = matchedCustomer
    ? Math.min(100, Math.round((matchedCustomer.current_month_paid_minutes / matchedCustomer.loyalty_target_minutes) * 100))
    : 0;

  return (
    <Modal
      open
      onClose={onClose}
      title={groupMode ? 'Start Group Session' : 'Start Gaming Session'}
      subtitle="Identify customer, choose players, station, and duration"
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {availableStations.length === 0 ? (
          <div className="rounded-[10px] border border-[#C65D50]/25 bg-[#C65D50]/10 p-4 text-sm text-[#A74438]">
            All gaming stations are currently occupied or under maintenance
          </div>
        ) : (
          <>
            {/* 1. Customer Section */}
            <div className="rounded-xl border border-[#1E2420]/10 bg-[#F5F2E9]/70 p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <div className="flex items-center justify-between h-5 mb-1.5">
                    <label htmlFor="cust-mobile" className="text-xs font-medium text-[#1E2420]">
                      Mobile number
                    </label>
                    <span className="text-[11px] text-[#707973]">Auto-lookup</span>
                  </div>
                  <div className="relative">
                    <Phone
                      className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
                      strokeWidth={1.5}
                    />
                    <Input
                      id="cust-mobile"
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      minLength={10}
                      pattern="[0-9]{10}"
                      required
                      value={customerMobile}
                      onChange={(e) => {
                        const nextVal = sanitizePhoneInput(e.target.value);
                        setCustomerMobile(nextVal);
                        if (!isValidMobileNumber(nextVal)) {
                          setMatchedCustomer(null);
                          if (sessionType === 'free_reward') setSessionType('paid');
                        }
                      }}
                      placeholder="9876543210"
                      className="pl-9 font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between h-5 mb-1.5">
                    <label htmlFor="cust-name" className="text-xs font-medium text-[#1E2420]">
                      Full name
                    </label>
                  </div>
                  <div className="relative">
                    <User
                      className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
                      strokeWidth={1.5}
                    />
                    <Input
                      id="cust-name"
                      required
                      value={customerName}
                      onChange={(e) => {
                        setNameEditedManually(true);
                        setCustomerName(e.target.value);
                      }}
                      placeholder="Enter player name"
                      className="pl-9"
                    />
                  </div>
                </div>
              </div>

              {/* Customer Identification Banner */}
              {isValidMobileNumber(normalizeMobileNumber(customerMobile)) && (
                <div
                  className={`rounded-[8px] border p-3 text-xs ${
                    matchedCustomer
                      ? 'border-[#285943]/25 bg-white'
                      : 'border-[#1E2420]/10 bg-white/80'
                  }`}
                >
                  {lookupLoading ? (
                    <span className="text-[#525B55]">Checking customer profile...</span>
                  ) : matchedCustomer ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-medium text-[#1E2420]">
                          <UserCheck className="h-4 w-4 text-[#285943] shrink-0" strokeWidth={1.5} />
                          <span>
                            Returning: {matchedCustomer.full_name} ({matchedCustomer.customer_code})
                          </span>
                        </div>
                        <Badge tone={matchedCustomer.remaining_free_minutes > 0 ? 'amber' : 'green'}>
                          {matchedCustomer.loyalty_status}
                        </Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-3 pt-1.5 border-t border-[#1E2420]/8">
                        <div>
                          <div className="text-[#707973]">Monthly progress (IST)</div>
                          <div className="font-mono font-medium text-[#1E2420] tabular-nums mt-0.5">
                            {formatHoursDecimal(matchedCustomer.current_month_paid_minutes)} / {formatHoursDecimal(matchedCustomer.loyalty_target_minutes)} hrs ({monthlyPct}%)
                          </div>
                          <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#1E2420]/10 overflow-hidden">
                            <div
                              className="h-full w-full origin-left bg-[#285943] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                              style={{ transform: `scaleX(${monthlyPct / 100})` }}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="text-[#707973]">Available free hours</div>
                          <div className="font-mono font-medium text-[#285943] tabular-nums mt-0.5 flex items-center gap-1">
                            <Gift className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                            {matchedCustomer.remaining_free_minutes > 0
                              ? `${formatMinutesReadable(matchedCustomer.remaining_free_minutes)} free`
                              : '0h available'}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-[#525B55]">
                      <UserPlus className="h-4 w-4 text-[#707973] shrink-0" strokeWidth={1.5} />
                      <span>New customer — profile will be created automatically on start</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 2. Gaming Station & Players */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
                <div>
                  <div className="flex items-center justify-between h-5 mb-1.5">
                    <label htmlFor="session-station" className="text-xs font-medium text-[#1E2420]">
                      {groupMode ? 'Selected stations' : 'Gaming station'}
                    </label>
                    {sessionType === 'paid' && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = !groupMode;
                          setGroupMode(next);
                          if (!next) {
                            const first = availableStations[0];
                            setSelectedIds(first ? [first.id] : []);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#285943] hover:underline cursor-pointer"
                      >
                        <Users className="h-3.5 w-3.5" strokeWidth={1.5} />
                        {groupMode ? 'Switch to single' : 'Group booking'}
                      </button>
                    )}
                  </div>

                  {!groupMode ? (
                    <Select
                      id="session-station"
                      value={selectedIds[0] || ''}
                      onChange={(e) => setSelectedIds([e.target.value])}
                    >
                      {availableStations.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} — ₹{st.effective_pricing?.rate_30min ?? 100}/30m
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <div className="h-9 rounded-[8px] border border-[#285943]/30 bg-[#285943]/8 px-3 flex items-center justify-between text-xs font-medium text-[#285943]">
                      <span>{selectedIds.length} station(s) selected</span>
                      <span className="font-mono text-[11px] text-[#525B55]">Pick below</span>
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between h-5 mb-1.5">
                    <label htmlFor="player-count" className="text-xs font-medium text-[#1E2420]">
                      Number of players
                    </label>
                  </div>
                  <Select
                    id="player-count"
                    value={playerCount}
                    onChange={(e) => setPlayerCount(Number(e.target.value))}
                  >
                    <option value={1}>1 Person</option>
                    <option value={2}>2 People</option>
                    <option value={3}>3 People</option>
                    <option value={4}>4 People</option>
                  </Select>
                </div>
              </div>

              {groupMode && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-36 overflow-y-auto rounded-[10px] border border-[#1E2420]/10 bg-[#F5F2E9]/50 p-2">
                  {availableStations.map((st) => {
                    const checked = selectedIds.includes(st.id);
                    return (
                      <button
                        type="button"
                        key={st.id}
                        onClick={() => toggleStationSelection(st.id)}
                        className={`text-left rounded-[8px] border px-3 py-2 text-xs transition-colors duration-150 cursor-pointer ${
                          checked
                            ? 'border-[#285943] bg-[#285943]/12 text-[#1E2420] font-medium'
                            : 'border-[#1E2420]/12 bg-white text-[#525B55] hover:bg-[#EDE9DD]'
                        }`}
                      >
                        <div className="truncate">{st.name}</div>
                        <div className="font-mono text-[11px] text-[#707973] mt-0.5">
                          ₹{st.effective_pricing?.rate_30min ?? 100}/30m
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 3. Session Type */}
            <div>
              <div className="h-5 flex items-center mb-1.5">
                <span className="text-xs font-medium text-[#1E2420]">Session type</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setSessionType('paid')}
                  className={`h-10 flex items-center justify-center gap-2 rounded-[8px] border px-3 text-xs font-medium cursor-pointer transition-colors ${
                    sessionType === 'paid'
                      ? 'border-[#285943] bg-[#285943] text-[#FCFBF7]'
                      : 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                  }`}
                >
                  <Clock className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                  <span>Paid Session</span>
                </button>
                <button
                  type="button"
                  disabled={availableFreeMinutes <= 0}
                  onClick={() => {
                    setSessionType('free_reward');
                    setGroupMode(false);
                    if (selectedIds.length > 1) {
                      setSelectedIds([selectedIds[0]]);
                    }
                    setFreeMinutesToUseStr(String(Math.min(availableFreeMinutes, 60)));
                  }}
                  className={`h-10 flex items-center justify-center gap-2 rounded-[8px] border px-3 text-xs font-medium cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                    sessionType === 'free_reward'
                      ? 'border-[#B77922] bg-[#D89B45] text-[#1E2420]'
                      : 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                  }`}
                >
                  <Award className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                  <span>Free Loyalty Reward</span>
                  {availableFreeMinutes > 0 && (
                    <span className="font-mono text-[11px]">
                      ({formatMinutesReadable(availableFreeMinutes)})
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* 4. Duration Selection */}
            {sessionType === 'paid' ? (
              <div className="space-y-2.5">
                <div className="h-5 flex items-center justify-between">
                  <span className="text-xs font-medium text-[#1E2420]">Session duration</span>
                  <span className="text-[11px] text-[#707973]">
                    {billingMode === 'pay_as_you_play' ? 'Open timer' : 'Fixed slot'}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {[
                    { value: '30', label: '30 Min' },
                    { value: '60', label: '1 Hour' },
                    { value: '90', label: '1.5 Hr' },
                    { value: '120', label: '2 Hours' },
                    { value: 'custom', label: 'Custom' },
                    { value: 'open', label: 'Open' },
                  ].map((opt) => {
                    const active = durationChoice === opt.value;
                    return (
                      <button
                        type="button"
                        key={opt.value}
                        onClick={() => setDurationChoice(opt.value)}
                        className={`h-9 rounded-[8px] border px-2 text-xs font-medium cursor-pointer transition-colors ${
                          active
                            ? 'border-[#1E2420] bg-[#1E2420] text-[#F2EFE7]'
                            : 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {durationChoice === 'custom' && (
                  <div className="flex items-center gap-2.5 rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9]/70 px-3 py-2">
                    <label
                      htmlFor="custom-mins-input"
                      className="text-xs font-medium text-[#1E2420] shrink-0"
                    >
                      Custom minutes:
                    </label>
                    <Input
                      id="custom-mins-input"
                      type="number"
                      min={5}
                      max={1440}
                      placeholder="45"
                      value={customMinutesStr}
                      onChange={(e) => setCustomMinutesStr(sanitizeNumberInput(e.target.value))}
                      className="w-28 h-8"
                    />
                    <span className="text-xs text-[#707973]">minutes (min 5)</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-[10px] border border-[#B77922]/30 bg-[#B77922]/8 p-3.5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#1E2420]">Redeem free gameplay time</span>
                  <span className="font-mono font-medium text-[#8E5B13]">
                    Available: {formatMinutesReadable(availableFreeMinutes)} ({availableFreeMinutes}m)
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[
                    { label: '30m', mins: 30 },
                    { label: '1h', mins: 60 },
                    { label: '1.5h', mins: 90 },
                    { label: '2h', mins: 120 },
                    { label: '3h', mins: 180 },
                  ]
                    .filter((opt) => opt.mins <= availableFreeMinutes)
                    .map((opt) => (
                      <button
                        type="button"
                        key={opt.mins}
                        onClick={() => setFreeMinutesToUseStr(String(opt.mins))}
                        className={`h-8 rounded-[6px] border px-3 text-xs font-medium cursor-pointer transition-colors ${
                          freeMinutesNum === opt.mins
                            ? 'border-[#1E2420] bg-[#1E2420] text-[#F2EFE7]'
                            : 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  <button
                    type="button"
                    onClick={() => setFreeMinutesToUseStr(String(availableFreeMinutes))}
                    className={`h-8 rounded-[6px] border px-3 text-xs font-medium cursor-pointer transition-colors ${
                      freeMinutesNum === availableFreeMinutes
                        ? 'border-[#1E2420] bg-[#1E2420] text-[#F2EFE7]'
                        : 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                    }`}
                  >
                    Use all ({formatMinutesReadable(availableFreeMinutes)})
                  </button>
                </div>

                <div className="flex items-center gap-2.5">
                  <label
                    htmlFor="free-mins-input"
                    className="text-xs font-medium text-[#1E2420] shrink-0"
                  >
                    Custom minutes:
                  </label>
                  <Input
                    id="free-mins-input"
                    type="number"
                    min={1}
                    max={availableFreeMinutes}
                    placeholder="60"
                    value={freeMinutesToUseStr}
                    onChange={(e) => {
                      const cleaned = sanitizeNumberInput(e.target.value);
                      if (cleaned === '') {
                        setFreeMinutesToUseStr('');
                      } else {
                        const clamped = Math.min(availableFreeMinutes, Math.max(0, Number(cleaned) || 0));
                        setFreeMinutesToUseStr(String(clamped));
                      }
                    }}
                    className="w-28 h-8"
                  />
                  <span className="text-xs text-[#707973]">max {availableFreeMinutes} min</span>
                </div>
              </div>
            )}

            {/* 5. Pricing / Free Reward Summary Box */}
            <div
              className={`flex items-center justify-between gap-4 rounded-[10px] border p-4 ${
                sessionType === 'free_reward'
                  ? 'border-[#B77922]/35 bg-[#B77922]/10 text-[#1E2420]'
                  : 'border-[#1E2420] bg-[#1E2420] text-[#F2EFE7]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                {sessionType === 'free_reward' ? (
                  <Gift className="h-5 w-5 text-[#8E5B13] shrink-0" strokeWidth={1.5} />
                ) : (
                  <Clock className="h-5 w-5 text-[#90C4A5] shrink-0" strokeWidth={1.5} />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium">
                    {sessionType === 'free_reward'
                      ? `Free reward session (${formatMinutesReadable(plannedMinutes || 0)})`
                      : billingMode === 'fixed'
                        ? `Calculated price (${plannedMinutes} min)`
                        : 'Open timer (est. 1 hour rate)'}
                  </div>
                  <div
                    className={`text-xs truncate mt-0.5 ${
                      sessionType === 'free_reward' ? 'text-[#525B55]' : 'text-[#B4BCB5]'
                    }`}
                  >
                    {selectedStations.length > 0
                      ? `${selectedStations.map((s) => s.name).join(', ')} · ${playerCount} ${
                          playerCount === 1 ? 'Person' : 'People'
                        }`
                      : 'Select an available station'}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div
                  className={`font-mono text-2xl font-medium tabular-nums leading-none ${
                    sessionType === 'free_reward' ? 'text-[#8E5B13]' : 'text-[#F2EFE7]'
                  }`}
                >
                  {formatINR(totalCalculatedPrice)}
                </div>
                {sessionType === 'free_reward' ? (
                  <Badge tone="amber" className="mt-1.5">
                    Free play earns no loyalty progress
                  </Badge>
                ) : (
                  selectedStations.some(
                    (s) => (s.effective_pricing?.offer_discount_percent ?? 0) > 0
                  ) && (
                    <Badge tone="amber" className="mt-1.5">
                      Offer applied
                    </Badge>
                  )
                )}
              </div>
            </div>
          </>
        )}

        {error && (
          <div className="rounded-[8px] border border-[#C65D50]/30 bg-[#C65D50]/10 px-3 py-2 text-xs text-[#A74438]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#1E2420]/8">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={submitting || availableStations.length === 0 || selectedIds.length === 0}
          >
            <Play className="h-4 w-4" strokeWidth={1.5} />
            {submitting
              ? 'Starting'
              : sessionType === 'free_reward'
                ? 'Start free reward session'
                : 'Start session'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
