import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { isUuid, optString } from '../common/validation';

const STATUSES = ['pending', 'approved', 'rejected', 'expired', 'cancelled', 'execution_pending', 'executed', 'execution_failed'];
const RISK = ['low', 'medium', 'high', 'critical'];
@Injectable()
export class AgentApprovalsService {
  constructor(private readonly db: DatabaseService) {}
  async list(t: string, status?: string, raw?: string) {
    if (status && !STATUSES.includes(status)) throw new BadRequestException('Invalid approval status');
    const n = Math.min(Math.max(Number(raw ?? 50) || 50, 1), 100);
    return (
      await this.db.query(
        `select a.*,e.name employee_name from approval_requests a join ai_employees e on e.id=a.employee_id where a.tenant_id=$1 ${status ? 'and a.status=$2' : ''} order by a.created_at desc limit $${status ? 3 : 2}`,
        status ? [t, status, n] : [t, n],
      )
    ).rows;
  }
  async detail(t: string, id: string) {
    const a = (
      await this.db.query(
        'select a.*,e.name employee_name from approval_requests a join ai_employees e on e.id=a.employee_id where a.tenant_id=$1 and a.id=$2',
        [t, id],
      )
    ).rows[0];
    if (!a) throw new NotFoundException('Approval request not found');
    return { ...a, history: await this.history(t, id) };
  }
  async history(t: string, id: string) {
    return (await this.db.query('select * from approval_decisions where tenant_id=$1 and request_id=$2 order by created_at', [t, id])).rows;
  }
  async policies(t: string) {
    return (await this.db.query('select * from approval_policies where tenant_id=$1 order by name', [t])).rows;
  }
  async createPolicy(t: string, actor: string, b: any) {
    const name = optString(b, 'name', 160);
    const action = optString(b, 'actionType', 120);
    const risk = b.riskClassification ?? 'high';
    if (!name || !action || !RISK.includes(risk)) throw new BadRequestException('Invalid approval policy');
    return (
      await this.db.query(
        'insert into approval_policies(tenant_id,name,action_type,risk_classification,approver_roles,approver_user_ids,expiration_seconds,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning *',
        [
          t,
          name,
          action,
          risk,
          Array.isArray(b.approverRoles) ? b.approverRoles : [],
          Array.isArray(b.approverUserIds) ? b.approverUserIds : [],
          Math.min(Math.max(Number(b.expirationSeconds) || 86400, 60), 2592000),
          actor,
        ],
      )
    ).rows[0];
  }
  async updatePolicy(t: string, id: string, b: any) {
    const p = (await this.db.query('select * from approval_policies where tenant_id=$1 and id=$2', [t, id])).rows[0];
    if (!p) throw new NotFoundException('Approval policy not found');
    return (
      await this.db.query(
        'update approval_policies set enabled=coalesce($3,enabled),approver_roles=coalesce($4,approver_roles),approver_user_ids=coalesce($5,approver_user_ids),expiration_seconds=coalesce($6,expiration_seconds),updated_at=now() where tenant_id=$1 and id=$2 returning *',
        [t, id, b.enabled, b.approverRoles, b.approverUserIds, b.expirationSeconds],
      )
    ).rows[0];
  }
  async create(t: string, actor: string, b: any) {
    if (!isUuid(b.employeeId)) throw new BadRequestException('employeeId must be a UUID');
    const action = optString(b, 'actionType', 120),
      desc = optString(b, 'actionDescription', 2000);
    if (!action || !desc || !RISK.includes(b.riskClassification))
      throw new BadRequestException('actionType, actionDescription and riskClassification are required');
    return this.db.transaction(async (c) => {
      if (!(await c.query('select id from ai_employees where tenant_id=$1 and id=$2', [t, b.employeeId])).rowCount)
        throw new NotFoundException('AI employee not found');
      if (b.taskId && !(await c.query('select id from agent_tasks where tenant_id=$1 and id=$2', [t, b.taskId])).rowCount)
        throw new NotFoundException('Task not found');
      const payload = b.actionPayload ?? {};
      const fp = createHash('sha256')
        .update(JSON.stringify({ employeeId: b.employeeId, actionType: action, payload }))
        .digest('hex');
      const policy = (
        await c.query(
          'select * from approval_policies where tenant_id=$1 and action_type=$2 and enabled order by case when risk_classification=$3 then 0 else 1 end limit 1',
          [t, action, b.riskClassification],
        )
      ).rows[0];
      const expires = new Date(Date.now() + Number(policy?.expiration_seconds ?? 86400) * 1000);
      const row = (
        await c.query(
          'insert into approval_requests(tenant_id,employee_id,task_id,action_type,action_description,action_payload,action_fingerprint,risk_classification,policy_id,assigned_approver,requested_by,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *',
          [
            t,
            b.employeeId,
            b.taskId ?? null,
            action,
            desc,
            JSON.stringify(payload),
            fp,
            b.riskClassification,
            policy?.id ?? null,
            policy?.approver_user_ids?.[0] ?? null,
            actor,
            expires,
          ],
        )
      ).rows[0];
      if (b.taskId)
        await c.query(
          "update agent_tasks set status='waiting_approval',updated_at=now() where tenant_id=$1 and id=$2 and status in ('pending','assigned','running')",
          [t, b.taskId],
        );
      await c.query("insert into outbox_events(tenant_id,event_type,payload) values($1,'approval.requested',$2)", [
        t,
        JSON.stringify({ approvalId: row.id }),
      ]);
      await c.query(
        "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,metadata) values($1,$2,'approval.requested','approval_request',$3,$4)",
        [t, actor, row.id, JSON.stringify({ actionType: action, risk: b.riskClassification })],
      );
      return row;
    });
  }
  async decide(t: string, actor: string, id: string, next: string, reason?: unknown) {
    if (!['approved', 'rejected', 'cancelled'].includes(next)) throw new BadRequestException('Invalid decision');
    return this.db.transaction(async (c) => {
      const a = (await c.query('select * from approval_requests where tenant_id=$1 and id=$2 for update', [t, id])).rows[0];
      if (!a) throw new NotFoundException('Approval request not found');
      if (a.status !== 'pending')
        throw new ConflictException({ code: 'APPROVAL_ALREADY_DECIDED', message: 'Approval request is no longer pending' });
      if (new Date(a.expires_at).getTime() <= Date.now()) {
        await c.query("update approval_requests set status='expired',updated_at=now() where id=$1", [id]);
        throw new ConflictException({ code: 'APPROVAL_EXPIRED', message: 'Approval request has expired' });
      }
      const policy = a.policy_id
        ? (await c.query('select * from approval_policies where tenant_id=$1 and id=$2', [t, a.policy_id])).rows[0]
        : null;
      if (
        next !== 'cancelled' &&
        policy &&
        !(
          (policy.approver_user_ids ?? []).includes(actor) ||
          (
            await c.query(
              'select 1 from memberships m join roles r on r.id=m.role_id where m.tenant_id=$1 and m.user_id=$2 and r.code=any($3)',
              [t, actor, policy.approver_roles ?? []],
            )
          ).rowCount
        )
      )
        throw new ForbiddenException('Not an authorized approver');
      const text = typeof reason === 'string' ? reason.slice(0, 2000) : null;
      await c.query(
        "update approval_requests set status=$3,decision_actor=$4,decision_reason=$5,updated_at=now() where tenant_id=$1 and id=$2 and status='pending'",
        [t, id, next, actor, text],
      );
      await c.query(
        "insert into approval_decisions(tenant_id,request_id,from_status,to_status,actor_id,reason) values($1,$2,'pending',$3,$4,$5)",
        [t, id, next, actor, text],
      );
      await c.query(
        "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,metadata) values($1,$2,'approval.decided','approval_request',$3,$4)",
        [t, actor, id, JSON.stringify({ status: next })],
      );
      await c.query("insert into outbox_events(tenant_id,event_type,payload) values($1,'approval.decided',$2)", [
        t,
        JSON.stringify({ approvalId: id, status: next }),
      ]);
      return (await c.query('select * from approval_requests where id=$1', [id])).rows[0];
    });
  }
  async reassign(t: string, actor: string, id: string, userId: unknown) {
    if (!isUuid(userId)) throw new BadRequestException('userId must be a UUID');
    return (
      (
        await this.db.query(
          "update approval_requests set assigned_approver=$3,updated_at=now() where tenant_id=$1 and id=$2 and status='pending' returning *",
          [t, id, userId],
        )
      ).rows[0] ??
      (() => {
        throw new NotFoundException('Pending approval request not found');
      })()
    );
  }
}
