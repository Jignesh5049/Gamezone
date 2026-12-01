'use client';

import * as React from 'react';
import { ShiftModal } from '@/components/bookings/shift-modal';
import Link from 'next/link';
import { CalendarCheck, CalendarPlus, LogIn, XCircle } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCustomerPortal } from '@/context/customer-portal-context';
import { apiFetch } from '@/lib/api-client';
import { formatISTDate, formatISTDateTime, formatISTTime } from '@/lib/timezone';
import { formatINR } from '@/lib/utils';
import type { BookingRecord } from '@/lib/types';

export default function PortalMyBookingsPage() {
  const { customer, loading: authLoading, notify } = useCustomerPortal();
  const [shiftBooking, setShiftBooking] = React.useState<BookingRecord | null>(null);
  const [bookings, setBookings] = React.useState<BookingRecord[]>([]);
  const [cutoffMinutes, setCutoffMinutes] = React.useState(30);
  const [loading, setLoading] = React.useState(true);
  const [cancellingId, setCancellingId] = React.useState<string | null>(null);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  const loadBookings = React.useCallback(async () => {
    if (!customer) return;
    try {
      const res = await apiFetch<{
        bookings: BookingRecord[];
        cancellationCutoffMinutes: number;
      }>('/api/portal/bookings');
      setBookings(res.bookings);
      setCutoffMinutes(res.cancellationCutoffMinutes);
    } finally {
      setLoading(false);
    }
  }, [customer]);

  React.useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  React.useEffect(() => {
    if (!customer) return;
    let active = true;
    apiFetch<{
      bookings: BookingRecord[];
      cancellationCutoffMinutes: number;
    }>('/api/portal/bookings')
      .then((res) => {
        if (!active) return;
        setBookings(res.bookings);
        setCutoffMinutes(res.cancellationCutoffMinutes);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [customer]);

  const handleCancel = async (b: BookingRecord) => {
    setCancellingId(b.id);
    try {
      await apiFetch(`/api/portal/bookings/${b.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by customer online' }),
      });
      notify(`Cancelled booking ${b.booking_code}`, 'info');
      await loadBookings();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel booking', 'error');
    } finally {
      setCancellingId(null);
    }
  };

  if (!authLoading && !customer) {
    return (
      <div className="mx-auto max-w-lg py-6">
        <Card className="p-8 text-center space-y-4">
          <LogIn className="h-8 w-8 mx-auto text-[#285943]" />
          <h1 className="text-xl font-medium text-[#1E2420]">Sign in to view your bookings</h1>
          <Link href="/book/login?next=/book/bookings">
            <Button size="lg">Customer Login / Register</Button>
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
            My bookings
          </h1>
          <p className="text-sm text-[#525B55] mt-1">
            Cancellation policy: online cancellations allowed up to {cutoffMinutes} minutes before start time
          </p>
        </div>
        <Link href="/book/reserve">
          <Button size="sm">
            <CalendarPlus className="h-4 w-4" /> New booking
          </Button>
        </Link>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-[#707973]">Loading your bookings...</Card>
      ) : bookings.length === 0 ? (
        <Card className="p-10 text-center space-y-3">
          <CalendarCheck className="h-8 w-8 mx-auto text-[#707973]" strokeWidth={1.5} />
          <div className="text-sm font-medium text-[#1E2420]">No bookings yet</div>
          <p className="text-xs text-[#525B55]">
            Reserve a PS5, PC, Steering Wheel Sim, or VR station online in seconds
          </p>
          <Link href="/book/reserve">
            <Button size="sm">Book a Station</Button>
          </Link>
        </Card>
      ) : (
        <div className="space-y-3">
          {bookings.map((b) => {
            const canCancel =
              (b.status === 'pending' || b.status === 'confirmed') &&
              Date.parse(b.scheduled_start_at) - nowMs >= cutoffMinutes * 60_000;

            const isLate = (b.status === 'pending' || b.status === 'confirmed') &&
              Boolean(b.show_up_by && nowMs > Date.parse(b.show_up_by));

            return (
              <Card key={b.id} className="p-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium text-[#285943]">
                        {b.booking_code}
                      </span>
                      <Badge
                        tone={
                          b.status === 'confirmed'
                            ? 'green'
                            : b.status === 'pending' || b.status === 'checked_in'
                              ? 'amber'
                              : b.status === 'rejected'
                                ? 'red'
                                : 'grey'
                        }
                        className="capitalize"
                      >
                        {b.status.replace('_', ' ')}
                      </Badge>
                    </div>
                    <div className="text-base font-medium text-[#1E2420]">{b.station_name}</div>
                    <div className="text-xs text-[#525B55] font-mono">
                      {formatISTDate(b.scheduled_start_at)} · {formatISTTime(b.scheduled_start_at)} –{' '}
                      {formatISTTime(b.scheduled_end_at)} IST · {b.duration_minutes}m ·{' '}
                      {b.player_count} {b.player_count === 1 ? 'Player' : 'Players'}
                    </div>
                    {b.show_up_by && <p className="text-xs">Show up by {formatISTDateTime(b.show_up_by)} IST</p>}
                    {b.checked_in_at && <p className="text-xs">Checked in {formatISTDateTime(b.checked_in_at)} IST</p>}
                    {isLate && <p className="text-xs text-[#A74438]">Grace period elapsed. {b.can_shift ? 'Reschedule or contact the booking desk.' : 'Contact the booking desk to resolve your booking.'}</p>}
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2">
                    <div className="font-mono text-lg font-medium text-[#1E2420] tabular-nums">
                      {formatINR(b.estimated_price)}
                    </div>
                    {(b.can_shift || !!b.shift_count) && (
                      <Button size="xs" variant="outline" onClick={() => setShiftBooking(b)}>
                        {b.can_shift ? 'Reschedule' : 'Shift history'}
                      </Button>
                    )}
                    {(b.status === 'pending' || b.status === 'confirmed') && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!canCancel || cancellingId === b.id}
                        onClick={() => handleCancel(b)}
                        title={
                          canCancel
                            ? 'Cancel booking'
                            : `Cannot cancel within ${cutoffMinutes}m of start`
                        }
                      >
                        <XCircle className="h-3.5 w-3.5 text-[#C65D50]" />
                        {cancellingId === b.id ? 'Cancelling...' : 'Cancel booking'}
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {shiftBooking && <ShiftModal key={shiftBooking.id} portal booking={shiftBooking}
        onClose={() => setShiftBooking(null)} onShifted={() => {
          setShiftBooking(null);
          void loadBookings();
          notify('Booking rescheduled', 'success');
        }} />}
    </div>
  );
}
