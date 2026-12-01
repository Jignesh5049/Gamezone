'use client';

import * as React from 'react';
import { ShiftModal } from '@/components/bookings/shift-modal';
import { PolicyModal } from '@/components/bookings/policy-modal';
import Link from 'next/link';
import {
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Eye,
  Gamepad2,
  ListChecks,
  Phone,
  Play,
  Search,
  User,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { FieldLabel, Input, Select, Textarea } from '@/components/ui/input';
import { useGameZone } from '@/context/gamezone-context';
import { apiFetch, ApiError } from '@/lib/api-client';
import { isValidMobileNumber, normalizeMobileNumber, sanitizePhoneInput } from '@/lib/phone';
import { calculateRentalAmount } from '@/lib/timer';
import {
  formatISTDate,
  formatISTDateTime,
  formatISTTime,
  getISTDateKey,
} from '@/lib/timezone';
import { formatINR } from '@/lib/utils';
import type {
  AvailabilitySlot,
  BookingRecord,
  CustomerProfileSummary,
} from '@/lib/types';

export default function BookingsPage() {
  const { data, refresh, notify } = useGameZone();
  const [activeTab, setActiveTab] = React.useState<'book' | 'manage'>('book');

  // Manage bookings state
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [search, setSearch] = React.useState('');
  const [bookings, setBookings] = React.useState<BookingRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [shiftBooking, setShiftBooking] = React.useState<BookingRecord | null>(null);
  const [policyOpen, setPolicyOpen] = React.useState(false);
  const [detailBooking, setDetailBooking] = React.useState<BookingRecord | null>(null);

  // Customer-facing style booking creation state
  const [customerMobile, setCustomerMobile] = React.useState('');
  const [customerName, setCustomerName] = React.useState('');
  const [nameEditedManually, setNameEditedManually] = React.useState(false);
  const [lookupLoading, setLookupLoading] = React.useState(false);
  const [matchedCustomer, setMatchedCustomer] = React.useState<CustomerProfileSummary | null>(
    null
  );

  const [selectedStationId, setSelectedStationId] = React.useState(() => {
    const firstActive = data.stations.find(
      (s) => s.status !== 'maintenance' && s.status !== 'disabled'
    );
    return firstActive?.id || '';
  });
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
  const [formError, setFormError] = React.useState<string | null>(null);

  const effectiveStationId = React.useMemo(() => {
    if (
      selectedStationId &&
      data.stations.some(
        (s) =>
          s.id === selectedStationId &&
          s.status !== 'maintenance' &&
          s.status !== 'disabled'
      )
    ) {
      return selectedStationId;
    }
    const firstActive = data.stations.find(
      (s) => s.status !== 'maintenance' && s.status !== 'disabled'
    );
    return firstActive?.id || '';
  }, [selectedStationId, data.stations]);

  const loadBookings = React.useCallback(async () => {
    try {
      const sp = new URLSearchParams({ status: statusFilter });
      if (search.trim()) sp.set('search', search.trim());
      const res = await apiFetch<{ bookings: BookingRecord[] }>(
        `/api/bookings?${sp.toString()}`
      );
      setBookings(res.bookings);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  React.useEffect(() => {
    let active = true;
    const sp = new URLSearchParams({ status: statusFilter });
    if (search.trim()) sp.set('search', search.trim());
    apiFetch<{ bookings: BookingRecord[] }>(`/api/bookings?${sp.toString()}`)
      .then((res) => {
        if (active) setBookings(res.bookings);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter, search, data.serverNow]);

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
      setFormError(err instanceof Error ? err.message : 'Could not load availability');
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
        setFormError(err instanceof Error ? err.message : 'Could not load availability');
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveStationId, dateKey, durationMinutes]);

  const selectedStation = data.stations.find((s) => s.id === effectiveStationId);
  const selectedSlot = slots.find((s) => s.startIso === selectedSlotIso);

  const estimatedPrice = selectedStation
    ? calculateRentalAmount({
        billableElapsedSeconds: durationMinutes * 60,
        plannedDurationMinutes: durationMinutes,
        billingMode: 'fixed',
        billingIncrementMinutes: selectedStation.effective_pricing?.billing_increment_minutes ?? 30,
        ratePer30Min: selectedStation.effective_pricing?.rate_30min ?? 100,
        ratePer60Min: selectedStation.effective_pricing?.rate_60min ?? 200,
        offerDiscountPercent: selectedStation.effective_pricing?.offer_discount_percent ?? 0,
      }).baseAmount
    : 0;

  const todayKey = getISTDateKey();
  const pendingCount = bookings.filter((b) => b.status === 'pending').length;

  const handleConfirmBooking = async () => {
    setFormError(null);
    const normalizedMobile = normalizeMobileNumber(customerMobile);
    if (!isValidMobileNumber(normalizedMobile)) {
      setFormError('Enter a valid 10-digit mobile number');
      return;
    }
    if (!customerName.trim()) {
      setFormError('Enter customer full name');
      return;
    }
    if (!effectiveStationId || !selectedSlotIso) {
      setFormError('Select a gaming station and an available time slot');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; bookings: BookingRecord[] }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          stationIds: [effectiveStationId],
          customerName: customerName.trim(),
          customerMobile: normalizedMobile,
          playerCount,
          scheduledStartAt: selectedSlotIso,
          durationMinutes,
          notes: notes.trim() || null,
        }),
      });
      const created = res.bookings[0];
      if (created) {
        setConfirmedBooking(created);
        notify(`Reservation ${created.booking_code} confirmed`, 'success');
      }
      await loadBookings();
      await refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create booking');
      await loadSlots();
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetBookForm = () => {
    setConfirmedBooking(null);
    setSelectedSlotIso('');
    setCustomerMobile('');
    setCustomerName('');
    setNameEditedManually(false);
    setMatchedCustomer(null);
    setNotes('');
    setFormError(null);
    setSlotsLoading(true);
    void loadSlots();
  };

  const handleStatusChange = async (
    b: BookingRecord,
    status: 'confirmed' | 'rejected' | 'cancelled'
  ) => {
    setBusyId(b.id);
    try {
      await apiFetch(`/api/bookings/${b.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(`Booking ${b.booking_code} marked as ${status}`, 'info');
      await loadBookings();
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update booking', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCheckIn = async (b: BookingRecord) => {
    const late = Boolean(b.show_up_by && Date.now() > Date.parse(b.show_up_by));
    if (late && !window.confirm('The show-up grace period has elapsed. Approve late check-in?')) return;
    setBusyId(b.id);
    try {
      await apiFetch(`/api/bookings/${b.id}/check-in`, {
        method: 'POST',
        body: JSON.stringify({ lateArrivalConfirmed: late }),
      });
      notify(`Checked in ${b.booking_code} (${b.customer_name}) on ${b.station_name}`, 'success');
      if (confirmedBooking?.id === b.id) {
        setConfirmedBooking({ ...confirmedBooking, status: 'checked_in' });
      }
      await loadBookings();
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Check-in failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const statusTone = (status: BookingRecord['status']) => {
    if (status === 'confirmed') return 'green';
    if (status === 'pending' || status === 'checked_in') return 'amber';
    if (status === 'completed') return 'charcoal';
    if (status === 'rejected') return 'red';
    return 'grey';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
            Bookings
          </h1>
          <p className="text-sm text-[#525B55] mt-1">
            Reserve stations with live slot availability or manage online and desk bookings
          </p>
        </div>

        {/* View Switcher */}
        <div className="inline-flex items-center gap-1 rounded-[10px] border border-[#1E2420]/10 bg-[#F5F2E9] p-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('book')}
            className={`inline-flex items-center gap-1.5 h-8 rounded-[8px] px-3 text-xs font-medium cursor-pointer transition-colors ${
              activeTab === 'book'
                ? 'bg-[#285943] text-[#FCFBF7]'
                : 'text-[#525B55] hover:text-[#1E2420]'
            }`}
          >
            <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.5} />
            Book a Station
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('manage')}
            className={`inline-flex items-center gap-1.5 h-8 rounded-[8px] px-3 text-xs font-medium cursor-pointer transition-colors ${
              activeTab === 'manage'
                ? 'bg-[#1E2420] text-[#F2EFE7]'
                : 'text-[#525B55] hover:text-[#1E2420]'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" strokeWidth={1.5} />
            Manage Bookings
            {bookings.length > 0 && (
              <span
                className={`ml-0.5 rounded-full px-1.5 py-0.5 font-mono text-[11px] leading-none ${
                  activeTab === 'manage'
                    ? 'bg-white/15 text-[#F2EFE7]'
                    : 'bg-[#1E2420]/10 text-[#1E2420]'
                }`}
              >
                {bookings.length}
              </span>
            )}
            {pendingCount > 0 && (
              <span className="rounded-full bg-[#D89B45] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[#1E2420]">
                {pendingCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'book' ? (
        confirmedBooking ? (
          <div className="mx-auto max-w-xl py-4">
            <Card className="p-6 sm:p-8 space-y-5">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-full bg-[#285943]/12 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="h-6 w-6 text-[#285943]" strokeWidth={1.5} />
                </div>
                <div>
                  <h2 className="text-xl font-medium text-[#1E2420]">Booking confirmed</h2>
                  <p className="text-xs text-[#525B55] mt-0.5">
                    Desk reservation created for {confirmedBooking.customer_name}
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
                  <span className="text-[#707973]">Customer</span>
                  <span className="font-medium text-[#1E2420]">
                    {confirmedBooking.customer_name} ({confirmedBooking.customer_phone || '—'})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#707973]">Gaming Station</span>
                  <span className="font-medium text-[#1E2420]">
                    {confirmedBooking.station_name || selectedStation?.name}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#707973]">Date</span>
                  <span className="font-mono">
                    {formatISTDate(confirmedBooking.scheduled_start_at)}
                  </span>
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

              <div className="flex flex-wrap gap-2.5">
                {confirmedBooking.status !== 'checked_in' && (
                  <Button
                    variant="primary"
                    disabled={busyId === confirmedBooking.id}
                    onClick={() => handleCheckIn(confirmedBooking)}
                  >
                    <Play className="h-4 w-4" strokeWidth={1.5} /> Check In Now
                  </Button>
                )}
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => setActiveTab('manage')}
                >
                  <ListChecks className="h-4 w-4" strokeWidth={1.5} /> View All Bookings
                </Button>
                <Button variant="outline" onClick={handleResetBookForm}>
                  Book Another Slot
                </Button>
              </div>
            </Card>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">
              {/* Step 1: Customer Details */}
              <Card className="p-5 space-y-4">
                <div className="flex items-center gap-2 text-sm font-medium text-[#1E2420]">
                  <User className="h-4 w-4 text-[#285943]" strokeWidth={1.5} />
                  Step 1: Customer Details
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <FieldLabel htmlFor="adm-bk-mobile" hint="Auto-identifies player">
                      Customer mobile number
                    </FieldLabel>
                    <div className="relative">
                      <Phone
                        className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
                        strokeWidth={1.5}
                      />
                      <Input
                        id="adm-bk-mobile"
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        minLength={10}
                        pattern="[0-9]{10}"
                        value={customerMobile}
                        onChange={(e) => {
                          const nextVal = sanitizePhoneInput(e.target.value);
                          setCustomerMobile(nextVal);
                          if (!isValidMobileNumber(nextVal)) {
                            setMatchedCustomer(null);
                          }
                        }}
                        placeholder="9876543210"
                        className="pl-9 font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <FieldLabel htmlFor="adm-bk-name">Customer full name</FieldLabel>
                    <div className="relative">
                      <User
                        className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
                        strokeWidth={1.5}
                      />
                      <Input
                        id="adm-bk-name"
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

                {isValidMobileNumber(normalizeMobileNumber(customerMobile)) && (
                  <div
                    className={`rounded-[8px] border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
                      matchedCustomer
                        ? 'border-[#285943]/25 bg-[#285943]/6 text-[#1E2420]'
                        : 'border-[#1E2420]/10 bg-[#F5F2E9] text-[#525B55]'
                    }`}
                  >
                    {lookupLoading ? (
                      <span>Checking customer profile...</span>
                    ) : matchedCustomer ? (
                      <>
                        <div className="flex items-center gap-2 font-medium">
                          <UserCheck className="h-4 w-4 text-[#285943] shrink-0" strokeWidth={1.5} />
                          <span>
                            Returning player: {matchedCustomer.full_name} ({matchedCustomer.customer_code})
                          </span>
                        </div>
                        <Badge tone={matchedCustomer.remaining_free_minutes > 0 ? 'amber' : 'green'}>
                          {matchedCustomer.loyalty_status}
                        </Badge>
                      </>
                    ) : (
                      <div className="flex items-center gap-2">
                        <UserPlus className="h-4 w-4 text-[#707973] shrink-0" strokeWidth={1.5} />
                        <span>New customer — profile will be created on confirmation</span>
                      </div>
                    )}
                  </div>
                )}
              </Card>

              {/* Step 2: Select Gaming Station */}
              <Card className="p-5 space-y-4">
                <div className="flex items-center gap-2 text-sm font-medium text-[#1E2420]">
                  <Gamepad2 className="h-4 w-4 text-[#285943]" strokeWidth={1.5} />
                  Step 2: Select Gaming Station
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {data.stations.map((st) => {
                    const disabled = st.status === 'maintenance' || st.status === 'disabled';
                    const active = st.id === effectiveStationId;
                    const rate30 = st.effective_pricing?.rate_30min ?? 100;
                    const rate60 = st.effective_pricing?.rate_60min ?? rate30 * 2;
                    return (
                      <button
                        type="button"
                        key={st.id}
                        disabled={disabled}
                        onClick={() => {
                          if (st.id !== effectiveStationId) {
                            setSlotsLoading(true);
                            setSelectedSlotIso('');
                            setSelectedStationId(st.id);
                          }
                        }}
                        className={`text-left rounded-[10px] border p-3.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          active
                            ? 'border-[#285943] bg-[#285943]/10'
                            : 'border-[#1E2420]/12 bg-white hover:bg-[#F5F2E9]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#1E2420]">{st.name}</span>
                          <Badge
                            tone={disabled ? 'grey' : st.status === 'occupied' ? 'amber' : 'green'}
                          >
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
                          ₹{rate30}/30m · ₹{rate60}/hr
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Card>

              {/* Step 3: Date, Players, Duration & Time Slot */}
              <Card className="p-5 space-y-4">
                <div className="flex items-center gap-2 text-sm font-medium text-[#1E2420]">
                  <Clock className="h-4 w-4 text-[#285943]" strokeWidth={1.5} />
                  Step 3: Date, Players, Duration &amp; Time Slot (IST)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel htmlFor="adm-bk-date">Booking date</FieldLabel>
                    <Input
                      id="adm-bk-date"
                      type="date"
                      min={todayKey}
                      max={maxDateKey}
                      value={dateKey}
                      onChange={(e) => {
                        setSlotsLoading(true);
                        setDateKey(e.target.value);
                      }}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="adm-bk-duration">Duration</FieldLabel>
                    <Select
                      id="adm-bk-duration"
                      value={durationMinutes}
                      onChange={(e) => {
                        setSlotsLoading(true);
                        setDurationMinutes(Number(e.target.value));
                      }}
                    >
                      <option value={30}>30 Minutes</option>
                      <option value={60}>1 Hour</option>
                      <option value={90}>1.5 Hours</option>
                      <option value={120}>2 Hours</option>
                      <option value={180}>3 Hours</option>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel htmlFor="adm-bk-players">Number of players</FieldLabel>
                    <Select
                      id="adm-bk-players"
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
                      No stations are currently available for booking (all under maintenance or disabled).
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
                  <FieldLabel htmlFor="adm-bk-notes" hint="Optional">
                    Special requests / notes
                  </FieldLabel>
                  <Textarea
                    id="adm-bk-notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Extra controllers, game request, or setup note"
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
                    <span className="text-[#707973]">Customer</span>
                    <span className="font-medium text-[#1E2420]">
                      {customerName.trim() || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#707973]">Mobile</span>
                    <span className="font-mono">{customerMobile.trim() || '—'}</span>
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

                {formError && (
                  <div className="rounded-[8px] border border-[#C65D50]/30 bg-[#C65D50]/10 px-3 py-2 text-xs text-[#A74438]">
                    {formError}
                  </div>
                )}

                <Button
                  size="lg"
                  className="w-full"
                  disabled={submitting || !selectedSlotIso || !effectiveStationId}
                  onClick={handleConfirmBooking}
                >
                  {submitting ? 'Confirming...' : 'Step 5: Confirm Booking'}
                </Button>

                <p className="text-[11px] text-[#707973] text-center">
                  Desk bookings are confirmed immediately and appear in Manage Bookings for check-in
                </p>
              </Card>
            </div>
          </div>
        )
      ) : (
        /* Manage Bookings View */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'confirmed', label: 'Confirmed' },
                  { id: 'checked_in', label: 'Checked In' },
                  { id: 'completed', label: 'Completed' },
                  { id: 'cancelled', label: 'Cancelled' },
                  { id: 'rejected', label: 'Rejected' },
                ] as const
              ).map((s) => (
                <button
                  type="button"
                  key={s.id}
                  onClick={() => setStatusFilter(s.id)}
                  className={`h-8 rounded-[8px] px-3 text-xs font-medium cursor-pointer transition-colors duration-150 ${
                    statusFilter === s.id
                      ? 'bg-[#1E2420] text-[#F2EFE7]'
                      : 'bg-[#FCFBF7] border border-[#1E2420]/10 text-[#525B55] hover:bg-[#EDE9DD]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              {data.staff.role === 'admin' && (
                <Button size="sm" variant="outline" onClick={() => setPolicyOpen(true)}>Policies</Button>
              )}
              <div className="relative flex-1 sm:w-64">
                <Search
                  className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
                  strokeWidth={1.5}
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search booking ID, name, mobile"
                  className="pl-9 h-9"
                />
              </div>
              <Button
                size="sm"
                onClick={() => {
                  setConfirmedBooking(null);
                  setActiveTab('book');
                }}
              >
                <CalendarPlus className="h-4 w-4" strokeWidth={1.5} /> New booking
              </Button>
            </div>
          </div>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-xs font-medium text-[#525B55]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Booking ID</th>
                    <th className="px-4 py-3 font-medium">Customer</th>
                    <th className="px-4 py-3 font-medium">Station</th>
                    <th className="px-4 py-3 font-medium">Date &amp; slot (IST)</th>
                    <th className="px-4 py-3 font-medium">Duration / players</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Payment</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2420]/8">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-[#707973]">
                        Loading bookings...
                      </td>
                    </tr>
                  ) : bookings.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-[#707973]">
                        <CalendarClock
                          className="h-4 w-4 mx-auto mb-2 text-[#707973]"
                          strokeWidth={1.5}
                        />
                        No bookings in this view
                      </td>
                    </tr>
                  ) : (
                    bookings.map((b) => (
                      <tr key={b.id} className="hover:bg-[#F5F2E9]/50">
                        <td className="px-4 py-3 font-mono font-medium">
                          <div>{b.booking_code}</div>
                          <span className="text-[11px] font-sans text-[#707973] capitalize">
                            {b.source}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#1E2420]">
                            {b.customer_id ? (
                              <Link
                                href={`/customers/${b.customer_id}`}
                                className="hover:text-[#285943] hover:underline"
                              >
                                {b.customer_name}
                              </Link>
                            ) : (
                              b.customer_name
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-[#707973]">
                            {b.customer_phone || '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#1E2420]">{b.station_name}</div>
                          <div className="text-xs text-[#707973]">{b.category_name}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          <div>{formatISTDate(b.scheduled_start_at)}</div>
                          <div className="text-[#525B55]">
                            {formatISTTime(b.scheduled_start_at)} –{' '}
                            {formatISTTime(b.scheduled_end_at)}
                          </div>
                          {b.show_up_by && <div>Show up by {formatISTDateTime(b.show_up_by)}</div>}
                          {b.checked_in_at && <div>Checked in {formatISTDateTime(b.checked_in_at)}</div>}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div>{b.duration_minutes} min</div>
                          <div className="text-[11px] text-[#707973]">
                            {b.player_count || 1}{' '}
                            {(b.player_count || 1) === 1 ? 'Person' : 'People'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={statusTone(b.status)} className="capitalize">
                            {b.status.replace('_', ' ')}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono font-medium tabular-nums">
                            {formatINR(b.estimated_price)}
                          </div>
                          <div className="text-[11px] text-[#707973] capitalize">
                            {b.payment_status.replace('_', ' ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {b.status === 'pending' && (
                              <>
                                <Button
                                  size="xs"
                                  disabled={busyId === b.id}
                                  onClick={() => handleStatusChange(b, 'confirmed')}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} /> Confirm
                                </Button>
                                <Button
                                  size="xs"
                                  variant="danger"
                                  disabled={busyId === b.id}
                                  onClick={() => handleStatusChange(b, 'rejected')}
                                >
                                  Reject
                                </Button>
                              </>
                            )}
                            {(b.status === 'confirmed' || b.status === 'pending') && (
                              <Button
                                size="xs"
                                variant={b.status === 'confirmed' ? 'primary' : 'outline'}
                                disabled={busyId === b.id}
                                onClick={() => handleCheckIn(b)}
                              >
                                <Play className="h-3.5 w-3.5" strokeWidth={1.5} /> Check In
                              </Button>
                            )}
                            {(b.status === 'confirmed' || b.status === 'pending') && (
                              <Button
                                size="xs"
                                variant="outline"
                                className="text-[#707973] hover:text-[#C65D50]"
                                disabled={busyId === b.id}
                                onClick={() => handleStatusChange(b, 'cancelled')}
                                title="Cancel booking"
                              >
                                <XCircle className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </Button>
                            )}
                            {data.staff.role === 'admin' && (b.can_shift || !!b.shift_count) && (
                              <Button size="xs" variant="outline" onClick={() => setShiftBooking(b)}>
                                {b.can_shift ? 'Reschedule' : 'Shift history'}
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => setDetailBooking(b)}
                              title="View details"
                            >
                              <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </Button>
                          </div>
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

      {policyOpen && <PolicyModal onClose={() => setPolicyOpen(false)} onSaved={() => {
        setPolicyOpen(false);
        void loadBookings();
        void loadSlots();
        void refresh();
        notify('Policies saved', 'success');
      }} />}
      {shiftBooking && <ShiftModal key={shiftBooking.id} booking={shiftBooking}
        onClose={() => setShiftBooking(null)} onShifted={() => {
          setShiftBooking(null);
          void loadBookings();
          void refresh();
          notify('Booking rescheduled', 'success');
        }} />}

      {/* Booking Detail Modal */}
      <Modal
        open={Boolean(detailBooking)}
        onClose={() => setDetailBooking(null)}
        title={detailBooking ? `Booking ${detailBooking.booking_code}` : 'Booking Details'}
        subtitle={
          detailBooking ? `${detailBooking.station_name} · ${detailBooking.source}` : undefined
        }
        maxWidth="max-w-md"
      >
        {detailBooking && (
          <div className="space-y-3 text-xs">
            <div className="rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9] p-4 space-y-2">
              <div className="flex justify-between">
                <span className="text-[#707973]">Customer</span>
                <span className="font-medium text-[#1E2420]">{detailBooking.customer_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Mobile</span>
                <span className="font-mono">{detailBooking.customer_phone || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Station</span>
                <span className="font-medium">{detailBooking.station_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Slot (IST)</span>
                <span className="font-mono tabular-nums">
                  {formatISTDateTime(detailBooking.scheduled_start_at)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Duration / Players</span>
                <span className="font-mono">
                  {detailBooking.duration_minutes}m · {detailBooking.player_count || 1}P
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Estimated price</span>
                <span className="font-mono font-medium text-[#285943]">
                  {formatINR(detailBooking.estimated_price)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707973]">Status</span>
                <Badge tone={statusTone(detailBooking.status)} className="capitalize">
                  {detailBooking.status.replace('_', ' ')}
                </Badge>
              </div>
              {detailBooking.notes && (
                <div className="pt-2 border-t border-[#1E2420]/10 text-[#525B55]">
                  Notes: {detailBooking.notes}
                </div>
              )}
              {detailBooking.cancel_reason && (
                <div className="pt-2 border-t border-[#1E2420]/10 text-[#A74438]">
                  Cancel reason: {detailBooking.cancel_reason}
                </div>
              )}
            </div>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => setDetailBooking(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
