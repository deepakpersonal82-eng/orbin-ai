import { Controller, Param, Req, Sse, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/permissions.decorator';
import { ChatSessionGuard } from '../public-chat/chat-session.guard';
import { DatabaseService } from '../database/client';
import { LIMITS, RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit';

type SseEvent = { data: unknown; type?: string };
const POLL_MS = 2000;
/** How often an open stream re-checks that its caller still has access. */
const RECHECK_MS = 15000;
type PollValue = { value?: unknown; fingerprint?: string };
type PollOptions = { endsAt: number; stillAllowed?: () => Promise<boolean>; recheckMs?: number };

@ApiTags('realtime')
@Controller()
export class RealtimeController {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Polls with short, independent queries (no connection is held per client) and emits only when the result changes,
   * plus periodic heartbeats so proxies keep the stream open.
   *
   * Guards only run when a stream opens, so an open stream also:
   * - ends when the credential that opened it expires (`endsAt`, epoch ms) with an `expired` event, and
   * - re-checks access every `recheckMs` (`stillAllowed`) and ends with a `revoked` event once it is gone (user or
   *   tenant suspended, membership removed).
   * Clients reconnect with a fresh token.
   */
  private poll(tenantId: string, options: PollOptions, load: () => Promise<PollValue | unknown>): Observable<SseEvent> {
    const { endsAt, stillAllowed, recheckMs = RECHECK_MS } = options;
    const heartbeatMs = Number(process.env.SSE_HEARTBEAT_MS ?? 15000);
    return new Observable<SseEvent>((subscriber) => {
      let last = '';
      let busy = false;
      let lastCheck = Date.now();
      const tick = async () => {
        if (busy || subscriber.closed) return;
        busy = true;
        try {
          if (stillAllowed && Date.now() - lastCheck >= recheckMs) {
            lastCheck = Date.now();
            if (!(await stillAllowed())) {
              subscriber.next({ type: 'revoked', data: { at: new Date().toISOString() } });
              subscriber.complete();
              return;
            }
          }
          const loaded = await this.db.asTenant(tenantId, load);
          const wrapped = loaded && typeof loaded === 'object' && 'fingerprint' in loaded ? (loaded as PollValue) : { value: loaded };
          const fingerprint = wrapped.fingerprint ?? JSON.stringify(wrapped.value);
          if (fingerprint !== last && wrapped.value !== undefined) {
            last = fingerprint;
            subscriber.next({ data: wrapped.value });
          }
        } catch (error) {
          subscriber.error(error);
        } finally {
          busy = false;
        }
      };
      const remaining = endsAt - Date.now();
      if (!(remaining > 0)) {
        subscriber.complete();
        return () => undefined;
      }
      void tick();
      const poller = setInterval(() => void tick(), POLL_MS);
      const heartbeat = setInterval(() => subscriber.next({ type: 'heartbeat', data: { at: new Date().toISOString() } }), heartbeatMs);
      // setTimeout cannot wait longer than ~24.8 days; tokens and chat sessions expire far sooner.
      const expiry = setTimeout(
        () => {
          subscriber.next({ type: 'expired', data: { at: new Date().toISOString() } });
          subscriber.complete();
        },
        Math.min(remaining, 2 ** 31 - 1),
      );
      return () => {
        clearInterval(poller);
        clearInterval(heartbeat);
        clearTimeout(expiry);
      };
    });
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard, PermissionsGuard)
  @RequirePermissions('conversations.read.all')
  @Sse('conversations/stream')
  stream(@Req() r: any): Observable<SseEvent> {
    const tenantId = r.user.tenantId;
    const userId = r.user.sub;
    // Same membership/status rules as AuthGuard.
    const stillAllowed = async () =>
      Boolean(
        (
          await this.db.system(() =>
            this.db.query(
              "select 1 from users u join memberships m on m.user_id=u.id and m.tenant_id=$2 join tenants t on t.id=m.tenant_id where u.id=$1 and u.status='active' and t.status='active'",
              [userId, tenantId],
            ),
          )
        ).rowCount,
      );
    return this.poll(
      tenantId,
      { endsAt: Number(r.user.exp) * 1000, stillAllowed },
      async () =>
        (
          await this.db.query(
            'select id,status,state_version,updated_at from conversations where tenant_id=$1 order by updated_at desc limit 50',
            [tenantId],
          )
        ).rows,
    );
  }

  @UseGuards(RateLimitGuard, ChatSessionGuard)
  @RateLimit(LIMITS.chatReadSession)
  @Sse('public/chat/sessions/:id/stream')
  publicStream(@Param('id') _id: string, @Req() r: any): Observable<SseEvent> {
    const { tenant_id: tenantId, conversation_id: conversationId, expires_at: expiresAt } = r.chatSession;
    let lastMessageMarker = '';
    const stillAllowed = async () =>
      Boolean((await this.db.system(() => this.db.query("select 1 from tenants where id=$1 and status='active'", [tenantId]))).rowCount);
    return this.poll(tenantId, { endsAt: new Date(expiresAt).getTime(), stillAllowed }, async () => {
      const latest = (
        await this.db.query(
          'select id,created_at from messages where tenant_id=$1 and conversation_id=$2 order by created_at desc,id desc limit 1',
          [tenantId, conversationId],
        )
      ).rows[0];
      const marker = latest ? `${new Date(latest.created_at).toISOString()}:${latest.id}` : '';
      if (marker === lastMessageMarker) return { fingerprint: marker };
      lastMessageMarker = marker;
      return {
        fingerprint: marker,
        value: (
          await this.db.query(
            `select role,text,citations,created_at from (
                 select role,text,citations,created_at,id from messages
                  where tenant_id=$1 and conversation_id=$2
                  order by created_at desc,id desc limit 500
               ) recent order by created_at,id`,
            [tenantId, conversationId],
          )
        ).rows,
      };
    });
  }
}
