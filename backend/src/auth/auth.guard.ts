import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { verifyAccessToken } from './jwt';

export function isPlatformPath(url: string | undefined): boolean {
  const path = String(url ?? '').split('?')[0];
  return /\/platform(\/|$)/.test(path);
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const header = String(req.headers.authorization ?? '');
    if (!/^Bearer\s+/i.test(header)) throw new UnauthorizedException('Missing access token');
    let payload;
    try {
      payload = verifyAccessToken(header.replace(/^Bearer\s+/i, ''), process.env.JWT_ACCESS_SECRET ?? '');
    } catch {
      throw new UnauthorizedException('Invalid access token');
    }
    // Account endpoints (/auth/me, /auth/sessions, ...) and the static option lists (/meta/...) serve both audiences;
    // everything else is audience-specific.
    const accountPath = /\/(auth|meta)\//.test(String(req.url ?? '').split('?')[0]);
    const expectedAudience = isPlatformPath(req.url) ? 'platform-api' : 'tenant-api';
    if (!accountPath && payload.aud !== expectedAudience) throw new UnauthorizedException('Invalid access token');

    // Tokens live for minutes; suspension, removal from the tenant or account suspension must apply immediately.
    const state = await this.db.system(() =>
      this.db.query(
        `select u.status user_status, t.status tenant_status
           from users u
           join memberships m on m.user_id = u.id and m.tenant_id = $2
           join tenants t on t.id = m.tenant_id
          where u.id = $1`,
        [payload.sub, payload.tenantId],
      ),
    );
    const row = state.rows[0];
    if (!row || row.user_status !== 'active') throw new UnauthorizedException('Account is not active');
    if (row.tenant_status !== 'active' && payload.aud === 'tenant-api') throw new ForbiddenException('Tenant is suspended');

    req.user = { ...payload, id: payload.sub };
    return true;
  }
}
