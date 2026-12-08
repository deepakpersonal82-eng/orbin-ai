import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { AiEngineService } from '../ai-engine/ai-engine.service';
import { isUuid, optInt } from '../common/validation';
import { detectLanguage, fixedMessage } from '../ai-engine/language';
import { RateLimitService } from '../common/rate-limit/rate-limit';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const HISTORY_DEFAULT_LIMIT = 500;
const HISTORY_MAX_LIMIT = 500;
type HistoryCursor = { createdAt: string; id: string };

function decodeCursor(value: string): HistoryCursor {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as HistoryCursor;
    if (!parsed || typeof parsed.createdAt !== 'string' || !isUuid(parsed.id) || Number.isNaN(new Date(parsed.createdAt).getTime()))
      throw new Error('invalid');
    return parsed;
  } catch {
    throw new BadRequestException('before must be a valid history cursor');
  }
}

function encodeCursor(row: { created_at: string | Date; id: string }) {
  return Buffer.from(JSON.stringify({ createdAt: new Date(row.created_at).toISOString(), id: row.id })).toString('base64url');
}
/** What the visitor sees when staff (not the AI) will answer, in the visitor's language when known. */
const handoverReply = (customerText: string) => ({ text: fixedMessage('handover', detectLanguage(customerText)), handover: true });
const isUsageLimit = (error: unknown) =>
  error instanceof HttpException && (error.getResponse() as { code?: string })?.code === 'USAGE_LIMIT_EXCEEDED';

