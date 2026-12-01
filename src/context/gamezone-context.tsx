'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Award } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api-client';
import { computeSessionMetrics, formatMinutesReadable } from '@/lib/timer';
import { playAlertChime } from '@/lib/sound';
import type { BootstrapPayload, LoyaltyRewardRecord, ReceiptData } from '@/lib/types';

export interface StartModalOptions {
  stationId?: string;
  groupMode?: boolean;
  bookingId?: string;
  durationMinutes?: number;
  customerName?: string;
  customerMobile?: string;
  playerCount?: number;
}

interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info' | 'celebration';
}

interface GameZoneContextValue {
  data: BootstrapPayload;
  nowMs: number;
  isSyncing: boolean;
  refresh: () => Promise<void>;
  notify: (message: string, tone?: ToastItem['tone']) => void;
  celebrateRewards: (rewards: LoyaltyRewardRecord[], customerName?: string | null) => void;
  pauseSession: (sessionId: string) => Promise<void>;
  resumeSession: (sessionId: string) => Promise<void>;
  extendSession: (sessionId: string, minutes: number) => Promise<void>;
  logout: () => Promise<void>;
  openStartModal: (opts?: StartModalOptions) => void;
  closeStartModal: () => void;
  startModalOpts: StartModalOptions | null;
  openCheckoutModal: (sessionId: string) => void;
  closeCheckoutModal: () => void;
  checkoutSessionId: string | null;
  openReceiptModal: (receipt: ReceiptData) => void;
  closeReceiptModal: () => void;
  receiptData: ReceiptData | null;
  openTransferModal: (sessionId: string) => void;
  closeTransferModal: () => void;
  transferSessionId: string | null;
  openSessionDetailModal: (sessionId: string) => void;
  closeSessionDetailModal: () => void;
  detailSessionId: string | null;
  soundEnabled: boolean;
  toggleSound: () => void;
}

const GameZoneContext = React.createContext<GameZoneContextValue | null>(null);

