import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { DatabaseService, DbContext } from './client';

/**
 * Applies the authenticated caller's RLS context to every query made while handling the request.
 * Runs after guards, so `req.user` is already verified. Platform tokens (already gated by PlatformGuard)
 * get the cross-tenant system context; tenant tokens are confined to their own tenant.
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(private readonly db: DatabaseService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const user = ctx.switchToHttp().getRequest().user;
    const context: DbContext = !user
      ? {}
      : user.aud === 'platform-api'
        ? { system: true, userId: user.sub }
        : { tenantId: user.tenantId, userId: user.sub };
    // Subscribe inside the storage scope so the handler (invoked on subscribe) inherits the context.
    return new Observable((subscriber) => {
      let subscription: { unsubscribe(): void } | undefined;
      this.db.run(context, async () => {
        subscription = next.handle().subscribe(subscriber);
      });
      return () => subscription?.unsubscribe();
    });
  }
}
