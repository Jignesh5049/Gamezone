'use client';

import * as React from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { CustomerProfileSummary } from '@/lib/types';

interface PortalToast {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info';
}

interface CustomerPortalContextValue {
  customer: CustomerProfileSummary | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  notify: (message: string, tone?: PortalToast['tone']) => void;
}

const CustomerPortalContext = React.createContext<CustomerPortalContextValue | null>(null);

export function CustomerPortalProvider({ children }: { children: React.ReactNode }) {
  const [customer, setCustomer] = React.useState<CustomerProfileSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [toasts, setToasts] = React.useState<PortalToast[]>([]);

  const notify = React.useCallback(
    (message: string, tone: PortalToast['tone'] = 'success') => {
      const id = `${Date.now()}_${Math.random()}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  const refresh = React.useCallback(async () => {
    try {
      const res = await apiFetch<{ customer: CustomerProfileSummary }>('/api/portal/me');
      setCustomer(res.customer);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setCustomer(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    apiFetch<{ customer: CustomerProfileSummary }>('/api/portal/me')
      .then((res) => {
        if (active) setCustomer(res.customer);
      })
      .catch((err) => {
        if (active && err instanceof ApiError && err.status === 401) {
          setCustomer(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const logout = React.useCallback(async () => {
    try {
      await apiFetch('/api/portal/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setCustomer(null);
    notify('Signed out', 'info');
  }, [notify]);

  return (
    <CustomerPortalContext.Provider value={{ customer, loading, refresh, logout, notify }}>
      {children}
      {toasts.length > 0 && (
        <div className="fixed bottom-20 sm:bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-[10px] border px-4 py-3 text-xs font-medium shadow-[0_8px_24px_rgba(30,36,32,0.14)] ${
                t.tone === 'error'
                  ? 'bg-[#C65D50] text-white border-[#A74438]'
                  : t.tone === 'info'
                    ? 'bg-[#1E2420] text-[#F2EFE7] border-[#2E3631]'
                    : 'bg-[#285943] text-[#FCFBF7] border-[#214A37]'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </CustomerPortalContext.Provider>
  );
}

export function useCustomerPortal() {
  const ctx = React.useContext(CustomerPortalContext);
  if (!ctx) {
    throw new Error('useCustomerPortal must be used inside CustomerPortalProvider');
  }
  return ctx;
}
