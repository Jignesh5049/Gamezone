'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { apiFetch } from '@/lib/api-client';
import { formatISTDateTime, getISTDateKey } from '@/lib/timezone';
import type { AvailabilitySlot, BookingRecord } from '@/lib/types';

type ShiftOptions = {
  minDate: string;
  maxDate: string;
  blockedReason?: string;
  durationMinutes: number;
  stations: { id: string; name: string }[];
  slots: AvailabilitySlot[];
  history: {
    id: string;
    previous_start_at: string;
    previous_end_at: string;
    new_start_at: string;
    new_end_at: string;
    initiator_type: string;
    shifted_at: string;
    reason: string;
  }[];
};

export function ShiftModal({ booking, portal, onClose, onShifted }: {
  booking: BookingRecord;
  portal?: boolean;
  onClose: () => void;
  onShifted: () => void;
}) {
  const endpoint = `/api/${portal ? 'portal/' : ''}bookings/${booking.id}/shift`;
  const [date, setDate] = React.useState(getISTDateKey);
  const [stationId, setStationId] = React.useState(booking.station_id);
  const [options, setOptions] = React.useState<ShiftOptions>();
  const [startAt, setStartAt] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [revision, setRevision] = React.useState(0);

  React.useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ date, stationId });
    apiFetch<ShiftOptions>(`${endpoint}?${query}`, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setOptions(result);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOptions((previous) => previous && { ...previous, slots: [] });
          setError(err.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [endpoint, date, stationId, revision]);

  const resetSearch = () => {
    setStartAt('');
    setError('');
    setLoading(true);
  };

  const confirm = async () => {
    setSaving(true);
    setError('');
    try {
      await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          stationId, startAt, reason,
          expectedStartAt: booking.scheduled_start_at,
          expectedStationId: booking.station_id,
          expectedShiftCount: booking.shift_count ?? 0,
        }),
      });
      onShifted();
    } catch (err) {
      setStartAt('');
      setError(err instanceof Error ? err.message : 'Shift failed');
      setLoading(true);
      setRevision((value) => value + 1);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Reschedule ${booking.booking_code}`} maxWidth="max-w-xl">
      <div className="space-y-4 text-sm">
        <p>{formatISTDateTime(booking.scheduled_start_at)} IST · {options?.durationMinutes ?? booking.duration_minutes} min</p>
        {options?.blockedReason ? <p>{options.blockedReason}</p> : (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <label>New date (IST)
                <Input type="date" value={date} min={options?.minDate} max={options?.maxDate} disabled={saving}
                  onChange={(event) => {
                    if (!event.target.value) return;
                    resetSearch();
                    setDate(event.target.value);
                  }} />
              </label>
              <label>Station
                <select className="block h-9 w-full rounded-lg border border-black/15 bg-white px-2" value={stationId}
                  disabled={saving || !options} onChange={(event) => {
                    resetSearch();
                    setStationId(event.target.value);
                  }}>
                  {(options?.stations ?? [{ id: booking.station_id, name: booking.station_name ?? booking.station_id }])
                    .map((station) => <option key={station.id} value={station.id}>{station.name}</option>)}
                </select>
              </label>
            </div>
            {loading ? <p>Checking availability…</p> : (
              <label>New time (IST)
                <select className="block h-9 w-full rounded-lg border border-black/15 bg-white px-2" value={startAt}
                  disabled={saving || !options?.slots.length} onChange={(event) => setStartAt(event.target.value)}>
                  <option value="">{options?.slots.length ? 'Choose a time' : 'No remaining times on this date'}</option>
                  {options?.slots.map((slot) => (
                    <option key={slot.startIso} value={slot.startIso} disabled={!slot.available}>
                      {slot.label} · {slot.available ? 'Fully available' : slot.continuousMinutes ? `${slot.continuousMinutes} min available` : 'Unavailable'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">Reason
              <Input value={reason} maxLength={500} disabled={saving} onChange={(event) => setReason(event.target.value)} />
            </label>
            <Button disabled={!startAt || !reason.trim() || saving || loading} onClick={confirm}>
              {saving ? 'Rescheduling…' : 'Confirm shift'}
            </Button>
          </>
        )}
        {error && <p role="alert" className="text-[#A74438]">{error}</p>}
        {!!options?.history.length && (
          <details>
            <summary>Shift history</summary>
            <ul className="mt-2 space-y-2 text-xs">
              {options.history.map((shift) => (
                <li key={shift.id}>
                  <div className="font-mono break-all">{shift.id}</div>
                  <div>{formatISTDateTime(shift.previous_start_at)}–{formatISTDateTime(shift.previous_end_at)}</div>
                  <div>Moved to {formatISTDateTime(shift.new_start_at)}–{formatISTDateTime(shift.new_end_at)} IST</div>
                  <div>{shift.initiator_type} · {formatISTDateTime(shift.shifted_at)} · {shift.reason}</div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Modal>
  );
}