export function GameZoneProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [data, setData] = React.useState<BootstrapPayload | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = React.useState(0);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [isSyncing, setIsSyncing] = React.useState(false);

  const [startModalOpts, setStartModalOpts] = React.useState<StartModalOptions | null>(null);
  const [checkoutSessionId, setCheckoutSessionId] = React.useState<string | null>(null);
  const [receiptData, setReceiptData] = React.useState<ReceiptData | null>(null);
  const [transferSessionId, setTransferSessionId] = React.useState<string | null>(null);
  const [detailSessionId, setDetailSessionId] = React.useState<string | null>(null);
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);
  const [localSoundOverride, setLocalSoundOverride] = React.useState<boolean | null>(null);

  const alertedLevelsRef = React.useRef<Map<string, string>>(new Map());

  const notify = React.useCallback(
    (message: string, tone: ToastItem['tone'] = 'success') => {
      const id = `${Date.now()}_${Math.random()}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      setTimeout(
        () => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        },
        tone === 'celebration' ? 6500 : 4000
      );
    },
    []
  );

  const celebrateRewards = React.useCallback(
    (rewards: LoyaltyRewardRecord[], customerName?: string | null) => {
      if (!rewards || rewards.length === 0) return;
      const totalMinutes = rewards.reduce((sum, reward) => sum + reward.awarded_minutes, 0);
      const who = customerName || rewards[0]?.customer_name || 'Customer';
      notify(
        `${who} earned ${formatMinutesReadable(totalMinutes)} of free gameplay`,
        'celebration'
      );
    },
    [notify]
  );

  const refresh = React.useCallback(async () => {
    setIsSyncing(true);
    try {
      const payload = await apiFetch<BootstrapPayload>('/api/bootstrap');
      setData(payload);
      const serverMs = Date.parse(payload.serverNow);
      if (!Number.isNaN(serverMs)) {
        setServerOffsetMs(serverMs - Date.now());
      }
      setNowMs(Date.now() + (Number.isNaN(serverMs) ? 0 : serverMs - Date.now()));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace('/login');
      }
    } finally {
      setIsSyncing(false);
    }
  }, [router]);

  React.useEffect(() => {
    let active = true;
    apiFetch<BootstrapPayload>('/api/bootstrap')
      .then((payload) => {
        if (!active) return;
        setData(payload);
        const serverMs = Date.parse(payload.serverNow);
        if (!Number.isNaN(serverMs)) {
          setServerOffsetMs(serverMs - Date.now());
          setNowMs(serverMs);
        }
      })
      .catch((err) => {
        if (active && err instanceof ApiError && err.status === 401) {
          router.replace('/login');
        }
      });
    return () => {
      active = false;
    };
  }, [router]);

  // Periodic background sync every 15 seconds + on tab focus
  React.useEffect(() => {
    const syncTimer = setInterval(() => {
      void refresh();
    }, 15_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(syncTimer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [refresh]);

  // 1-second timer tick using server-adjusted clock
  React.useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(interval);
  }, [serverOffsetMs]);

  const soundEnabled =
    localSoundOverride !== null
      ? localSoundOverride
      : data?.settings.sound_alerts !== 'false';

  // Alert sound monitor for expiring / expired sessions
  React.useEffect(() => {
    if (!soundEnabled || !data) return;
    const warnMins = Number(data.settings.warning_minutes ?? 10);
    const critMins = Number(data.settings.critical_minutes ?? 5);

    for (const ses of data.activeSessions) {
      if (ses.status !== 'active') continue;
      const m = computeSessionMetrics(ses, nowMs, warnMins, critMins);
      if (m.alertLevel === 'normal') continue;
      const prevLevel = alertedLevelsRef.current.get(ses.id);
      if (prevLevel !== m.alertLevel) {
        alertedLevelsRef.current.set(ses.id, m.alertLevel);
        playAlertChime(m.alertLevel);
      }
    }
  }, [data, nowMs, soundEnabled]);

  const pauseSession = React.useCallback(
    async (sessionId: string) => {
      try {
        await apiFetch(`/api/sessions/${sessionId}/pause`, { method: 'POST' });
        notify('Timer paused', 'success');
        await refresh();
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not pause timer', 'error');
      }
    },
    [notify, refresh]
  );

  const resumeSession = React.useCallback(
    async (sessionId: string) => {
      try {
        await apiFetch(`/api/sessions/${sessionId}/resume`, { method: 'POST' });
        notify('Timer resumed', 'success');
        await refresh();
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not resume timer', 'error');
      }
    },
    [notify, refresh]
  );

  const extendSession = React.useCallback(
    async (sessionId: string, minutes: number) => {
      try {
        await apiFetch(`/api/sessions/${sessionId}/extend`, {
          method: 'POST',
          body: JSON.stringify({ minutes }),
        });
        notify(`Extended session by +${minutes}m`, 'success');
        await refresh();
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not extend session', 'error');
      }
    },
    [notify, refresh]
  );

  const logout = React.useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    router.replace('/login');
  }, [router]);

  const toggleSound = React.useCallback(() => {
    const next = !soundEnabled;
    setLocalSoundOverride(next);
    notify(next ? 'Expiration sound alerts enabled' : 'Sound alerts muted', 'info');
  }, [notify, soundEnabled]);

  if (!data) {
    return (
      <div className="min-h-screen bg-[#F5F2E9] flex items-center justify-center p-6">
        <div className="rounded-xl border border-[#1E2420]/10 bg-[#FCFBF7] px-6 py-4 text-xs font-medium text-[#525B55]">
          Loading workspace
        </div>
      </div>
    );
  }

  const value: GameZoneContextValue = {
    data,
    nowMs,
    isSyncing,
    refresh,
    notify,
    celebrateRewards,
    pauseSession,
    resumeSession,
    extendSession,
    logout,
    openStartModal: (opts = {}) => setStartModalOpts(opts),
    closeStartModal: () => setStartModalOpts(null),
    startModalOpts,
    openCheckoutModal: (id) => setCheckoutSessionId(id),
    closeCheckoutModal: () => setCheckoutSessionId(null),
    checkoutSessionId,
    openReceiptModal: (r) => setReceiptData(r),
    closeReceiptModal: () => setReceiptData(null),
    receiptData,
    openTransferModal: (id) => setTransferSessionId(id),
    closeTransferModal: () => setTransferSessionId(null),
    transferSessionId,
    openSessionDetailModal: (id) => setDetailSessionId(id),
    closeSessionDetailModal: () => setDetailSessionId(null),
    detailSessionId,
    soundEnabled,
    toggleSound,
  };

  return (
    <GameZoneContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm no-print">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-[10px] border px-4 py-3 text-xs font-medium shadow-[0_8px_24px_rgba(30,36,32,0.14)] flex items-start gap-2 ${
                t.tone === 'error'
                  ? 'bg-[#C65D50] text-white border-[#A74438]'
                  : t.tone === 'celebration'
                    ? 'bg-[#D89B45] text-[#1E2420] border-[#B77922]'
                    : t.tone === 'info'
                      ? 'bg-[#1E2420] text-[#F2EFE7] border-[#2E3631]'
                      : 'bg-[#285943] text-[#FCFBF7] border-[#214A37]'
              }`}
            >
              {t.tone === 'celebration' && (
                <Award className="h-4 w-4 shrink-0 mt-0.5 text-[#1E2420]" strokeWidth={1.5} />
              )}
              <span>{t.message}</span>
            </div>
          ))}
        </div>
      )}
    </GameZoneContext.Provider>
  );
}

export function useGameZone() {
  const ctx = React.useContext(GameZoneContext);
  if (!ctx) {
    throw new Error('useGameZone must be used inside GameZoneProvider');
  }
  return ctx;
}
