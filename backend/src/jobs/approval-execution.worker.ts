import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/client';
import { closeOpenAttempt } from '../agent-tasks/agent-tasks.service';
import { ApprovedToolExecutionService } from '../agent-approvals/approved-tool-execution.service';

/** Executes an approved action after the outbox claim has committed. */
@Injectable()
export class ApprovalExecutionWorker {
  constructor(
    private readonly db: DatabaseService,
    private readonly facade: ApprovedToolExecutionService,
  ) {}

  async process(tenantId: string, approvalId: string) {
    const idempotencyKey = `approval:${approvalId}`;
    const result = await this.facade.execute({ tenantId, approvalId, idempotencyKey });
    await this.db.system(() =>
      this.db.transaction(async (client) => {
        const approval = (
          await client.query('select id,task_id,status from approval_requests where tenant_id=$1 and id=$2 for update', [
            tenantId,
            approvalId,
          ])
        ).rows[0];
        if (!approval) return;
        const next = result.ok ? 'executed' : 'execution_failed';
        await client.query(
          "update approval_requests set status=$3,updated_at=now() where tenant_id=$1 and id=$2 and status in ('approved','execution_pending')",
          [tenantId, approvalId, next],
        );
        if (approval.task_id) {
          const taskStatus = result.ok ? 'completed' : 'failed';
          const moved = await client.query(
            "update agent_tasks set status=$3,completed_at=case when $3='completed' then now() else completed_at end,failure_reason=case when $3='failed' then $4 else failure_reason end,updated_at=now() where tenant_id=$1 and id=$2 and status='waiting_approval'",
            [tenantId, approval.task_id, taskStatus, result.ok ? null : result.error],
          );
          if (moved.rowCount) await closeOpenAttempt(client, tenantId, approval.task_id, taskStatus, result.ok ? null : result.error);
        }
        await client.query(
          "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,metadata) values($1,null,$2,'approval_request',$3,$4)",
          [
            tenantId,
            result.ok ? 'approval.execution.succeeded' : 'approval.execution.failed',
            approvalId,
            JSON.stringify({ executionId: result.executionId }),
          ],
        );
        await client.query("insert into outbox_events(tenant_id,event_type,payload) values($1,'approval.execution.notification',$2)", [
          tenantId,
          JSON.stringify({ approvalId, status: next, executionId: result.executionId }),
        ]);
      }),
    );
    return result;
  }
}
