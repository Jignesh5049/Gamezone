'use client';

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, Play, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { StationCard } from '@/components/stations/station-card';
import { useGameZone } from '@/context/gamezone-context';
import { formatINR } from '@/lib/utils';

export default function GamingStationsPage() {
  const { data, openStartModal } = useGameZone();
  const [selectedCat, setSelectedCat] = React.useState<string>('all');
  const [statusFilter, setStatusFilter] = React.useState<string>('all');

  const summary = data.todaySummary;

  const visibleCategories =
    selectedCat === 'all'
      ? data.categories
      : data.categories.filter((c) => c.id === selectedCat);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
            Gaming stations
          </h1>
          <p className="text-sm text-[#525B55] mt-1">
            7 dedicated stations with independent live timers and availability
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => openStartModal()}>
            <Play className="h-4 w-4" strokeWidth={1.5} />
            Start session
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => openStartModal({ groupMode: true })}
          >
            <Users className="h-4 w-4 text-[#707973]" strokeWidth={1.5} />
            Group session
          </Button>
        </div>
      </div>

      {/* Compact Floor & Daily Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[#1E2420]/10 bg-[#FCFBF7] p-4">
          <div className="text-xs text-[#707973]">Occupied</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#1E2420] mt-2 tabular-nums">
            {summary.occupiedStations}/{summary.totalStations}
          </div>
        </div>
        <div className="rounded-xl border border-[#1E2420]/10 bg-[#FCFBF7] p-4">
          <div className="text-xs text-[#707973]">Available</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#1E2420] mt-2 tabular-nums">
            {summary.availableStations}
          </div>
        </div>
        <div className="rounded-xl border border-[#1E2420]/10 bg-[#FCFBF7] p-4">
          <div className="text-xs text-[#707973]">Active timers</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#1E2420] mt-2 tabular-nums">
            {summary.activeSessionsCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#1E2420]/10 bg-[#FCFBF7] p-4">
          <div className="text-xs text-[#707973]">Today&apos;s revenue</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#285943] mt-2 tabular-nums">
            {formatINR(summary.todayRevenue)}
          </div>
        </div>
      </div>

      {summary.pendingPaymentsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B77922]/35 bg-[#B77922]/10 px-4 py-3 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-[#1E2420]">
            <AlertTriangle className="h-4 w-4 text-[#8E5B13]" strokeWidth={1.5} />
            {summary.pendingPaymentsCount} session{summary.pendingPaymentsCount > 1 ? 's' : ''} with pending payment ({formatINR(summary.pendingPaymentsAmount)})
          </span>
          <Link href="/sessions?paymentStatus=unpaid">
            <Button size="xs" variant="amber">
              View pending
            </Button>
          </Link>
        </div>
      )}

      {/* Category & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E2420]/10 bg-[#FCFBF7] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedCat('all')}
            className={`h-8 rounded-[8px] px-3 text-xs font-medium cursor-pointer transition-colors duration-150 ${
              selectedCat === 'all'
                ? 'bg-[#1E2420] text-[#F2EFE7]'
                : 'bg-[#F5F2E9] text-[#525B55] hover:bg-[#EDE9DD]'
            }`}
          >
            All stations ({data.stations.length})
          </button>
          {data.categories.map((cat) => {
            const count = data.stations.filter((s) => s.category_id === cat.id).length;
            return (
              <button
                type="button"
                key={cat.id}
                onClick={() => setSelectedCat(cat.id)}
                className={`h-8 rounded-[8px] px-3 text-xs font-medium cursor-pointer transition-colors duration-150 ${
                  selectedCat === cat.id
                    ? 'bg-[#285943] text-[#FCFBF7]'
                    : 'bg-[#F5F2E9] text-[#525B55] hover:bg-[#EDE9DD]'
                }`}
              >
                {cat.name} ({count})
              </button>
            );
          })}
        </div>

        <div className="w-44">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 text-xs"
          >
            <option value="all">All statuses</option>
            <option value="available">Available only</option>
            <option value="occupied">Occupied only</option>
            <option value="maintenance">Maintenance / disabled</option>
          </Select>
        </div>
      </div>

      {/* Stations Grouped by Category */}
      <div className="space-y-8">
        {visibleCategories.map((cat) => {
          const stations = data.stations.filter((st) => {
            if (st.category_id !== cat.id) return false;
            if (statusFilter === 'all') return true;
            if (statusFilter === 'maintenance') {
              return st.status === 'maintenance' || st.status === 'disabled';
            }
            return st.status === statusFilter;
          });

          if (stations.length === 0) return null;

          return (
            <section key={cat.id} className="space-y-4">
              <div className="flex items-baseline justify-between border-b border-[#1E2420]/10 pb-2">
                <div>
                  <h2 className="text-base font-medium text-[#1E2420]">{cat.name}</h2>
                  {cat.description && (
                    <p className="text-xs text-[#707973] mt-0.5">{cat.description}</p>
                  )}
                </div>
                <span className="font-mono text-xs text-[#525B55] tabular-nums">
                  {stations.filter((x) => x.status === 'available').length} available /{' '}
                  {stations.length} total
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {stations.map((st) => (
                  <StationCard key={st.id} station={st} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
