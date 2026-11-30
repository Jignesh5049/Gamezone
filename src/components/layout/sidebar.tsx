'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Award,
  BarChart3,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileSpreadsheet,
  Gamepad2,
  IndianRupee,
  LogOut,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { useGameZone } from '@/context/gamezone-context';
import { cn } from '@/lib/utils';

export const NAV_ITEMS = [
  { href: '/', label: 'Gaming Stations', icon: Gamepad2, badgeKey: 'live' as const },
  { href: '/sessions', label: 'All Sessions', icon: ClipboardList },
  { href: '/customers', label: 'Customers', icon: Users },
  { href: '/loyalty', label: 'Loyalty Program', icon: Award },
  { href: '/bookings', label: 'Bookings', icon: CalendarClock },
  { href: '/pricing', label: 'Pricing', icon: IndianRupee },
  { href: '/analytics', label: 'Revenue & Analytics', icon: BarChart3 },
  { href: '/inventory', label: 'Inventory & Maintenance', icon: Wrench },
  { href: '/reports', label: 'Reports', icon: FileSpreadsheet },
];

const MOBILE_BOTTOM_HREFS = new Set(['/', '/bookings', '/customers', '/analytics']);

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const pathname = usePathname();
  const { data, soundEnabled, toggleSound, logout } = useGameZone();
  const liveCount = data.activeSessions.length;

  const renderNavContent = (isMobileDrawer: boolean) => {
    const isCollapsed = !isMobileDrawer && collapsed;
    const items = isMobileDrawer
      ? NAV_ITEMS.filter((item) => !MOBILE_BOTTOM_HREFS.has(item.href))
      : NAV_ITEMS;

    return (
      <div className="flex h-full flex-col bg-[#1B211E] text-[#F2EFE7] select-none">
        {/* Brand Header */}
        <div className="flex h-14 items-center justify-between border-b border-[#F2EFE7]/8 px-4 shrink-0">
          <Link href="/" className="flex items-center gap-2.5 min-w-0" onClick={onCloseMobile}>
            {isCollapsed ? (
              <div className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#285943] font-mono text-xs font-semibold tracking-tight text-[#F2EFE7]">
                BZ
              </div>
            ) : (
              <Image
                src="/bookmyzone-logo-light.png"
                alt="BookMyZone"
                width={606}
                height={100}
                loading="eager"
                className="h-6 w-auto object-contain"
              />
            )}
          </Link>
          {!isMobileDrawer ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden lg:flex h-8 w-8 items-center justify-center rounded-[8px] text-[#8B958D] transition-colors duration-150 hover:bg-[#262E2A] hover:text-[#F2EFE7] cursor-pointer"
              aria-label="Toggle sidebar"
            >
              {collapsed ? (
                <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <ChevronLeft className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={onCloseMobile}
              className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#8B958D] transition-colors duration-150 hover:bg-[#262E2A] hover:text-[#F2EFE7] cursor-pointer"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {isMobileDrawer && (
            <div className="px-3 pb-1.5 text-xs font-medium text-[#8B958D]">
              More
            </div>
          )}
          {items.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onCloseMobile}
                title={isCollapsed ? item.label : undefined}
                className={cn(
                  'flex h-10 lg:h-9 items-center gap-2.5 rounded-[8px] px-3 text-sm transition-[color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  active
                    ? 'bg-[#262E2A] text-[#F2EFE7] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-[#B4BCB5] font-normal hover:bg-[#262E2A]/70 hover:text-[#F2EFE7]',
                  isCollapsed && 'justify-center px-2'
                )}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    active ? 'text-[#7EC49E]' : 'text-[#8B958D]'
                  )}
                  strokeWidth={1.5}
                />
                {!isCollapsed && <span className="flex-1 truncate">{item.label}</span>}
                {!isCollapsed && item.badgeKey === 'live' && liveCount > 0 && (
                  <span className="font-mono text-xs text-[#F2EFE7]/80 tabular-nums">
                    {liveCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Footer Status & Mobile Actions */}
        {!isCollapsed && (
          <div className="border-t border-[#F2EFE7]/8 px-4 py-4 text-xs text-[#8B958D] space-y-2.5">
            <div className="flex items-center justify-between">
              <span>Occupied stations</span>
              <span className="font-mono font-medium text-[#F2EFE7] tabular-nums">
                {data.todaySummary.occupiedStations}/{data.todaySummary.totalStations}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Timezone</span>
              <span className="font-mono text-[#B4BCB5]">IST (UTC+5:30)</span>
            </div>
            <Link
              href="/book"
              target="_blank"
              rel="noopener noreferrer"
              onClick={onCloseMobile}
              className="mt-1 flex h-8 w-full items-center justify-center gap-2 rounded-[8px] border border-[#F2EFE7]/10 bg-[#262E2A] px-3 text-xs font-medium text-[#F2EFE7] transition-colors duration-150 hover:bg-[#313B36]"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[#7EC49E]" strokeWidth={1.5} />
              Customer Booking Portal
            </Link>

            {isMobileDrawer && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={toggleSound}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-[8px] border border-[#F2EFE7]/10 bg-[#262E2A] px-2 text-xs text-[#F2EFE7] hover:bg-[#313B36] cursor-pointer"
                >
                  {soundEnabled ? (
                    <Volume2 className="h-3.5 w-3.5 text-[#7EC49E]" strokeWidth={1.5} />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5 text-[#8B958D]" strokeWidth={1.5} />
                  )}
                  <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCloseMobile();
                    void logout();
                  }}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-[8px] border border-[#C65D50]/30 bg-[#C65D50]/15 px-2 text-xs text-[#F2EFE7] hover:bg-[#C65D50]/25 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5 text-[#E58D82]" strokeWidth={1.5} />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <aside
        className={cn(
          'hidden lg:block shrink-0 border-r border-[#F2EFE7]/8 no-print',
          collapsed ? 'w-[64px]' : 'w-[240px]'
        )}
      >
        <div className="sticky top-0 h-screen">{renderNavContent(false)}</div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden no-print">
          <div className="fixed inset-0 bg-[#1E2420]/55 backdrop-blur-[2px]" onClick={onCloseMobile} />
          <div className="relative z-10 h-full w-72 max-w-[82vw] shadow-2xl">
            {renderNavContent(true)}
          </div>
        </div>
      )}
    </>
  );
}
