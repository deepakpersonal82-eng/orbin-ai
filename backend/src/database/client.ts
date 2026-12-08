import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

/**
 * Row-level-security context applied to every statement.
 * - tenantId/userId feed the `app.tenant_id` / `app.user_id` settings used by RLS policies.
 * - system=true sets `app.rls_bypass`, used only by trusted server paths (auth, platform, jobs).
 * Without a context, queries run fail-closed: tenant-owned rows are invisible.
 */
export type DbContext = { tenantId?: string; userId?: string; system?: boolean };

export interface Queryable {
  query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<QueryResult<R>>;
}

const contextStorage = new AsyncLocalStorage<DbContext>();

@Injectable()
export class DatabaseService implements OnModuleDestroy, Queryable {
  readonly pool: Pool;
  readonly db: Database;

  constructor(config: ConfigService) {
    const env = {
      DATABASE_URL: config.getOrThrow<string>('DATABASE_URL'),
      DB_POOL_MAX: config.getOrThrow<number>('DB_POOL_MAX'),
      DB_CONNECTION_TIMEOUT_MS: config.getOrThrow<number>('DB_CONNECTION_TIMEOUT_MS'),
      DB_IDLE_TIMEOUT_MS: config.getOrThrow<number>('DB_IDLE_TIMEOUT_MS'),
      DB_MAX_USES: config.getOrThrow<number>('DB_MAX_USES'),
      DB_MAX_LIFETIME_SECONDS: config.getOrThrow<number>('DB_MAX_LIFETIME_SECONDS'),
      DB_STATEMENT_TIMEOUT_MS: config.getOrThrow<number>('DB_STATEMENT_TIMEOUT_MS'),
      DB_LOCK_TIMEOUT_MS: config.getOrThrow<number>('DB_LOCK_TIMEOUT_MS'),
    };
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.DB_POOL_MAX,
      connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
      idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
      ...(env.DB_MAX_USES > 0 ? { maxUses: env.DB_MAX_USES } : {}),
      ...(env.DB_MAX_LIFETIME_SECONDS > 0 ? { maxLifetimeSeconds: env.DB_MAX_LIFETIME_SECONDS } : {}),
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      options: `-c statement_timeout=${env.DB_STATEMENT_TIMEOUT_MS} -c lock_timeout=${env.DB_LOCK_TIMEOUT_MS}`,
    });
    // An idle client error must not crash the process.
    this.pool.on('error', () => undefined);
    this.db = drizzle(this.pool, { schema });
  }

  /** The context active for the current async call chain. */
  context(): DbContext {
    return contextStorage.getStore() ?? {};
  }

  /** Run `work` with the given RLS context (replaces any outer context). */
  run<T>(context: DbContext, work: () => Promise<T>): Promise<T> {
    return contextStorage.run(context, work);
  }

  /** Run `work` as a trusted system actor that may read across tenants. */
  system<T>(work: () => Promise<T>): Promise<T> {
    return contextStorage.run({ system: true }, work);
  }

  /** Run `work` scoped to one tenant. */
  asTenant<T>(tenantId: string, work: () => Promise<T>, userId?: string): Promise<T> {
    return contextStorage.run({ tenantId, userId }, work);
  }

  /** Execute one statement in a short transaction carrying the current RLS context. */
  async query<R extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<QueryResult<R>> {
    return this.transaction((client) => client.query<R>(text, params));
  }

  /** Run several statements atomically under the current RLS context. */
  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const context = this.context();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.rls_bypass', $3, true)",
        [context.tenantId ?? '', context.userId ?? '', context.system ? 'on' : 'off'],
      );
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Backwards-compatible helper: run a transaction scoped to `tenantId`. */
  withTenant<T>(tenantId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.asTenant(tenantId, () => this.transaction(work));
  }

  async ping() {
    await this.pool.query('select 1');
    return { ok: true as const };
  }

  /** Safe pool figures for protected operational diagnostics; no connection data is returned. */
  poolStats() {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
      max: this.pool.options.max,
    };
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
