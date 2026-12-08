import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PLATFORM_ROLES } from '../auth/jwt';

/**
 * Requires a platform role for platform-owner endpoints.
 */
@Injectable()
export class PlatformGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const r = ctx.switchToHttp().getRequest();
    if (!PLATFORM_ROLES.includes(r.user?.role)) throw new ForbiddenException('Platform role required');
    return true;
  }
}
