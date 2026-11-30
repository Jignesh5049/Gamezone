'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export function LoyaltyHourBars({
  paidMinutes,
  targetMinutes = 420,
  variant = 'light',
}: {
  paidMinutes: number;
  targetMinutes?: number;
  variant?: 'light' | 'dark';
}) {
  const totalHours = Math.max(1, Math.round(targetMinutes / 60));
  const completedBands = Math.floor(paidMinutes / targetMinutes);
  const cycleMinutes =
    paidMinutes > 0 && paidMinutes % targetMinutes === 0 && completedBands > 0
      ? targetMinutes
      : paidMinutes % targetMinutes;

  const isDark = variant === 'dark';

  return (
    <div className="space-y-1.5" aria-label={`Monthly loyalty progress: ${totalHours} hour segments`}>
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {Array.from({ length: totalHours }, (_, i) => {
          const hourMinutes = Math.max(0, Math.min(60, cycleMinutes - i * 60));
          const fillPct = Math.round((hourMinutes / 60) * 100);
          const completed = hourMinutes >= 60;
          const inProgress = hourMinutes > 0 && hourMinutes < 60;

          return (
            <div
              key={i}
              title={`Hour ${i + 1}: ${hourMinutes} / 60 min`}
              className="flex flex-col items-center gap-1"
            >
              <div
                className={cn(
                  'h-3 w-full rounded-full overflow-hidden',
                  isDark ? 'bg-[#F2EFE7]/12' : 'bg-[#1E2420]/10'
                )}
              >
                <div
                  className={cn(
                    'h-full w-full origin-left rounded-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
                    isDark
                      ? completed
                        ? 'bg-[#7EC49E]'
                        : 'bg-[#D89B45]'
                      : completed
                        ? 'bg-[#285943]'
                        : 'bg-[#4D8A6B]'
                  )}
                  style={{ transform: `scaleX(${fillPct / 100})` }}
                />
              </div>
              <span
                className={cn(
                  'font-mono text-[11px] leading-none tabular-nums',
                  completed
                    ? isDark
                      ? 'text-[#7EC49E] font-medium'
                      : 'text-[#285943] font-medium'
                    : inProgress
                      ? isDark
                        ? 'text-[#D89B45] font-medium'
                        : 'text-[#1E2420] font-medium'
                      : isDark
                        ? 'text-[#8B958D]'
                        : 'text-[#707973]'
                )}
              >
                {i + 1}h
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
