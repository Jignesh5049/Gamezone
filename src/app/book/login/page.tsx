'use client';

import * as React from 'react';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { KeyRound, Lock, Phone, ShieldCheck, User } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { FieldLabel, Input } from '@/components/ui/input';
import { useCustomerPortal } from '@/context/customer-portal-context';
import { ApiError, apiFetch } from '@/lib/api-client';
import { isValidMobileNumber, sanitizePhoneInput } from '@/lib/phone';

function PortalLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get('next') || '/book/reserve';
  const { customer, refresh, notify } = useCustomerPortal();

  const [mode, setMode] = React.useState<'login' | 'register'>('login');
  const [loginMethod, setLoginMethod] = React.useState<'password' | 'otp'>('otp');

  const [fullName, setFullName] = React.useState('');
  const [mobileNumber, setMobileNumber] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [otp, setOtp] = React.useState('');

  const [otpSent, setOtpSent] = React.useState(false);
  const [devOtpHint, setDevOtpHint] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (customer) {
      router.replace(nextUrl);
    }
  }, [customer, nextUrl, router]);

  const handleSendOtp = async (purpose: 'register' | 'login') => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; devOtp?: string }>('/api/portal/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify({ mobileNumber, purpose }),
      });
      setOtpSent(true);
      setDevOtpHint(res.devOtp || null);
      notify('Verification OTP sent to your mobile number', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send OTP');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        await apiFetch('/api/portal/auth/register', {
          method: 'POST',
          body: JSON.stringify({ fullName, mobileNumber, password, otp }),
        });
        notify('Account created and linked to your profile', 'success');
      } else if (loginMethod === 'password') {
        await apiFetch('/api/portal/auth/login', {
          method: 'POST',
          body: JSON.stringify({ mobileNumber, password }),
        });
        notify('Signed in', 'success');
      } else {
        await apiFetch('/api/portal/auth/login-otp', {
          method: 'POST',
          body: JSON.stringify({ mobileNumber, otp }),
        });
        notify('Signed in via OTP', 'success');
      }
      await refresh();
      router.replace(nextUrl);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PASSWORD_NOT_SET') {
        setLoginMethod('otp');
      }
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md py-4">
      <Card className="p-6 sm:p-8 space-y-6">
        <div>
          <h1 className="text-2xl font-medium text-[#1E2420]">
            {mode === 'login' ? 'Customer Sign In' : 'Create Player Account'}
          </h1>
          <p className="text-xs text-[#525B55] mt-1">
            {mode === 'login'
              ? 'Sign in with your registered mobile number to book stations and track rewards'
              : 'Already visited our gaming zone? Use the same mobile number to link your loyalty hours'}
          </p>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-2 rounded-[10px] bg-[#F5F2E9] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
              setOtpSent(false);
              setDevOtpHint(null);
            }}
            className={`h-9 rounded-[8px] text-xs font-medium cursor-pointer transition-colors ${
              mode === 'login'
                ? 'bg-[#1E2420] text-[#F2EFE7]'
                : 'text-[#525B55] hover:text-[#1E2420]'
            }`}
          >
            Returning Customer
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
              setOtpSent(false);
              setDevOtpHint(null);
            }}
            className={`h-9 rounded-[8px] text-xs font-medium cursor-pointer transition-colors ${
              mode === 'register'
                ? 'bg-[#285943] text-[#FCFBF7]'
                : 'text-[#525B55] hover:text-[#1E2420]'
            }`}
          >
            First Visit / Register
          </button>
        </div>

        {mode === 'login' && (
          <div className="grid grid-cols-2 gap-1.5 rounded-[8px] border border-[#1E2420]/10 bg-[#F5F2E9]/70 p-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setLoginMethod('otp');
                setError(null);
              }}
              className={`h-7 rounded-[6px] font-medium cursor-pointer transition-colors ${
                loginMethod === 'otp'
                  ? 'bg-white text-[#285943] shadow-xs border border-[#285943]/20'
                  : 'text-[#525B55] hover:text-[#1E2420]'
              }`}
            >
              Use Mobile OTP
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginMethod('password');
                setError(null);
              }}
              className={`h-7 rounded-[6px] font-medium cursor-pointer transition-colors ${
                loginMethod === 'password'
                  ? 'bg-white text-[#285943] shadow-xs border border-[#285943]/20'
                  : 'text-[#525B55] hover:text-[#1E2420]'
              }`}
            >
              Use Password
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <FieldLabel htmlFor="reg-name">Full name</FieldLabel>
              <div className="relative">
                <User className="h-4 w-4 text-[#707973] absolute left-3 top-2.5" strokeWidth={1.5} />
                <Input
                  id="reg-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Your full name"
                  className="pl-9"
                />
              </div>
            </div>
          )}

          <div>
            <FieldLabel htmlFor="portal-mobile">Mobile number</FieldLabel>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Phone className="h-4 w-4 text-[#707973] absolute left-3 top-2.5" strokeWidth={1.5} />
                <Input
                  id="portal-mobile"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  minLength={10}
                  pattern="[0-9]{10}"
                  required
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(sanitizePhoneInput(e.target.value))}
                  placeholder="9876543210"
                  className="pl-9 font-mono tabular-nums"
                />
              </div>
              {(mode === 'register' || loginMethod === 'otp') && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !isValidMobileNumber(mobileNumber)}
                  onClick={() => handleSendOtp(mode === 'register' ? 'register' : 'login')}
                >
                  {otpSent ? 'Resend OTP' : 'Send OTP'}
                </Button>
              )}
            </div>
          </div>

          {(mode === 'register' || loginMethod === 'password') && (
            <div>
              <FieldLabel htmlFor="portal-password">
                {mode === 'register' ? 'Create password (min 6 chars)' : 'Password'}
              </FieldLabel>
              <div className="relative">
                <Lock className="h-4 w-4 text-[#707973] absolute left-3 top-2.5" strokeWidth={1.5} />
                <Input
                  id="portal-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••"
                  className="pl-9"
                />
              </div>
            </div>
          )}

          {(mode === 'register' || loginMethod === 'otp') && (
            <div className="space-y-2">
              <FieldLabel htmlFor="portal-otp">6-digit verification OTP</FieldLabel>
              <div className="relative">
                <KeyRound className="h-4 w-4 text-[#707973] absolute left-3 top-2.5" strokeWidth={1.5} />
                <Input
                  id="portal-otp"
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  minLength={6}
                  pattern="[0-9]{6}"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit OTP"
                  className="pl-9 font-mono tracking-widest tabular-nums"
                />
              </div>
              {devOtpHint && (
                <div className="rounded-[8px] border border-[#285943]/25 bg-[#285943]/8 px-3 py-2 text-xs text-[#285943] flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>
                    Verification OTP: <strong className="font-mono">{devOtpHint}</strong>
                  </span>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="rounded-[8px] border border-[#C65D50]/30 bg-[#C65D50]/10 px-3 py-2 text-xs text-[#A74438]">
              {error}
            </div>
          )}

          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy
              ? 'Please wait'
              : mode === 'register'
                ? 'Verify OTP & Create Account'
                : 'Sign In'}
          </Button>
        </form>
      </Card>
    </div>
  );
}

export default function PortalLoginPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-[#707973]">Loading...</div>}>
      <PortalLoginContent />
    </Suspense>
  );
}
