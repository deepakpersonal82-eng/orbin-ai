/**
 * API client for the ORBIN NestJS backend.
 *
 * - All calls go through the Next.js rewrite at NEXT_PUBLIC_API_BASE (default /backend-api).
 * - Access tokens are short-lived (15m). On a 401 the client performs one single-flight refresh
 *   (refresh tokens rotate; reusing an old one revokes the whole family) and replays the request.
 * - Errors are normalised from the backend's `{ error: { code, message, details } }` envelope.
 */

const BASE = process.env.NEXT_PUBLIC_API_BASE || '/backend-api';
const ACCESS_KEY = 'orbin_access_token';
const REFRESH_KEY = 'orbin_refresh_token';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type TokenPair = { accessToken: string; refreshToken: string; tokenType?: string; expiresIn?: number };

const isBrowser = () => typeof window !== 'undefined';

export const tokens = {
  access: () => (isBrowser() ? localStorage.getItem(ACCESS_KEY) : null),
  refresh: () => (isBrowser() ? localStorage.getItem(REFRESH_KEY) : null),
  save(pair: Pick<TokenPair, 'accessToken'> & { refreshToken?: string }) {
    localStorage.setItem(ACCESS_KEY, pair.accessToken);
    if (pair.refreshToken) localStorage.setItem(REFRESH_KEY, pair.refreshToken);
    notify();
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    notify();
  },
};

/** Listeners notified when tokens change (sign in, refresh, sign out, cross-tab changes). */
const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((fn) => fn());
}
export function onTokensChange(fn: () => void) {
  listeners.add(fn);
  const storage = (e: StorageEvent) => {
    if (e.key === ACCESS_KEY || e.key === REFRESH_KEY) fn();
  };
  if (isBrowser()) window.addEventListener('storage', storage);
  return () => {
    listeners.delete(fn);
    if (isBrowser()) window.removeEventListener('storage', storage);
  };
}

/** Decodes (without verifying) the access token payload; used only for UI decisions. */
export function decodeToken(token: string | null): { sub: string; email: string; tenantId: string; role: string; permissions: string[]; exp: number; aud?: string } | null {
  if (!token) return null;
  try {
    const payload = token.split('.')[1];
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(decodeURIComponent(escape(json)));
  } catch {
    return null;
  }
}

async function parseError(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: unknown } | string; message?: string } | null;
  const err = body?.error;
  const message =
    typeof err === 'string' ? err : err?.message || body?.message || (response.status >= 500 ? 'The server encountered an error. Please try again.' : `Request failed (${response.status})`);
  const code = typeof err === 'object' ? err?.code : undefined;
  const details = typeof err === 'object' ? err?.details : undefined;
  return new ApiError(message, response.status, code, details);
}

let refreshing: Promise<boolean> | null = null;

/** Single-flight refresh so concurrent 401s never present the same (rotating) refresh token twice. */
export function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  const startedWith = tokens.refresh();
  if (!startedWith) return Promise.resolve(false);
  // Cross-tab lock: presenting a rotated refresh token revokes the whole session family, so only one tab may refresh.
  const withLock = (fn: () => Promise<boolean>): Promise<boolean> =>
    typeof navigator !== 'undefined' && navigator.locks
      ? new Promise<boolean>((resolve, reject) => {
          // The lock is held until the callback's promise settles.
          navigator.locks.request('orbin-token-refresh', () => fn().then(resolve, reject)).catch(reject);
        })
      : fn();
  refreshing = withLock(async () => {
    // Another tab refreshed while we waited for the lock: reuse its tokens.
    const refreshToken = tokens.refresh();
    if (!refreshToken) return false;
    if (refreshToken !== startedWith) return true;
    try {
      const response = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) {
        // Another tab may have rotated the token already; adopt its tokens if they changed.
        if (tokens.refresh() !== refreshToken && tokens.refresh()) return true;
        tokens.clear();
        return false;
      }
      tokens.save((await response.json()) as TokenPair);
      return true;
    } catch {
      return false;
    }
  }).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

type RequestOptions = Omit<RequestInit, 'body'> & { body?: unknown; query?: Record<string, string | number | boolean | undefined | null>; auth?: boolean };

function buildUrl(path: string, query?: RequestOptions['query']) {
  const qs = query
    ? Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  return `${BASE}${path}${qs ? `?${qs}` : ''}`;
}

async function rawRequest(path: string, options: RequestOptions = {}, retry = true): Promise<Response> {
  const { body, query, auth = true, headers: initHeaders, ...init } = options;
  const headers = new Headers(initHeaders);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    payload = JSON.stringify(body);
  }
  const access = auth ? tokens.access() : null;
  if (access) headers.set('Authorization', `Bearer ${access}`);
  const response = await fetch(buildUrl(path, query), { ...init, headers, body: payload });
  if (response.status === 401 && auth && retry && tokens.refresh()) {
    if (await refreshSession()) return rawRequest(path, options, false);
  }
  return response;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await rawRequest(path, options);
  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** Downloads a binary/attachment endpoint with auth and saves it via a temporary object URL. */
export async function download(path: string, fallbackName: string, query?: RequestOptions['query']) {
  const response = await rawRequest(path, { query, headers: { Accept: '*/*' } });
  if (!response.ok) throw await parseError(response);
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = match?.[1] ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function errorMessage(error: unknown, fallback = 'Something went wrong'): string {
  if (error instanceof ApiError) {
    const details = error.details as { missingFields?: string[]; missing?: string[] } | undefined;
    const missing = details?.missingFields ?? details?.missing;
    if (Array.isArray(missing) && missing.length) return `${error.message}: ${missing.map(humanize).join(', ')}`;
    return error.message;
  }
  if (error instanceof Error) return error.message === 'Failed to fetch' ? 'Cannot reach the ORBIN API. Check that the backend is running.' : error.message;
  return fallback;
}

export function humanize(value: string) {
  return value.replace(/[_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Fresh key per logical create request (the appointments API requires an Idempotency-Key). */
export function idempotencyKey() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
