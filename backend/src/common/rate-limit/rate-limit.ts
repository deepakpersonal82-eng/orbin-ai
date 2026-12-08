import { CanActivate, ExecutionContext, Global, HttpException, HttpStatus, Injectable, Module, SetMetadata } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../../database/client';

/** What a limit is counted per: the client IP, the `email` in the body, the chat session in the URL, or `tenantId` in the body. */
export type RateLimitKey = 'ip' | 'email' | 'session' | 'tenant';
export type RateLimitRule = { name: string; limit: number; windowSeconds: number; by: RateLimitKey[] };

const RATE_LIMIT_RULES = 'orbin:rate-limit-rules';

/** Declares the limits of a route. Every rule must pass; use together with `@UseGuards(RateLimitGuard)`. */
export const RateLimit = (...rules: RateLimitRule[]) => SetMetadata(RATE_LIMIT_RULES, rules);

/** Limits shared by the routes that use them. */
export const LIMITS = {
  register: { name: 'auth.register', limit: 10, windowSeconds: 3600, by: ['ip'] },
  loginAccount: { name: 'auth.login.account', limit: 10, windowSeconds: 900, by: ['ip', 'email'] },
  loginIp: { name: 'auth.login.ip', limit: 100, windowSeconds: 900, by: ['ip'] },
  // Requests that send an email: limited per address too, so nobody can flood a mailbox.
  emailAddress: { name: 'auth.email.address', limit: 5, windowSeconds: 3600, by: ['email'] },
  emailIp: { name: 'auth.email.ip', limit: 20, windowSeconds: 3600, by: ['ip'] },
  tokenIp: { name: 'auth.token.ip', limit: 30, windowSeconds: 900, by: ['ip'] },
  refreshIp: { name: 'auth.refresh.ip', limit: 120, windowSeconds: 60, by: ['ip'] },
  mfaIp: { name: 'platform.mfa.ip', limit: 30, windowSeconds: 900, by: ['ip'] },
  chatSessionIp: { name: 'chat.session.ip', limit: 30, windowSeconds: 600, by: ['ip'] },
  chatMessageSession: { name: 'chat.message.session', limit: 20, windowSeconds: 60, by: ['session'] },
  chatMessageIp: { name: 'chat.message.ip', limit: 60, windowSeconds: 60, by: ['ip'] },
  chatReadSession: { name: 'chat.read.session', limit: 60, windowSeconds: 60, by: ['session'] },
} satisfies Record<string, RateLimitRule>;

@Injectable()
export class RateLimitService {
  constructor(private readonly db: DatabaseService) {}

  /** Counts one hit in the current fixed window. Returns whether it is within the limit and when the window ends. */
  async hit(bucket: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const result = await this.db.query<{ hits: number; retry_after: number }>(
      `insert into rate_limit_counters(bucket,window_start,hits)
       values($1,to_timestamp(floor(extract(epoch from clock_timestamp())/$2)*$2),1)
       on conflict(bucket,window_start) do update set hits=rate_limit_counters.hits+1
       returning hits,ceil(extract(epoch from window_start)+$2-extract(epoch from clock_timestamp()))::int retry_after`,
      [bucket, windowSeconds],
    );
    // Expired windows are useless; remove them now and then instead of with a scheduled job.
    if (Math.random() < 0.01) await this.db.query("delete from rate_limit_counters where window_start<now()-interval '1 day'");
    const row = result.rows[0];
    return { allowed: Number(row.hits) <= limit, retryAfterSeconds: Math.max(1, Number(row.retry_after)) };
  }
}

/** Enforces `@RateLimit` rules. Over the limit: 429 `RATE_LIMITED` with a `Retry-After` header. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limits: RateLimitService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rules = this.reflector.getAllAndOverride<RateLimitRule[] | undefined>(RATE_LIMIT_RULES, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!rules?.length || this.config.get('RATE_LIMIT_ENABLED') === false) return true;
    const request = context.switchToHttp().getRequest();
    for (const rule of rules) {
      const parts = rule.by.map((key) => keyPart(request, key));
      const bucket = `${rule.name}:${createHash('sha256').update(parts.join('\u0000')).digest('hex')}`;
      const { allowed, retryAfterSeconds } = await this.limits.hit(bucket, rule.limit, rule.windowSeconds);
      if (!allowed) {
        context.switchToHttp().getResponse().header?.('Retry-After', String(retryAfterSeconds));
        throw new HttpException(
          { code: 'RATE_LIMITED', message: 'Too many requests; please retry later', details: { retryAfterSeconds } },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    return true;
  }
}

function keyPart(request: any, key: RateLimitKey): string {
  switch (key) {
    case 'ip':
      return String(request.ip ?? request.socket?.remoteAddress ?? '');
    case 'email':
      return typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    case 'session':
      return String(request.params?.id ?? '');
    case 'tenant':
      return String(request.body?.tenantId ?? '');
  }
}

@Global()
@Module({ providers: [RateLimitService, RateLimitGuard], exports: [RateLimitService, RateLimitGuard] })
export class RateLimitModule {}
