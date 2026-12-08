import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/client';
import { AiEngineService, type ApprovedToolContext } from '../ai-engine/ai-engine.service';

export type ApprovedAction = {
  tenantId: string;
  approvalId: string;
  executionId?: string;
  idempotencyKey: string;
};
export type ApprovedExecutionResult =
  { ok: true; result: unknown; executionId: string } | { ok: false; executionId: string; error: string };

function fingerprint(employeeId: string, actionType: string, payload: unknown) {
  return createHash('sha256').update(JSON.stringify({ employeeId, actionType, payload })).digest('hex');
}
function sameFingerprint(a: string, b: string) {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The only approved-action bridge to the existing registry. It does not expose
 * registry definitions and never executes while its reservation transaction is open.
 */
@Injectable()
export class ApprovedToolExecutionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ai: AiEngineService,
  ) {}

  async execute(action: ApprovedAction): Promise<ApprovedExecutionResult> {
    const reserved = await this.db.system(() =>
      this.db.transaction(async (client) => {
        const approval = (
          await client.query(
            `select a.*,e.status employee_status,v.allowed_tools,v.id employee_version_id,t.id tenant_id
           from approval_requests a join ai_employees e on e.id=a.employee_id and e.tenant_id=a.tenant_id
           left join ai_employee_versions v on v.id=e.active_version_id
           join tenants t on t.id=a.tenant_id
          where a.tenant_id=$1 and a.id=$2 for update`,
            [action.tenantId, action.approvalId],
          )
        ).rows[0];
        if (!approval) throw new NotFoundException('Approval request not found');
        if (!['approved', 'execution_pending'].includes(approval.status)) throw new ConflictException('Approval is not executable');
        if (new Date(approval.expires_at).getTime() <= Date.now()) throw new ConflictException('Approval has expired');
        if (['inactive', 'paused'].includes(approval.employee_status)) throw new ForbiddenException('AI employee is not active');
        const expected = fingerprint(approval.employee_id, approval.action_type, approval.action_payload);
        if (!sameFingerprint(expected, approval.action_fingerprint))
          throw new ConflictException('Approved action payload fingerprint mismatch');
        if (!Array.isArray(approval.allowed_tools) || !approval.allowed_tools.includes(approval.action_type))
          throw new ForbiddenException('Tool is not currently authorized for this AI employee');
        if (
          approval.task_id &&
          !(await client.query('select id from agent_tasks where tenant_id=$1 and id=$2', [action.tenantId, approval.task_id])).rowCount
        )
          throw new ForbiddenException('Related task is not owned by the tenant');
        if (!/^[A-Za-z0-9._:-]{8,160}$/.test(action.idempotencyKey)) throw new ConflictException('Invalid execution idempotency key');
        const existing = (
          await client.query('select id,status,result,error from approval_executions where tenant_id=$1 and idempotency_key=$2', [
            action.tenantId,
            action.idempotencyKey,
          ])
        ).rows[0];
        if (existing && existing.status !== 'failed') return { existing, approval };
        const execution = (
          await client.query(
            `insert into approval_executions(id,tenant_id,request_id,idempotency_key,status,execution_state,attempt_number)
         values($1,$2,$3,$4,'running','executing',1) returning id`,
            [action.executionId ?? randomUUID(), action.tenantId, action.approvalId, action.idempotencyKey],
          )
        ).rows[0];
        await client.query("update approval_requests set status='execution_pending',updated_at=now() where id=$1 and status='approved'", [
          action.approvalId,
        ]);
        return { execution, approval };
      }),
    );

    if ('existing' in reserved) {
      if (reserved.existing.status === 'succeeded')
        return { ok: true, result: reserved.existing.result, executionId: reserved.existing.id };
      return { ok: false, error: 'Execution is already in progress', executionId: reserved.existing.id };
    }
    const { approval, execution } = reserved;
    const context: ApprovedToolContext = {
      tenantId: action.tenantId,
      employeeId: approval.employee_id,
      approvalId: approval.id,
      approvalExecutionId: execution.id,
      taskId: approval.task_id ?? undefined,
      idempotencyKey: action.idempotencyKey,
      mode: 'approved_action',
      conversationId: approval.action_payload?.conversationId,
    };
    try {
      const result = await this.ai.executeRegisteredTool(approval.action_type, approval.action_payload, approval.allowed_tools, context);
      await this.db.system(() =>
        this.db.transaction((client) =>
          client.query(
            "update approval_executions set status='succeeded',execution_state='succeeded',result=$2,completed_at=now() where id=$1 and tenant_id=$3",
            [execution.id, JSON.stringify(result), action.tenantId],
          ),
        ),
      );
      return { ok: true, result, executionId: execution.id };
    } catch (error) {
      const safe = error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 500) : 'Approved tool execution failed';
      await this.db.system(() =>
        this.db.transaction((client) =>
          client.query(
            "update approval_executions set status='failed',execution_state='permanent_failure',sanitized_error_message=$2,last_error_code='TOOL_EXECUTION_FAILED',completed_at=now() where id=$1 and tenant_id=$3",
            [execution.id, safe, action.tenantId],
          ),
        ),
      );
      return { ok: false, error: safe, executionId: execution.id };
    }
  }
}
