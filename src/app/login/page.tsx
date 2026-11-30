'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ExternalLink, Lock, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FieldLabel, Input } from '@/components/ui/input';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { StaffProfile } from '@/lib/types';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState('owner@gamezone.in');
  const [password, setPassword] = React.useState('demo123');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    apiFetch<{ staff: StaffProfile | null }>('/api/auth/me')
      .then((res) => {
        if (active && res.staff) {
          router.replace('/');
        }
      })
      .catch(() => {
        // Not signed in
      });
    return () => {
      active = false;
    };
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      router.replace('/');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Invalid credentials. Use owner@gamezone.in / demo123'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleOneClickDemo = async () => {
    setLoading(true);
    setError(null);
    try {
      await apiFetch('/api/auth/demo', { method: 'POST' });
      router.replace('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F2E9] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#1E2420]/10 bg-[#FCFBF7] p-8 shadow-[0_8px_24px_rgba(30,36,32,0.06)]">
        <div className="mb-6 space-y-2">
          <Image
            src="/bookmyzone-logo.png"
            alt="BookMyZone"
            width={606}
            height={100}
            loading="eager"
            className="h-7 w-auto object-contain"
          />
          <p className="text-sm text-[#525B55]">
            Owner &amp; staff desk sign-in
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="login-email">Staff email</FieldLabel>
            <div className="relative">
              <Mail
                className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
                strokeWidth={1.5}
              />
              <Input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="login-password">Password</FieldLabel>
            <div className="relative">
              <Lock
                className="h-4 w-4 text-[#707973] absolute left-3 top-2.5"
                strokeWidth={1.5}
              />
              <Input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-[8px] border border-[#C65D50]/30 bg-[#C65D50]/10 px-3 py-2 text-xs text-[#A74438]">
              {error}
            </div>
          )}

          <Button type="submit" size="lg" className="w-full" disabled={loading}>
            {loading ? 'Signing in' : 'Sign in'}
          </Button>
        </form>

        <div className="mt-3">
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full"
            onClick={handleOneClickDemo}
            disabled={loading}
          >
            Quick owner sign-in
            <ArrowRight className="h-4 w-4 text-[#707973]" strokeWidth={1.5} />
          </Button>
        </div>

        <div className="mt-6 rounded-[10px] border border-[#1E2420]/10 bg-[#F5F2E9] p-4 text-xs text-[#525B55] space-y-2">
          <div className="font-medium text-[#1E2420]">Staff desk credentials</div>
          <div>
            Email: <code className="font-mono text-[#285943]">owner@gamezone.in</code> ·
            Password: <code className="font-mono text-[#285943]">demo123</code>
          </div>
          <div className="pt-2 border-t border-[#1E2420]/10 flex items-center justify-between">
            <span>Looking to book as a customer?</span>
            <Link
              href="/book"
              className="inline-flex items-center gap-1 font-medium text-[#285943] hover:underline"
            >
              Booking Portal <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
