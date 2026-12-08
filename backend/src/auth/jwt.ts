import { createHmac, timingSafeEqual } from 'node:crypto';

export type AccessTokenPayload = {
  sub: string;
  email: string;
  tenantId: string;
  role: string;
  permissions: string[];
  aud: 'tenant-api' | 'platform-api';
  iss: 'orbin-ai';
  iat: number;
  exp: number;
};

export const PLATFORM_ROLES = ['super_admin', 'platform_admin', 'platform_support', 'platform_finance', 'platform_security'];

/** Parses `900`, `900s`, `15m`, `1h`, `1d` into seconds. */
export function parseTtlSeconds(value: string | undefined, fallback = 900): number {
  const match = /^(\d+)\s*([smhd]?)$/i.exec(String(value ?? '').trim());
  if (!match) return fallback;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const seconds = unit === 'd' ? amount * 86400 : unit === 'h' ? amount * 3600 : unit === 'm' ? amount * 60 : amount;
  return seconds > 0 ? seconds : fallback;
}

export function signAccessToken(
  claims: Omit<AccessTokenPayload, 'aud' | 'iss' | 'iat' | 'exp'>,
  secret: string,
  ttlSeconds: number,
): string {
  const now = Math.floor(Date.now() / 1000);
  const aud = PLATFORM_ROLES.includes(claims.role) ? 'platform-api' : 'tenant-api';
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...claims, aud, iss: 'orbin-ai', iat: now, exp: now + ttlSeconds })).toString('base64url');
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

/** Returns the verified payload or throws. */
export function verifyAccessToken(token: string, secret: string): AccessTokenPayload {
  const parts = token.split('.');
  if (parts.length !== 3 || !secret) throw new Error('Malformed token');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  if (header.alg !== 'HS256' || header.typ !== 'JWT') throw new Error('Unsupported token');
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  const received = Buffer.from(parts[2], 'base64url');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw new Error('Bad signature');
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as AccessTokenPayload;
  if (payload.iss !== 'orbin-ai' || typeof payload.exp !== 'number' || payload.exp <= Date.now() / 1000) throw new Error('Expired token');
  if (!payload.sub || !payload.tenantId) throw new Error('Incomplete token');
  return payload;
}
