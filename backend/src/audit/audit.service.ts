import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/client';
@Injectable()
export class AuditService {
  constructor(private readonly db: DatabaseService) {}
  async list(tenantId: string, limit = 50) {
    const safe = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 50;
    return (
      await this.db.query(
        'select id,actor_id,action,entity_type,entity_id,metadata,created_at from audit_logs where tenant_id=$1 order by created_at desc limit $2',
        [tenantId, safe],
      )
    ).rows;
  }
}
