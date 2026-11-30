'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BarChart3, CalendarClock, Gamepad2, Users } from 'lucide-react';
import { useGameZone } from '@/context/gamezone-context';
import { cn } from '@/lib/utils';

const BOTTOM_TABS = [
  { href: '/', label: 'Stations', icon: Gamepad2, exact: true, badgeKey: 'live' as const },
  { href: '/bookings', label: 'Bookings', icon: CalendarClock, exact: false },
  { href: '/customers', label: 'Customers', icon: Users, exact: false },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, exact: false },
];

export function MobileBottomNav() {
  const pathname = usePathname();
  const { data } = useGameZone();
  const liveCount = data.activeSessions.length;

  return (
    <nav
      aria-label="Mobile primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 lg:hidden border-t border-[#1E2420]/10 bg-[#FCFBF7] shadow-[0_-4px_20px_rgba(30,36,32,0.06)] pb-[env(safe-area-inset-bottom)] no-print"
    >
      <div className="grid grid-cols-4 h-16 px-2 items-center gap-1">
        {BOTTOM_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = tab.exact
            ? pathname === tab.href
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`);

          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                'relative flex flex-col items-center justify-center rounded-xl py-1.5 px-1 transition-colors duration-150',
                active
                  ? 'bg-[#285943]/12 text-[#285943] font-medium'
                  : 'text-[#707973] hover:text-[#1E2420]'
              )}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 h-0.5 w-6 rounded-full bg-[#285943]"
                />
              )}
              <div className="relative">
                <Icon className="h-5 w-5" strokeWidth={active ? 2 : 1.5} />
                {tab.badgeKey === 'live' && liveCount > 0 && (
                  <span className="absolute -right-2.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#285943] px-1 font-mono text-[11px] font-medium text-[#FCFBF7] tabular-nums">
                    {liveCount}
                  </span>
                )}
              </div>
              <span className="mt-1 text-[11px] leading-none truncate max-w-full">
                {tab.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
