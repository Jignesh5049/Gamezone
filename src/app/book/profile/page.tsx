'use client';

import * as React from 'react';
import Link from 'next/link';
import { LogIn, LogOut, Phone, ShieldCheck } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FieldLabel, Input } from '@/components/ui/input';
import { useCustomerPortal } from '@/context/customer-portal-context';
import { apiFetch } from '@/lib/api-client';
import { formatMobileNumber } from '@/lib/phone';
import { formatHoursDecimal, formatMinutesReadable } from '@/lib/timer';
import { formatISTDateTime } from '@/lib/timezone';

export default function PortalProfilePage() {
  const { customer, loading, refresh, logout, notify } = useCustomerPortal();

  const [fullNameOverride, setFullNameOverride] = React.useState<string | null>(null);
  const fullName = fullNameOverride ?? customer?.full_name ?? '';
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  if (!loading && !customer) {
    return (
      <div className="mx-auto max-w-lg py-6">
        <Card className="p-8 text-center space-y-4">
          <LogIn className="h-8 w-8 mx-auto text-[#285943]" />
          <h1 className="text-xl font-medium text-[#1E2420]">Sign in to view your profile</h1>
          <Link href="/book/login?next=/book/profile">
            <Button size="lg">Customer Login / Register</Button>
          </Link>
        </Card>
      </div>
    );
  }

  if (loading || !customer) {
    return <div className="p-6 text-xs text-[#707973]">Loading profile...</div>;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/portal/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          ...(newPassword ? { currentPassword, newPassword } : {}),
        }),
      });
      notify('Profile updated', 'success');
      setCurrentPassword('');
      setNewPassword('');
      await refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.015em] text-[#1E2420]">
            My profile
          </h1>
          <p className="text-sm text-[#525B55] mt-1">
            Manage your player account and review your lifetime gaming stats
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={logout}>
          <LogOut className="h-4 w-4" /> Sign out
        </Button>
      </div>

      {/* Overview Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Customer ID</div>
          <div className="font-mono text-base font-medium text-[#285943] mt-1">
            {customer.customer_code}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Total visits</div>
          <div className="font-mono text-xl font-medium text-[#1E2420] mt-1">
            {customer.total_visits}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Gameplay hours</div>
          <div className="font-mono text-xl font-medium text-[#1E2420] mt-1">
            {formatHoursDecimal(customer.total_gameplay_minutes)}h
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#707973]">Free balance</div>
          <div className="font-mono text-xl font-medium text-[#8E5B13] mt-1">
            {formatMinutesReadable(customer.remaining_free_minutes)}
          </div>
        </Card>
      </div>

      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#1E2420]/8">
          <div className="flex items-center gap-2 text-xs text-[#525B55]">
            <Phone className="h-4 w-4 text-[#285943]" />
            <span className="font-mono font-medium text-[#1E2420]">
              {formatMobileNumber(customer.mobile_number)}
            </span>
            <Badge tone="green">
              <ShieldCheck className="h-3 w-3" /> Verified Mobile
            </Badge>
          </div>
          <div className="text-xs text-[#707973]">
            First visit: {formatISTDateTime(customer.first_visit_at)}
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <FieldLabel htmlFor="prof-name">Full name</FieldLabel>
            <Input
              id="prof-name"
              required
              value={fullName}
              onChange={(e) => setFullNameOverride(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1E2420]/8">
            <div>
              <FieldLabel htmlFor="curr-pw" hint="Leave blank if setting password for the first time">
                Current password
              </FieldLabel>
              <Input
                id="curr-pw"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel htmlFor="new-pw" hint="Min 6 characters">
                New password
              </FieldLabel>
              <Input
                id="new-pw"
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save profile'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
