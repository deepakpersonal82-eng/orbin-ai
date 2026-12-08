import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/client';

@Injectable()
export class PlatformPrivacyService {
  constructor(private readonly db: DatabaseService) {}
  async exportTenant(tenantId: string, actorId: string) {
    return this.db.transaction(async (client) => {
      const tenant = await client.query('select id from tenants where id=$1', [tenantId]);
      if (!tenant.rowCount) throw new NotFoundException('Tenant not found');
      const request = await client.query(
        "insert into privacy_requests(tenant_id,request_type,requested_by,status) values($1,'export',$2,'approved') returning id,tenant_id,status,created_at",
        [tenantId, actorId],
      );
      await client.query("insert into outbox_events(tenant_id,event_type,payload) values($1,'privacy.export.requested',$2)", [
        tenantId,
        JSON.stringify({ requestId: request.rows[0].id }),
      ]);
      await client.query(
        "insert into platform_audit_logs(actor_id,action,entity_type,entity_id,metadata) values($1,'platform.privacy.export.requested','tenant',$2,$3)",
        [actorId, tenantId, JSON.stringify({ requestId: request.rows[0].id })],
      );
      return request.rows[0];
    });
  }
}
