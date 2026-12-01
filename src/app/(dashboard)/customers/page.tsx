'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Download, Gift, Search, UserCheck, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useGameZone } from '@/context/gamezone-context';
import { apiFetch } from '@/lib/api-client';
import { formatMobileNumber } from '@/lib/phone';
import { formatHoursDecimal, formatMinutesReadable } from '@/lib/timer';
import { formatISTDateTime } from '@/lib/timezone';
import { formatINR } from '@/lib/utils';
import type { CustomerProfileSummary } from '@/lib/types';

type CustomerFilter = 'all' | 'new' | 'eligible' | 'free_hours';

export default function CustomersPage() {
  const router = useRouter();
  const { data } = useGameZone();

  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<CustomerFilter>('all');
  const [customers, setCustomers] = React.useState<CustomerProfileSummary[]>([]);
  const [allCustomers, setAllCustomers] = React.useState<CustomerProfileSummary[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let active = true;
    const sp = new URLSearchParams({ filter });
    if (search.trim()) sp.set('search', search.trim());

    Promise.all([
      apiFetch<{ customers: CustomerProfileSummary[] }>(`/api/customers?${sp.toString()}`),
      apiFetch<{ customers: CustomerProfileSummary[] }>('/api/customers?filter=all'),
    ])
      .then(([filteredRes, allRes]) => {
        if (!active) return;
        setCustomers(filteredRes.customers);
        setAllCustomers(allRes.customers);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [filter, search, data.serverNow]);

  const totalCustomers = allCustomers.length;
  const regularCount = allCustomers.filter(
    (c) => c.total_visits >= 3 || c.loyalty_status === 'Regular' || c.loyalty_status === 'VIP'
  ).length;
  const newCount = allCustomers.filter((c) => c.total_visits <= 1).length;
  const freeHoursTotal = allCustomers.reduce((s, c) => s + c.remaining_free_minutes, 0);

  const loyaltyTone = (status: CustomerProfileSummary['loyalty_status']) => {
    if (status === 'VIP') return 'charcoal';
    if (status === 'Reward Unlocked') return 'amber';
    if (status === 'Regular') return 'green';
    if (status === 'Active') return 'outline';
    return 'grey';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
            Customers
          </h1>
          <p className="text-sm text-[#525B55] mt-1">
            Unified player profiles, visit history, gameplay hours, and loyalty balances
          </p>
        </div>

        <a href="/api/exports?type=customers">
          <Button size="sm" variant="outline">
            <Download className="h-4 w-4 text-[#707973]" strokeWidth={1.5} />
            Export CSV
          </Button>
        </a>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Total customers</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#1E2420] mt-2 tabular-nums">
            {totalCustomers}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Regular customers</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#285943] mt-2 tabular-nums">
            {regularCount}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">New customers</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#1E2420] mt-2 tabular-nums">
            {newCount}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Available free hours</div>
          <div className="font-mono text-[28px] leading-none font-medium text-[#8E5B13] mt-2 tabular-nums">
            {formatMinutesReadable(freeHoursTotal)}
          </div>
        </Card>
      </div>

      {/* Search & Filters */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative w-full lg:max-w-sm">
            <Search
              className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
              strokeWidth={1.5}
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, mobile number, or ID"
              className="pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: 'All Customers' },
                { id: 'new', label: 'New Customers' },
                { id: 'eligible', label: 'Eligible for Rewards' },
                { id: 'free_hours', label: 'With Available Free Hours' },
              ] as const
            ).map((f) => (
              <button
                type="button"
                key={f.id}
                onClick={() => setFilter(f.id)}
                className={`h-8 rounded-[8px] px-3 text-xs font-medium cursor-pointer transition-colors duration-150 ${
                  filter === f.id
                    ? 'bg-[#1E2420] text-[#F2EFE7]'
                    : 'bg-[#F5F2E9] text-[#525B55] hover:bg-[#EDE9DD]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </Card>

      {/* Customers Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F5F2E9] border-b border-[#1E2420]/10 text-xs font-medium text-[#525B55]">
              <tr>
                <th className="px-4 py-3 font-medium">Customer ID</th>
                <th className="px-4 py-3 font-medium">Full Name &amp; Mobile</th>
                <th className="px-4 py-3 font-medium">Visits</th>
                <th className="px-4 py-3 font-medium">Total Gameplay</th>
                <th className="px-4 py-3 font-medium">Month Progress</th>
                <th className="px-4 py-3 font-medium">Total Spent</th>
                <th className="px-4 py-3 font-medium">Free Hours (E / U / Rem)</th>
                <th className="px-4 py-3 font-medium">Loyalty Status</th>
                <th className="px-4 py-3 font-medium">First / Last Visit (IST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2420]/8">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-[#707973]">
                    Loading customers...
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-[#707973]">
                    <Users className="h-4 w-4 mx-auto mb-2 text-[#707973]" strokeWidth={1.5} />
                    No customers found — start a session or register online to add profiles
                  </td>
                </tr>
              ) : (
                customers.map((c) => {
                  const pct = Math.min(
                    100,
                    Math.round((c.current_month_paid_minutes / c.loyalty_target_minutes) * 100)
                  );
                  return (
                    <tr
                      key={c.id}
                      onClick={() => router.push(`/customers/${c.id}`)}
                      className="hover:bg-[#F5F2E9]/70 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-medium text-[#285943]">
                        {c.customer_code}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 font-medium text-[#1E2420]">
                          <span>{c.full_name}</span>
                          {c.has_online_account && (
                            <span title="Registered online account">
                              <UserCheck className="h-3.5 w-3.5 text-[#285943]" />
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-[#707973]">
                          {formatMobileNumber(c.mobile_number)}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">{c.total_visits}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {formatHoursDecimal(c.total_gameplay_minutes)} hrs
                      </td>
                      <td className="px-4 py-3 min-w-[130px]">
                        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                          <span>{formatHoursDecimal(c.current_month_paid_minutes)} / {formatHoursDecimal(c.loyalty_target_minutes)}h</span>
                          <span>{pct}%</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-[#1E2420]/10 overflow-hidden">
                          <div
                            className="h-full w-full origin-left bg-[#285943] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                            style={{ transform: `scaleX(${pct / 100})` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-[#285943] tabular-nums">
                        {formatINR(c.total_amount_spent)}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        <div className="flex items-center gap-1 font-medium text-[#1E2420]">
                          {c.remaining_free_minutes > 0 && (
                            <Gift className="h-3.5 w-3.5 text-[#B77922]" />
                          )}
                          <span>{formatHoursDecimal(c.remaining_free_minutes)}h rem</span>
                        </div>
                        <div className="text-[11px] text-[#707973]">
                          {formatHoursDecimal(c.free_minutes_earned)}h earned ·{' '}
                          {formatHoursDecimal(c.free_minutes_used)}h used
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={loyaltyTone(c.loyalty_status)}>{c.loyalty_status}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#525B55] tabular-nums">
                        <div>First: {formatISTDateTime(c.first_visit_at)}</div>
                        <div>Last: {formatISTDateTime(c.last_visit_at)}</div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
