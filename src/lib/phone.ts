export function sanitizePhoneInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 10);
}

export function normalizeMobileNumber(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function isValidMobileNumber(normalized: string): boolean {
  return /^\d{10}$/.test(normalized);
}

export function formatMobileNumber(normalized: string | null | undefined): string {
  if (!normalized) return '—';
  const digits = normalized.replace(/[^\d]/g, '');
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return `+${digits}`;
}
