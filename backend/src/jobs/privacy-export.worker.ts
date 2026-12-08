import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../database/client';
import { LocalStorageProvider, type StorageProvider } from '../infrastructure/storage/storage.provider';

const BATCH = 250;
const EXPORT_TTL_DAYS = 7;
const TABLES: Record<string, string> = {
  members:
    'select u.id,u.email,u.display_name,u.phone,u.status,m.created_at,r.code role from users u join memberships m on m.user_id=u.id join roles r on r.id=m.role_id where m.tenant_id=$1 and ($2::timestamptz is null or (m.created_at,u.id)>($2::timestamptz,$3::uuid)) order by m.created_at,u.id limit $4',
  locations:
    'select * from business_locations where tenant_id=$1 and ($2::timestamptz is null or (created_at,id)>($2::timestamptz,$3::uuid)) order by created_at,id limit $4',
  customers:
    'select * from customers where tenant_id=$1 and ($2::timestamptz is null or (created_at,id)>($2::timestamptz,$3::uuid)) order by created_at,id limit $4',
  conversations:
    'select * from conversations where tenant_id=$1 and ($2::timestamptz is null or (created_at,id)>($2::timestamptz,$3::uuid)) order by created_at,id limit $4',
  appointments:
    'select * from appointments where tenant_id=$1 and ($2::timestamptz is null or (created_at,id)>($2::timestamptz,$3::uuid)) order by created_at,id limit $4',
  usage:
    'select * from usage_events where tenant_id=$1 and ($2::timestamptz is null or (created_at,id)>($2::timestamptz,$3::uuid)) order by created_at,id limit $4',
};

/** Processes one export at a time. Each batch is bounded; a failed retry replaces the deterministic file. */
@Injectable()
export class PrivacyExportWorker {
  private readonly logger = new Logger(PrivacyExportWorker.name);
  private readonly storage: StorageProvider;
  constructor(
    private readonly db: DatabaseService,
    config: ConfigService,
  ) {
    this.storage = new LocalStorageProvider(config.get('STORAGE_ROOT') ?? './storage');
  }

  async process(requestId: string): Promise<void> {
    await this.cleanupExpired();
    // Claim the job atomically. Outbox delivery is at-least-once, so a plain
    // select would allow two workers to rebuild the same export concurrently.
    const request = await this.db.system(() =>
      this.db.query(
        "update privacy_requests set status='processing',updated_at=now() where id=$1 and request_type='export' and status='approved' returning id,tenant_id",
        [requestId],
      ),
    );
    if (!request.rowCount) return;
    const { tenant_id: tenantId } = request.rows[0];
    try {
      const key = `privacy-exports/${tenantId}/${requestId}.ndjson`;
      await this.storage.delete(key);
      let records = 0;
      await this.storage.append(
        key,
        Buffer.from(
          JSON.stringify({
            type: 'tenant',
            data: (
              await this.db.system(() =>
                this.db.query('select id,name,slug,status,business_category_id,created_at,updated_at from tenants where id=$1', [tenantId]),
              )
            ).rows[0],
          }) + '\n',
        ),
      );
      for (const [type, sql] of Object.entries(TABLES)) {
        let cursor: { createdAt: string; id: string } | undefined;
        for (;;) {
          const rows = await this.db.system(() => this.db.query(sql, [tenantId, cursor?.createdAt ?? null, cursor?.id ?? null, BATCH]));
          if (!rows.rowCount) break;
          const content = rows.rows.map((data) => JSON.stringify({ type, data }) + '\n').join('');
          await this.storage.append(key, Buffer.from(content));
          records += rows.rowCount;
          const last = rows.rows[rows.rows.length - 1];
          cursor = { createdAt: new Date(last.created_at).toISOString(), id: last.id };
          if (rows.rowCount < BATCH) break;
        }
      }
      await this.db.system(() =>
        this.db.query(
          "update privacy_requests set status='completed',export_key=$2,export_records=$3,expires_at=now()+make_interval(days=>$4),export_error=null,updated_at=now() where id=$1 and status in ('approved','processing')",
          [requestId, key, records, EXPORT_TTL_DAYS],
        ),
      );
    } catch (error) {
      // Let the outbox retry after a transient failure, while preserving the
      // atomic claim so another worker cannot process it concurrently.
      await this.db.system(() =>
        this.db.query(
          "update privacy_requests set status='approved',export_error=$2,updated_at=now() where id=$1 and status='processing'",
          [requestId, error instanceof Error ? error.message.slice(0, 1000) : 'Export failed'],
        ),
      );
      throw error;
    }
  }

  async cleanupExpired(): Promise<number> {
    const expired = await this.db.system(() =>
      this.db.query(
        "select id,export_key from privacy_requests where request_type='export' and expires_at is not null and expires_at<now() and export_key is not null limit 100",
        [],
      ),
    );
    for (const row of expired.rows) {
      await this.storage.delete(row.export_key);
      await this.db.system(() =>
        this.db.query('update privacy_requests set export_key=null,updated_at=now() where id=$1 and export_key=$2', [
          row.id,
          row.export_key,
        ]),
      );
    }
    return expired.rowCount ?? 0;
  }
}
