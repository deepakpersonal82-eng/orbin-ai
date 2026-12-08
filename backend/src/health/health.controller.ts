import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../database/client';

@ApiTags('health')
@Controller()
export class HealthController {
  private readonly logger = new Logger(HealthController.name);
  constructor(private readonly database: DatabaseService) {}

  @Get('health/live') live() {
    return { status: 'ok' };
  }

  @Get('health/ready') async ready() {
    try {
      await this.database.ping();
      const result = await this.database.pool.query(
        "select current_setting('server_version') server_version,(select extversion from pg_extension where extname='btree_gist') btree_gist,(select count(*)::int from information_schema.tables where table_schema='public' and table_name='schema_migrations') migration_table",
      );
      const row = result.rows[0];
      if (!row.btree_gist) throw new Error('btree_gist is not installed');
      return {
        status: 'ok',
        database: 'ok',
        postgresVersion: row.server_version,
        extensions: { btreeGist: row.btree_gist },
        migrations: row.migration_table > 0 ? 'available' : 'not_initialized',
      };
    } catch (error) {
      // This endpoint is unauthenticated: the underlying reason (host names, ports, driver messages) goes to the log only.
      this.logger.error(`Readiness check failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException({ code: 'DATABASE_NOT_READY', message: 'Database readiness check failed' });
    }
  }

  @Get('healthz') healthz() {
    return { status: 'ok' };
  }
}
