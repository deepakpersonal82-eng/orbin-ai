import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../../database/client';

/** PostgreSQL lock_not_available: the wait for another transaction exceeded lock_timeout. */
const LOCK_NOT_AVAILABLE = '55P03';

@Injectable()
export class IdempotencyService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Runs `work` at most once per (tenant, actor, operation key). A retry with the same payload replays the stored
   * response; a different payload is a 409.
   *
   * The key, the work and the stored response commit in ONE transaction (`work` must use the client it is given):
   * - if `work` fails or the process dies, everything rolls back and the key is free for a retry;
   * - if it commits, the response is always stored, so a retry can never run the operation a second time;
   * - a concurrent request with the same key waits on the uncommitted key row and then replays the result, or gets
   *   IDEMPOTENCY_IN_PROGRESS if the first request is still running after lock_timeout.
   */
  async run<T>(
    tenantId: string,
    actor: string,
    operation: string,
    key: string | undefined,
    payload: unknown,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const idempotencyKey = String(key ?? '').trim();
    if (!idempotencyKey) throw new BadRequestException('Idempotency-Key header is required');
    if (idempotencyKey.length > 200) throw new BadRequestException('Idempotency-Key is too long');
    const op = `${operation}:${idempotencyKey}`;
    const hash = createHash('sha256')
      .update(JSON.stringify(payload ?? null))
      .digest('hex');
    try {
      return await this.db.transaction(async (client) => {
        // Committed rows always carry a response under this scheme. A row without one was left behind by the earlier
        // two-step implementation (claim committed before the work ran), so it is taken over.
        const claimed = await client.query(
          `insert into idempotency_keys(tenant_id,actor_key,operation,request_hash) values($1,$2,$3,$4)
           on conflict(tenant_id,actor_key,operation) do update set request_hash=excluded.request_hash,created_at=now()
           where idempotency_keys.response is null returning id`,
          [tenantId, actor, op, hash],
        );
        if (!claimed.rowCount) {
          const existing = (
            await client.query('select request_hash,response from idempotency_keys where tenant_id=$1 and actor_key=$2 and operation=$3', [
              tenantId,
              actor,
              op,
            ])
          ).rows[0];
          if (existing.request_hash !== hash)
            throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'Idempotency key reused with a different payload' });
          return existing.response as T;
        }
        const result = await work(client);
        await client.query('update idempotency_keys set response=$4 where tenant_id=$1 and actor_key=$2 and operation=$3', [
          tenantId,
          actor,
          op,
          JSON.stringify(result),
        ]);
        return result;
      });
    } catch (error: any) {
      if (error?.code === LOCK_NOT_AVAILABLE)
        throw new ConflictException({ code: 'IDEMPOTENCY_IN_PROGRESS', message: 'Request is already being processed; retry shortly' });
      throw error;
    }
  }
}
