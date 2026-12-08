import { BadRequestException } from '@nestjs/common';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(field: string, rule: string): never {
  throw new BadRequestException({ code: 'VALIDATION_ERROR', message: `${field} ${rule}`, details: { field } });
}

/** Required trimmed string. */
export function reqString(body: any, field: string, max = 2000): string {
  const value = body?.[field];
  if (typeof value !== 'string' || !value.trim()) fail(field, 'is required');
  if (value.trim().length > max) fail(field, `must be at most ${max} characters`);
  return value.trim();
}

/** Optional trimmed string: undefined when absent, null when explicitly null/empty. */
export function optString(body: any, field: string, max = 2000): string | null | undefined {
  const value = body?.[field];
  if (value === undefined) return undefined;
  if (value === null || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string') fail(field, 'must be a string');
  if (value.trim().length > max) fail(field, `must be at most ${max} characters`);
  return value.trim();
}

export function optInt(body: any, field: string, min: number, max: number): number | undefined {
  const value = body?.[field];
  if (value === undefined || value === null) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) fail(field, `must be an integer between ${min} and ${max}`);
  return n;
}

export function reqInt(body: any, field: string, min: number, max: number): number {
  const n = optInt(body, field, min, max);
  if (n === undefined) fail(field, 'is required');
  return n;
}

export function optBool(body: any, field: string): boolean | undefined {
  const value = body?.[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') fail(field, 'must be a boolean');
  return value;
}

export function optUuid(body: any, field: string): string | undefined {
  const value = body?.[field];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !UUID.test(value)) fail(field, 'must be a UUID');
  return value;
}

export function reqUuid(body: any, field: string): string {
  const value = optUuid(body, field);
  if (!value) fail(field, 'is required');
  return value;
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Required ISO-8601 timestamp; returns a Date. */
export function reqDate(body: any, field: string): Date {
  const value = body?.[field];
  const date = typeof value === 'string' || typeof value === 'number' ? new Date(value) : new Date(NaN);
  if (Number.isNaN(date.getTime())) fail(field, 'must be a valid ISO-8601 timestamp');
  return date;
}

/** YYYY-MM-DD calendar date. */
export function reqDay(value: unknown, field: string): string {
  // Round-trip the value: Date.parse accepts impossible days such as 2026-02-31 and silently rolls them over.
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    fail(field, 'must be a date in YYYY-MM-DD format');
  return value as string;
}

/** HH:MM or HH:MM:SS wall-clock time; returns minutes since midnight. */
export function timeToMinutes(value: unknown, field: string): number {
  const match = typeof value === 'string' ? /^([01]\d|2[0-4]):([0-5]\d)(?::[0-5]\d)?$/.exec(value) : null;
  if (!match) fail(field, 'must be a time in HH:MM format');
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (minutes > 1440) fail(field, 'must not be later than 24:00');
  return minutes;
}

export function optEmail(body: any, field: string): string | null | undefined {
  const value = optString(body, field, 254);
  if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail(field, 'must be a valid email address');
  return value ? value.toLowerCase() : value;
}

/** Optional ISO timestamp query parameter. */
export function optQueryDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) fail(field, 'must be a valid ISO-8601 timestamp');
  return date.toISOString();
}
