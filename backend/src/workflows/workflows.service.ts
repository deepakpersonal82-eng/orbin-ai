import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { optString } from '../common/validation';
@Injectable()
export class WorkflowsService {
  constructor(private readonly db: DatabaseService) {}
  list(t: string) {
    return this.db.query('select * from workflow_definitions where tenant_id=$1 order by updated_at desc', [t]).then((r) => r.rows);
  }
  async detail(t: string, id: string) {
    const w = (await this.db.query('select * from workflow_definitions where tenant_id=$1 and id=$2', [t, id])).rows[0];
    if (!w) throw new NotFoundException('Workflow not found');
    return {
      ...w,
      versions: (
        await this.db.query('select * from workflow_versions where tenant_id=$1 and workflow_id=$2 order by version desc', [t, id])
      ).rows,
      executions: (
        await this.db.query('select * from workflow_executions where tenant_id=$1 and workflow_id=$2 order by created_at desc limit 50', [
          t,
          id,
        ])
      ).rows,
    };
  }
  async create(t: string, u: string, b: any) {
    const name = optString(b, 'name', 160);
    if (!name) throw new BadRequestException('name is required');
    return (
      await this.db.query('insert into workflow_definitions(tenant_id,name,description,created_by) values($1,$2,$3,$4) returning *', [
        t,
        name,
        optString(b, 'description', 2000) ?? '',
        u,
      ])
    ).rows[0];
  }
  async update(t: string, id: string, b: any) {
    const w = (await this.db.query('select id from workflow_definitions where tenant_id=$1 and id=$2', [t, id])).rows[0];
    if (!w) throw new NotFoundException('Workflow not found');
    return (
      await this.db.query(
        'update workflow_definitions set name=coalesce($3,name),description=coalesce($4,description),status=coalesce($5,status),updated_at=now() where tenant_id=$1 and id=$2 returning *',
        [t, id, b.name, b.description, b.status],
      )
    ).rows[0];
  }
  async publish(t: string, id: string, _u: string) {
    return this.db.transaction(async (c) => {
      const w = (await c.query('select * from workflow_definitions where tenant_id=$1 and id=$2 for update', [t, id])).rows[0];
      if (!w) throw new NotFoundException('Workflow not found');
      const latest = (
        await c.query('select * from workflow_versions where tenant_id=$1 and workflow_id=$2 order by version desc limit 1', [t, id])
      ).rows[0];
      if (!latest) throw new ConflictException('Create a workflow version before publishing');
      await c.query("update workflow_versions set status='archived' where tenant_id=$1 and workflow_id=$2 and status='published'", [t, id]);
      await c.query("update workflow_versions set status='published' where id=$1", [latest.id]);
      return (await c.query("update workflow_definitions set status='active',updated_at=now() where id=$1 returning *", [id])).rows[0];
    });
  }
  async execute(t: string, id: string, _u: string, b: any) {
    const w = (
      await this.db.query(
        "select d.id,v.id version_id from workflow_definitions d join workflow_versions v on v.workflow_id=d.id and v.status='published' where d.tenant_id=$1 and d.id=$2 and d.status='active'",
        [t, id],
      )
    ).rows[0];
    if (!w) throw new ConflictException('Workflow is not active or published');
    const key = typeof b.idempotencyKey === 'string' && b.idempotencyKey.length >= 8 ? b.idempotencyKey : `workflow:${id}:${randomUUID()}`;
    return (
      (
        await this.db.query(
          'insert into workflow_executions(tenant_id,workflow_id,version_id,trigger_key,idempotency_key) values($1,$2,$3,$4,$5) on conflict(tenant_id,idempotency_key) do nothing returning *',
          [t, id, w.version_id, optString(b, 'triggerKey', 120) ?? 'manual', key],
        )
      ).rows[0] ?? (await this.db.query('select * from workflow_executions where tenant_id=$1 and idempotency_key=$2', [t, key])).rows[0]
    );
  }
}