@Injectable()
export class PublicChatService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ai: AiEngineService,
    private readonly rateLimits: RateLimitService,
  ) {}

  /** Creates or rotates the tenant's public chat key. The plain key is returned only once. */
  async configure(tenantId: string, body: any) {
    const domains = body?.allowedDomains ?? [];
    if (
      !Array.isArray(domains) ||
      domains.length > 50 ||
      domains.some((d: unknown) => typeof d !== 'string' || !d.trim() || d.length > 253)
    )
      throw new BadRequestException('allowedDomains must be an array of origins or host names');
    const rateLimit = optInt(body, 'rateLimitPerMinute', 1, 10000);
    const key = randomBytes(32).toString('base64url');
    const normalized = domains.map((d: string) => d.trim().toLowerCase().replace(/\/$/, ''));
    await this.db.query(
      'insert into public_chat_configs(tenant_id,public_key_hash,allowed_domains,rate_limit_per_minute) values($1,$2,$3,coalesce($4,60)) on conflict(tenant_id) do update set public_key_hash=excluded.public_key_hash,allowed_domains=excluded.allowed_domains,rate_limit_per_minute=coalesce($4,public_chat_configs.rate_limit_per_minute),enabled=true,updated_at=now()',
      [tenantId, hash(key), normalized, rateLimit ?? null],
    );
    return { tenantId, publicKey: key, allowedDomains: normalized };
  }

  async session(tenantId: string, publicKey: string | undefined) {
    if (!isUuid(tenantId)) throw new BadRequestException('tenantId must be a UUID');
    if (!publicKey) throw new UnauthorizedException('Invalid public chat key');
    return this.db.asTenant(tenantId, () =>
      this.db.transaction(async (client) => {
        const config = await client.query(
          "select enabled from public_chat_configs c join tenants t on t.id=c.tenant_id and t.status='active' where c.tenant_id=$1 and c.public_key_hash=$2",
          [tenantId, hash(publicKey)],
        );
        if (!config.rowCount || !config.rows[0].enabled) throw new UnauthorizedException('Invalid public chat key');
        const token = randomBytes(32).toString('base64url');
        const conversation = (
          await client.query("insert into conversations(tenant_id,channel,status) values($1,'web_chat','ai_handling') returning id", [
            tenantId,
          ])
        ).rows[0];
        const result = (
          await client.query(
            "insert into chat_sessions(tenant_id,token_hash,conversation_id,expires_at) values($1,$2,$3,now()+interval '2 hours') returning id,expires_at",
            [tenantId, hash(token), conversation.id],
          )
        ).rows[0];
        return { sessionId: result.id, sessionToken: token, expiresAt: result.expires_at };
      }),
    );
  }

  /** Resolves a session by id + token. The tenant is unknown until then, so this lookup runs in the system context. */
  async sessionContext(id: string, token: string | undefined): Promise<{ tenant_id: string; conversation_id: string; expires_at: Date }> {
    if (!isUuid(id) || !token) throw new UnauthorizedException('Invalid chat session');
    const result = await this.db.system(() =>
      this.db.query(
        "select s.tenant_id,s.conversation_id,s.expires_at from chat_sessions s join tenants t on t.id=s.tenant_id and t.status='active' where s.id=$1 and s.token_hash=$2 and s.expires_at>now()",
        [id, hash(token)],
      ),
    );
    if (!result.rowCount) throw new UnauthorizedException('Invalid chat session');
    return result.rows[0];
  }

  async message(id: string, token: string | undefined, rawText: unknown) {
    const text = typeof rawText === 'string' ? rawText.trim() : '';
    if (!text || text.length > 4000) throw new BadRequestException('text must be 1-4000 characters');
    const session = await this.sessionContext(id, token);
    const tenantId = session.tenant_id;
    return this.db.asTenant(tenantId, async () => {
      const stateVersion = await this.db.transaction(async (client) => {
        const rate = await client.query('select rate_limit_per_minute from public_chat_configs where tenant_id=$1 and enabled=true', [
          tenantId,
        ]);
        if (!rate.rowCount) throw new UnauthorizedException('Public chat is disabled');
        // Use the shared atomic counter instead of scanning the message history. This is both cheaper at scale and
        // correct when several visitors send messages concurrently.
        const limit = await this.rateLimits.hit(`public-chat:tenant:${tenantId}`, Number(rate.rows[0].rate_limit_per_minute), 60);
        if (!limit.allowed) {
          throw new HttpException(
            { code: 'RATE_LIMITED', message: 'Public chat rate limit exceeded', details: { retryAfterSeconds: limit.retryAfterSeconds } },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        const state = await client.query('select status,state_version from conversations where tenant_id=$1 and id=$2 for update', [
          tenantId,
          session.conversation_id,
        ]);
        if (state.rows[0]?.status === 'closed') throw new ConflictException('Conversation is closed');
        await client.query("insert into messages(tenant_id,conversation_id,role,text) values($1,$2,'customer',$3)", [
          tenantId,
          session.conversation_id,
          text,
        ]);
        await client.query('update conversations set updated_at=now() where tenant_id=$1 and id=$2', [tenantId, session.conversation_id]);
        return state.rows[0]?.status === 'human_handover' ? null : Number(state.rows[0]?.state_version);
      });
      // During human takeover the customer's message is stored for staff; the AI does not answer.
      if (stateVersion === null) return handoverReply(text);

      const employee = await this.db.query(
        "select id from ai_employees where tenant_id=$1 and status='active' and public_chat_enabled=true order by created_at limit 1",
        [tenantId],
      );
      if (!employee.rowCount) {
        // No AI employee is live: flag the conversation for staff so it shows up as needing a human.
        await this.db.query(
          "update conversations set status='human_handover',updated_at=now(),state_version=state_version+1 where tenant_id=$1 and id=$2 and state_version=$3",
          [tenantId, session.conversation_id, stateVersion],
        );
        return handoverReply(text);
      }
      let reply;
      try {
        reply = await this.ai.reply(tenantId, employee.rows[0].id, text, { mode: 'public_chat', conversationId: session.conversation_id });
      } catch (error) {
        // An anonymous visitor cannot act on the tenant's plan limit: hand the conversation to staff instead.
        if (!isUsageLimit(error)) throw error;
        await this.db.query(
          "update conversations set status='human_handover',updated_at=now(),state_version=state_version+1 where tenant_id=$1 and id=$2 and state_version=$3",
          [tenantId, session.conversation_id, stateVersion],
        );
        return handoverReply(text);
      }

      // Fencing: deliver only if no staff takeover happened while the AI was generating.
      return this.db.transaction(async (client) => {
        let expectedVersion = stateVersion;
        if (reply.handover) {
          const moved = await client.query(
            "update conversations set status='human_handover',updated_at=now(),state_version=state_version+1 where tenant_id=$1 and id=$2 and state_version=$3 returning state_version",
            [tenantId, session.conversation_id, stateVersion],
          );
          // Staff took over (and bumped the version) while the AI was generating: their takeover wins.
          if (!moved.rowCount) return handoverReply(text);
          expectedVersion = Number(moved.rows[0].state_version);
        }
        const inserted = await client.query(
          "insert into messages(tenant_id,conversation_id,role,text,citations) select $1,$2,'ai',$3,$4 where exists (select 1 from conversations where tenant_id=$1 and id=$2 and state_version=$5)",
          [tenantId, session.conversation_id, reply.text, JSON.stringify(reply.citations ?? []), expectedVersion],
        );
        return inserted.rowCount ? reply : handoverReply(text);
      });
    });
  }

  async history(id: string, token: string | undefined, before?: string, rawLimit?: string) {
    const session = await this.sessionContext(id, token);
    const paged = before !== undefined || rawLimit !== undefined;
    const limit = rawLimit === undefined || rawLimit === '' ? HISTORY_DEFAULT_LIMIT : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > HISTORY_MAX_LIMIT)
      throw new BadRequestException(`limit must be an integer between 1 and ${HISTORY_MAX_LIMIT}`);
    const cursor = before === undefined || before === '' ? undefined : decodeCursor(before);
    return this.db.asTenant(session.tenant_id, async () => {
      const rows = (
        await this.db.query(
          `select id,role,text,citations,created_at from (
               select id,role,text,citations,created_at from messages
                where tenant_id=$1 and conversation_id=$2
                  and ($3::timestamptz is null or (created_at,id) < ($3::timestamptz,$4::uuid))
                order by created_at desc,id desc limit $5
             ) recent order by created_at,id`,
          [session.tenant_id, session.conversation_id, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1],
        )
      ).rows;
      // Chronological rows; the extra (oldest) row only signals that earlier history exists.
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(rows.length - limit) : rows;
      if (!paged) return page.map(({ id: _id, ...message }) => message);
      return {
        messages: page.map(({ id: _id, ...message }) => message),
        nextCursor: hasMore ? encodeCursor(page[0]) : null,
      };
    });
  }
}
