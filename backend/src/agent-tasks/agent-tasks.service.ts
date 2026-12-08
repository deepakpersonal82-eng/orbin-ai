import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/client';
import { isUuid, optString } from '../common/validation';

import { TASK_PRIORITIES, TASK_STATUSES as STATES, TASK_TRANSITIONS as TRANSITIONS } from '../meta/options';

/**
 * Closes the task's running attempt when the task reaches a final or failed state, so attempts never stay "running"
 * after the task ended. `status` is the task's new status.
 */
export async function closeOpenAttempt(client: PoolClient, tenantId: string, taskId: string, status: string, error?: string | null) {
  if (!['completed', 'failed', 'cancelled'].includes(status)) return;
  await client.query(
    "update agent_task_attempts set status=$3,error=case when $3='failed' then $4 else error end,finished_at=now() where tenant_id=$1 and task_id=$2 and status='running'",
    [tenantId, taskId, status, error ?? null],
  );
}

@Injectable()
export class AgentTasksService {
  constructor(private readonly db: DatabaseService) {}

  async list(tenantId: string, status?: string, rawLimit?: string) {
    if (status && !STATES.includes(status)) throw new BadRequestException('Invalid task status');
    const limit = Math.min(Math.max(Number(rawLimit ?? 50) || 50, 1), 100);
    return (
      await this.db.query(
        `select t.*,e.name employee_name from agent_tasks t join ai_employees e on e.id=t.employee_id and e.tenant_id=t.tenant_id
       where t.tenant_id=$1 ${status ? 'and t.status=$2' : ''} order by t.created_at desc limit $${status ? 3 : 2}`,
        status ? [tenantId, status, limit] : [tenantId, limit],
      )
    ).rows;
  }

  async detail(tenantId: string, id: string) {
    const task = (
      await this.db.query(
        'select t.*,e.name employee_name from agent_tasks t join ai_employees e on e.id=t.employee_id where t.tenant_id=$1 and t.id=$2',
        [tenantId, id],
      )
    ).rows[0];
    if (!task) throw new NotFoundException('Task not found');
    const attempts = (
      await this.db.query('select * from agent_task_attempts where tenant_id=$1 and task_id=$2 order by attempt desc', [tenantId, id])
    ).rows;
    const dependencies = (
      await this.db.query('select task_id,depends_on_task_id from agent_task_dependencies where tenant_id=$1 and task_id=$2', [
        tenantId,
        id,
      ])
    ).rows;
    return { ...task, attempts, dependencies };
  }

  async create(tenantId: string, actorId: string, body: any) {
    if (!isUuid(body.employeeId)) throw new BadRequestException('employeeId must be a UUID');
    const title = optString(body, 'title', 200);
    if (!title) throw new BadRequestException('title is required');
    const priority = body.priority ?? 'normal';
    if (!TASK_PRIORITIES.includes(priority)) throw new BadRequestException('Invalid priority');
    const deps = Array.isArray(body.dependsOnTaskIds) ? body.dependsOnTaskIds : [];
    if (deps.some((id: unknown) => !isUuid(id))) throw new BadRequestException('dependsOnTaskIds must contain UUIDs');
    return this.db.transaction(async (client) => {
      const employee = (
        await client.query("select id from ai_employees where tenant_id=$1 and id=$2 and status not in ('inactive')", [
          tenantId,
          body.employeeId,
        ])
      ).rows[0];
      if (!employee) throw new NotFoundException('AI employee not found or inactive');
      for (const dep of deps) {
        if (!(await client.query('select id from agent_tasks where tenant_id=$1 and id=$2', [tenantId, dep])).rowCount)
          throw new BadRequestException('Dependency task not found');
      }
      const task = (
        await client.query(
          `insert into agent_tasks(tenant_id,employee_id,title,description,priority,assigned_to,scheduled_at,deadline_at,max_attempts,created_by)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
          [
            tenantId,
            body.employeeId,
            title,
            optString(body, 'description', 10000) ?? '',
            priority,
            isUuid(body.assignedTo) ? body.assignedTo : null,
            body.scheduledAt ?? null,
            body.deadlineAt ?? null,
            Math.min(Math.max(Number(body.maxAttempts) || 3, 1), 20),
            actorId,
          ],
        )
      ).rows[0];
      for (const dep of deps)
        await client.query('insert into agent_task_dependencies(tenant_id,task_id,depends_on_task_id) values($1,$2,$3)', [
          tenantId,
          task.id,
          dep,
        ]);
      await client.query("insert into outbox_events(tenant_id,event_type,payload) values($1,'agent.task.created',$2)", [
        tenantId,
        JSON.stringify({ taskId: task.id }),
      ]);
      await client.query(
        "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,metadata) values($1,$2,'agent.task.created','agent_task',$3,$4)",
        [tenantId, actorId, task.id, JSON.stringify({ employeeId: body.employeeId })],
      );
      return task;
    });
  }

  async transition(tenantId: string, actorId: string, id: string, body: any) {
    const next = body.status;
    if (!STATES.includes(next)) throw new BadRequestException('Invalid task status');
    return this.db.transaction(async (client) => {
      const task = (await client.query('select * from agent_tasks where tenant_id=$1 and id=$2 for update', [tenantId, id])).rows[0];
      if (!task) throw new NotFoundException('Task not found');
      if (!TRANSITIONS[task.status]?.includes(next))
        throw new ConflictException({ code: 'INVALID_TASK_TRANSITION', message: `Cannot move task from ${task.status} to ${next}` });
      if (next === 'running') {
        const blocked = (
          await client.query(
            "select 1 from agent_task_dependencies d join agent_tasks t on t.id=d.depends_on_task_id where d.tenant_id=$1 and d.task_id=$2 and t.status<>'completed' limit 1",
            [tenantId, id],
          )
        ).rowCount;
        if (blocked) throw new ConflictException({ code: 'TASK_DEPENDENCIES_INCOMPLETE', message: 'Task dependencies are not completed' });
      }
      const attempt = next === 'running' ? task.attempt_count + 1 : task.attempt_count;
      if (next === 'running' && attempt > task.max_attempts)
        throw new ConflictException({ code: 'TASK_RETRY_LIMIT_EXCEEDED', message: 'Task retry limit exceeded' });
      const updated = (
        await client.query(
          "update agent_tasks set status=$3,attempt_count=$4,completed_at=case when $3='completed' then now() else completed_at end,cancelled_at=case when $3='cancelled' then now() else cancelled_at end,failure_reason=case when $3='failed' then $5 else failure_reason end,updated_at=now() where tenant_id=$1 and id=$2 returning *",
          [tenantId, id, next, attempt, optString(body, 'failureReason', 2000)],
        )
      ).rows[0];
      await closeOpenAttempt(client, tenantId, id, next, optString(body, 'failureReason', 2000));
      if (next === 'running')
        await client.query("insert into agent_task_attempts(tenant_id,task_id,attempt,status) values($1,$2,$3,'running')", [
          tenantId,
          id,
          attempt,
        ]);
      await client.query(
        "insert into audit_logs(tenant_id,actor_id,action,entity_type,entity_id,metadata) values($1,$2,'agent.task.transitioned','agent_task',$3,$4)",
        [tenantId, actorId, id, JSON.stringify({ from: task.status, to: next })],
      );
      return updated;
    });
  }
}
