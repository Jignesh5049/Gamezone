'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Award, CalendarCheck, CalendarPlus, Home, LogIn, LogOut, User } from 'lucide-react';
import { useCustomerPortal } from '@/context/customer-portal-context';
import { cn } from '@/lib/utils';

const PORTAL_NAV = [
  { href: '/book', label: 'Stations', icon: Home, exact: true },
  { href: '/book/reserve', label: 'Book Now', icon: CalendarPlus, exact: false },
  { href: '/book/bookings', label: 'My Bookings', icon: CalendarCheck, exact: false },
  { href: '/book/rewards', label: 'My Rewards', icon: Award, exact: false },
  { href: '/book/profile', label: 'Profile', icon: User, exact: false },
];

export function PortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { customer, logout } = useCustomerPortal();

  const isActive = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="min-h-screen bg-[#F5F2E9] text-[#1E2420] flex flex-col">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-[#1E2420]/10 bg-[#FCFBF7]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 gap-4">
          <Link href="/book" className="flex items-center min-w-0">
            <Image
              src="/bookmyzone-logo.png"
              alt="BookMyZone"
              width={606}
              height={100}
              loading="eager"
              className="h-6 sm:h-7 w-auto object-contain"
            />
          </Link>

          <nav className="hidden md:flex items-center gap-1">
            {PORTAL_NAV.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href, item.exact);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex h-9 items-center gap-2 rounded-[8px] px-3 text-xs font-medium transition-colors',
                    active
                      ? 'bg-[#1E2420] text-[#F2EFE7]'
                      : 'text-[#525B55] hover:bg-[#EDE9DD] hover:text-[#1E2420]'
                  )}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {customer ? (
              <>
                <Link
                  href="/book/profile"
                  className="hidden sm:flex items-center gap-2 rounded-[8px] border border-[#1E2420]/12 bg-white px-3 py-1.5 text-xs"
                >
                  <span className="h-2 w-2 rounded-full bg-[#285943]" />
                  <span className="font-medium text-[#1E2420]">{customer.full_name}</span>
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className="flex h-9 items-center gap-1.5 rounded-[8px] border border-[#1E2420]/12 bg-white px-3 text-xs font-medium text-[#525B55] hover:bg-[#EDE9DD] hover:text-[#1E2420] cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </>
            ) : (
              <Link
                href="/book/login"
                className="flex h-9 items-center gap-1.5 rounded-[8px] bg-[#285943] px-3.5 text-xs font-medium text-[#FCFBF7] hover:bg-[#214A37]"
              >
                <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />
                Login / Register
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-6 sm:py-8 pb-24 md:pb-12">
        {children}
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 md:hidden border-t border-[#1E2420]/10 bg-[#FCFBF7] px-2 py-1.5 flex items-center justify-around">
        {PORTAL_NAV.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href, item.exact);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex flex-col items-center justify-center rounded-[8px] px-2 py-1.5 text-[11px] font-medium min-w-[56px]',
                active ? 'text-[#285943] bg-[#285943]/10' : 'text-[#707973]'
              )}
            >
              <Icon className="h-4 w-4 mb-0.5" strokeWidth={1.5} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
