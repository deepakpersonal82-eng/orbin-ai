export function formatMoney(minor: number | null | undefined, currency = 'INR') {
  const value = Number(minor ?? 0) / 100;
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: value % 1 ? 2 : 0 }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function formatDate(value: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat('en-IN', opts).format(d);
}

export function formatDateTime(value: string | Date | null | undefined) {
  return formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatTime(value: string | Date | null | undefined) {
  return formatDate(value, { timeStyle: 'short' });
}

/** A YYYY-MM-DD calendar date (e.g. holidays) shown without time-zone shifts. */
export function formatDay(value: string | null | undefined) {
  if (!value) return '—';
  const text = String(value);
  // A full timestamp (pg `date` serialised as server-local midnight) is shown in local time; a bare day is used as-is.
  if (text.includes('T')) return formatDate(text, { dateStyle: 'medium' });
  return formatDate(new Date(`${text.slice(0, 10)}T12:00:00`), { dateStyle: 'medium' });
}

export function relativeTime(value: string | null | undefined) {
  if (!value) return '—';
  const diff = new Date(value).getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536e6],
    ['month', 2592e6],
    ['week', 6048e5],
    ['day', 864e5],
    ['hour', 36e5],
    ['minute', 6e4],
  ];
  for (const [unit, ms] of units) if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
  return 'just now';
}

/** Value for <input type="datetime-local"> from an ISO string, in the browser's local time. */
export function toLocalInput(value: string | Date | null | undefined) {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** ISO string from a datetime-local value (interpreted in the browser's local time). */
export function fromLocalInput(value: string) {
  return value ? new Date(value).toISOString() : '';
}

export function todayDay() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function shortId(id: string | null | undefined) {
  return id ? id.slice(0, 8) : '—';
}

export function initials(name: string | null | undefined) {
  const parts = String(name ?? '').trim().split(/[\s@.]+/).filter(Boolean);
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase();
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function hhmm(value: string | null | undefined) {
  return value ? String(value).slice(0, 5) : '';
}
