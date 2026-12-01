'use client';

import * as React from 'react';
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CalendarCheck, CheckCircle2, Clock, Gamepad2, LogIn, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FieldLabel, Input, Select, Textarea } from '@/components/ui/input';
import { useCustomerPortal } from '@/context/customer-portal-context';
import { apiFetch, ApiError } from '@/lib/api-client';
import { calculateRentalAmount } from '@/lib/timer';
import { formatISTDate, formatISTTime, getISTDateKey } from '@/lib/timezone';
import { formatINR } from '@/lib/utils';
import type { AvailabilitySlot, BookingRecord, PortalStation } from '@/lib/types';

function ReserveContent() {
  const searchParams = useSearchParams();
  const initialStationId = searchParams.get('stationId') || '';
  const { customer, loading: authLoading, notify } = useCustomerPortal();

  const [stations, setStations] = React.useState<PortalStation[]>([]);
  const [selectedStationId, setSelectedStationId] = React.useState(initialStationId);
  const [maxDateKey, setMaxDateKey] = React.useState<string>();
  const [dateKey, setDateKey] = React.useState(() => getISTDateKey());
  const [durationMinutes, setDurationMinutes] = React.useState(60);
  const [playerCount, setPlayerCount] = React.useState(1);
  const [slots, setSlots] = React.useState<AvailabilitySlot[]>([]);
  const [slotsLoading, setSlotsLoading] = React.useState(false);
  const [selectedSlotIso, setSelectedSlotIso] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [confirmedBooking, setConfirmedBooking] = React.useState<BookingRecord | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    apiFetch<{ stations: PortalStation[]; maxDate: string }>('/api/portal/stations').then((res) => {
      setStations(res.stations);
      setMaxDateKey(res.maxDate);
      setSelectedStationId((prev) => {
        if (
          prev &&
          res.stations.some(
            (s) => s.id === prev && s.status !== 'maintenance' && s.status !== 'disabled'
          )
        ) {
          return prev;
        }
        const firstActive = res.stations.find(
          (s) => s.status !== 'maintenance' && s.status !== 'disabled'
        );
        return firstActive?.id || '';
      });
    });
  }, []);

  const effectiveStationId = React.useMemo(() => {
    if (
      selectedStationId &&
      stations.some(
        (s) =>
          s.id === selectedStationId &&
          s.status !== 'maintenance' &&
          s.status !== 'disabled'
      )
    ) {
      return selectedStationId;
    }
    const firstActive = stations.find(
      (s) => s.status !== 'maintenance' && s.status !== 'disabled'
    );
    return firstActive?.id || '';
  }, [selectedStationId, stations]);

  const loadSlots = React.useCallback(async () => {
    if (!effectiveStationId || !dateKey) return;
    try {
      const res = await apiFetch<{ slots: AvailabilitySlot[]; maxDate: string }>(
        `/api/portal/availability?stationId=${encodeURIComponent(
          effectiveStationId
        )}&date=${encodeURIComponent(dateKey)}&duration=${durationMinutes}`
      );
      setSlots(res.slots);
      setMaxDateKey(res.maxDate);
      setSelectedSlotIso((prev) => {
        if (prev && res.slots.some((s) => s.startIso === prev && s.available)) return prev;
        return '';
      });
    } catch (err) {
      setSlots([]);
      setSelectedSlotIso('');
      if (err instanceof ApiError && err.status === 400) setDateKey(getISTDateKey());
      setError(err instanceof Error ? err.message : 'Could not load availability');
    } finally {
      setSlotsLoading(false);
    }
  }, [effectiveStationId, dateKey, durationMinutes]);

  React.useEffect(() => {
    if (!effectiveStationId || !dateKey) return;
    let active = true;
    apiFetch<{ slots: AvailabilitySlot[]; maxDate: string }>(
      `/api/portal/availability?stationId=${encodeURIComponent(
        effectiveStationId
      )}&date=${encodeURIComponent(dateKey)}&duration=${durationMinutes}`
    )
      .then((res) => {
        if (!active) return;
        setSlots(res.slots);
        setMaxDateKey(res.maxDate);
        setSelectedSlotIso((prev) => {
          if (prev && res.slots.some((s) => s.startIso === prev && s.available)) return prev;
          return '';
        });
      })
      .catch((err) => {
        if (!active) return;
        setSlots([]);
        setSelectedSlotIso('');
        if (err instanceof ApiError && err.status === 400) setDateKey(getISTDateKey());
        setError(err instanceof Error ? err.message : 'Could not load availability');
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveStationId, dateKey, durationMinutes]);

  const selectedStation = stations.find((s) => s.id === effectiveStationId);
  const selectedSlot = slots.find((s) => s.startIso === selectedSlotIso);

  const estimatedPrice = selectedStation
    ? calculateRentalAmount({
        billableElapsedSeconds: durationMinutes * 60,
        plannedDurationMinutes: durationMinutes,
        billingMode: 'fixed',
        billingIncrementMinutes: 30,
        ratePer30Min: selectedStation.rate_30min,
        ratePer60Min: selectedStation.rate_60min,
        offerDiscountPercent: selectedStation.offer_discount_percent,
      }).baseAmount
    : 0;

  const todayKey = getISTDateKey();

  const handleConfirm = async () => {
    if (!effectiveStationId || !selectedSlotIso) {
      setError('Select a gaming station and an available time slot');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; booking: BookingRecord }>(
        '/api/portal/bookings',
        {
          method: 'POST',
          body: JSON.stringify({
            stationId: effectiveStationId,
            scheduledStartAt: selectedSlotIso,
            durationMinutes,
            playerCount,
            notes: notes.trim() || null,
          }),
        }
      );
      setConfirmedBooking(res.booking);
      notify(`Booking ${res.booking.booking_code} submitted`, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking failed');
      await loadSlots();
    } finally {
      setSubmitting(false);
    }
  };

  if (!authLoading && !customer) {
    const returnTo = selectedStationId
      ? `/book/reserve?stationId=${encodeURIComponent(selectedStationId)}`
      : '/book/reserve';
    return (
      <div className="mx-auto max-w-lg py-6">
        <Card className="p-8 text-center space-y-4">
          <div className="mx-auto h-12 w-12 rounded-full bg-[#285943]/10 flex items-center justify-center">
            <LogIn className="h-6 w-6 text-[#285943]" strokeWidth={1.5} />
          </div>
          <h1 className="text-xl font-medium text-[#1E2420]">
            Step 1: Sign in to book a gaming station
          </h1>
          <p className="text-xs text-[#525B55] leading-relaxed">
            Register or sign in with your mobile number so your booking, visit history, and 7-hour
            loyalty rewards stay linked to your player profile.
          </p>
          <Link href={`/book/login?next=${encodeURIComponent(returnTo)}`}>
            <Button size="lg" className="w-full sm:w-auto">
              <LogIn className="h-4 w-4" /> Continue to Login / Register
            </Button>
          </Link>
        </Card>
      </div>
    );
  }

  if (confirmedBooking) {
    return (
      <div className="mx-auto max-w-xl py-4">
        <Card className="p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-full bg-[#285943]/12 flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-6 w-6 text-[#285943]" strokeWidth={1.5} />
            </div>
            <div>
              <h1 className="text-xl font-medium text-[#1E2420]">Booking confirmed</h1>
              <p className="text-xs text-[#525B55] mt-0.5">
                Show this Booking ID at the floor desk when you arrive
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[#285943]/25 bg-[#285943]/6 p-4 flex items-center justify-between">
            <span className="text-xs font-medium text-[#525B55]">Unique Booking ID</span>
            <span className="font-mono text-xl font-medium text-[#285943]">
              {confirmedBooking.booking_code}
            </span>
          </div>

          <div className="rounded-xl border border-[#1E2420]/10 bg-[#F5F2E9] p-4 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-[#707973]">Gaming Station</span>
              <span className="font-medium text-[#1E2420]">{confirmedBooking.station_name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#707973]">Date</span>
              <span className="font-mono">{formatISTDate(confirmedBooking.scheduled_start_at)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#707973]">Time Slot (IST)</span>
              <span className="font-mono">
                {formatISTTime(confirmedBooking.scheduled_start_at)} –{' '}
                {formatISTTime(confirmedBooking.scheduled_end_at)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#707973]">Duration &amp; Players</span>
              <span className="font-mono">
                {confirmedBooking.duration_minutes} mins · {confirmedBooking.player_count}{' '}
                {confirmedBooking.player_count === 1 ? 'Person' : 'People'}
              </span>
            </div>
            <div className="flex justify-between pt-2 border-t border-[#1E2420]/10 font-medium text-sm">
              <span>Estimated Total</span>
              <span className="font-mono text-[#285943]">
                {formatINR(confirmedBooking.estimated_price)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link href="/book/bookings" className="flex-1">
              <Button variant="primary" className="w-full">
                <CalendarCheck className="h-4 w-4" /> View My Bookings
              </Button>
            </Link>
            <Button
              variant="outline"
              onClick={() => {
                setConfirmedBooking(null);
                setSelectedSlotIso('');
                void loadSlots();
              }}
            >
              Book Another Slot
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
          Book a gaming station
        </h1>
        <p className="text-sm text-[#525B55] mt-1">
          Live station availability — confirmed slots are reserved immediately in IST
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Step 2: Choose Station */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-medium text-[#1E2420]">
              <Gamepad2 className="h-4 w-4 text-[#285943]" />
              Step 2: Select Gaming Station
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {stations.map((st) => {
                const disabled = st.status === 'maintenance' || st.status === 'disabled';
                const active = st.id === effectiveStationId;
                return (
                  <button
                    type="button"
                    key={st.id}
                    disabled={disabled}
                    onClick={() => setSelectedStationId(st.id)}
                    className={`text-left rounded-[10px] border p-3.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      active
                        ? 'border-[#285943] bg-[#285943]/10'
                        : 'border-[#1E2420]/12 bg-white hover:bg-[#F5F2E9]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#1E2420]">{st.name}</span>
                      <Badge tone={disabled ? 'grey' : st.status === 'occupied' ? 'amber' : 'green'}>
                        {st.status === 'maintenance'
                          ? 'Under Maintenance'
                          : st.status === 'disabled'
                            ? 'Disabled'
                            : st.status === 'occupied'
                              ? 'In Use Now'
                              : 'Available'}
                      </Badge>
                    </div>
                    <div className="text-[11px] text-[#707973] mt-1">
                      ₹{st.rate_30min}/30m · ₹{st.rate_60min}/hr
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Step 3: Date, Duration, Players, Slots */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-medium text-[#1E2420]">
              <Clock className="h-4 w-4 text-[#285943]" />
              Step 3: Date, Players, Duration &amp; Time Slot (IST)
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel htmlFor="bk-date">Booking date</FieldLabel>
                <Input
                  id="bk-date"
                  type="date"
                  min={todayKey}
                  max={maxDateKey}
                  value={dateKey}
                  onChange={(e) => setDateKey(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel htmlFor="bk-duration">Duration</FieldLabel>
                <Select
                  id="bk-duration"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                >
                  <option value={30}>30 Minutes</option>
                  <option value={60}>1 Hour</option>
                  <option value={90}>1.5 Hours</option>
                  <option value={120}>2 Hours</option>
                  <option value={180}>3 Hours</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="bk-players">Number of players</FieldLabel>
                <Select
                  id="bk-players"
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

            <div>
              <FieldLabel>Available time slots (IST)</FieldLabel>
              {!effectiveStationId ? (
                <div className="py-6 text-center text-xs text-[#A74438]">
                  No stations are currently available for booking.
                </div>
              ) : slotsLoading ? (
                <div className="py-6 text-center text-xs text-[#707973]">
                  Checking live station availability...
                </div>
              ) : slots.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#707973]">
                  No slots configured for this date
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {slots.map((slot) => {
                    const picked = slot.startIso === selectedSlotIso;
                    return (
                      <button
                        type="button"
                        key={slot.startIso}
                        disabled={!slot.available}
                        onClick={() => setSelectedSlotIso(slot.startIso)}
                        className={`rounded-[8px] border px-3 py-2.5 text-left text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          picked
                            ? 'border-[#285943] bg-[#285943] text-[#FCFBF7] font-medium'
                            : slot.available
                              ? 'border-[#1E2420]/15 bg-white text-[#1E2420] hover:bg-[#EDE9DD]'
                              : 'border-[#1E2420]/8 bg-[#EDE9DD]/50 text-[#707973]'
                        }`}
                      >
                        <div className="font-mono text-[11px]">{slot.label}</div>
                        {!slot.available && (
                          <div className="text-[11px] mt-0.5 capitalize">
                            {slot.reason === 'booked'
                              ? 'Already booked'
                              : slot.reason === 'occupied'
                                ? 'Active session'
                                : slot.reason === 'maintenance'
                                  ? 'Under maintenance'
                                  : slot.reason === 'past'
                                    ? 'Passed'
                                    : 'Unavailable'}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <FieldLabel htmlFor="bk-notes" hint="Optional">
                Special requests
              </FieldLabel>
              <Textarea
                id="bk-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Game preference or extra controller note"
              />
            </div>
          </Card>
        </div>

        {/* Step 4 & 5: Booking Summary & Confirm */}
        <div className="space-y-4">
          <Card className="p-5 space-y-4 sticky top-20">
            <h2 className="text-sm font-medium text-[#1E2420] border-b border-[#1E2420]/8 pb-3">
              Step 4: Booking Summary
            </h2>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[#707973]">Player</span>
                <span className="font-medium text-[#1E2420]">{customer?.full_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Gaming Station</span>
                <span className="font-medium text-[#1E2420]">
                  {selectedStation?.name || '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Date</span>
                <span className="font-mono">{dateKey}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Time Slot (IST)</span>
                <span className="font-mono">
                  {selectedSlot ? selectedSlot.label : 'Select a slot'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Duration</span>
                <span className="font-mono">{durationMinutes} min</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Players</span>
                <span className="inline-flex items-center gap-1 font-mono">
                  <Users className="h-3 w-3" /> {playerCount}{' '}
                  {playerCount === 1 ? 'Person' : 'People'}
                </span>
              </div>
            </div>

            <div className="rounded-[10px] bg-[#1E2420] text-[#F2EFE7] p-4 flex items-center justify-between">
              <span className="text-xs text-[#B4BCB5]">Total Price</span>
              <span className="font-mono text-2xl font-medium tabular-nums">
                {formatINR(estimatedPrice)}
              </span>
            </div>

            {error && (
              <div className="rounded-[8px] border border-[#C65D50]/30 bg-[#C65D50]/10 px-3 py-2 text-xs text-[#A74438]">
                {error}
              </div>
            )}

            <Button
              size="lg"
              className="w-full"
              disabled={submitting || !selectedSlotIso || !effectiveStationId}
              onClick={handleConfirm}
            >
              {submitting ? 'Confirming...' : 'Step 5: Confirm Booking'}
            </Button>

            <p className="text-[11px] text-[#707973] text-center">
              Pay at the gaming desk upon check-in or redeem your loyalty free hours in person
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function PortalReservePage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-[#707973]">Loading booking page...</div>}>
      <ReserveContent />
    </Suspense>
  );
}
