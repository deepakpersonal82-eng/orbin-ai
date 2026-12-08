'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListChecks, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime, fromLocalInput, relativeTime } from '@/lib/format';
import { optionLabel, useAiEmployees, useApiMutation, useLookups, useOptions } from '@/lib/queries';
import type { AgentTask, AgentTaskDetail } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, DescriptionList, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Table, TD, TH, THead, Toolbar, TR } from '@/components/ui/table';

const tk = {
  all: ['tasks'] as const,
  list: (status: string) => ['tasks', 'list', status] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
};

export default function TasksPage() {
  return (
    <RequirePermission perm="tasks.read">
      <Tasks />
    </RequirePermission>
  );
}

function Tasks() {
  const { can } = useAuth();
  const { options } = useOptions();
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useQuery({ queryKey: tk.list(status), queryFn: () => api<AgentTask[]>('/agent-tasks', { query: { status: status || undefined, limit: 100 } }) });
  const priorityTone = (p: string) => (p === 'urgent' ? 'danger' : p === 'high' ? 'warning' : 'neutral');

  return (
    <>
      <PageHeader
        title="AI tasks"
        description="Work assigned to your AI employees. Sensitive steps wait in the Approval Center before they run."
        actions={
          can('tasks.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New task
            </Button>
          )
        }
      />
      <Notice className="mb-5" title="Task status is updated by your team">
        AI employees do not pick up tasks on their own yet. Move a task through its stages here; approvals linked to a task update it automatically.
      </Notice>
      <Card>
        <Toolbar>
          <Select aria-label="Filter by status" className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {(options?.taskStatuses ?? []).map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
          <p className="ml-auto text-xs text-muted">{list.data ? `${list.data.length} tasks` : ''}</p>
        </Toolbar>
        {list.isLoading ? (
          <LoadingBlock rows={6} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <EmptyState icon={ListChecks} title={status ? 'No tasks with this status' : 'No tasks yet'} description="Create a task to give an AI employee a piece of work to track." />
        ) : (
          <Table>
            <THead>
              <TH>Task</TH>
              <TH>AI employee</TH>
              <TH>Priority</TH>
              <TH>Status</TH>
              <TH>Deadline</TH>
              <TH>Created</TH>
            </THead>
            <tbody>
              {list.data.map((t) => (
                <TR key={t.id} onClick={() => setOpenId(t.id)}>
                  <TD className="font-medium text-fg">{t.title}</TD>
                  <TD className="text-muted">{t.employee_name}</TD>
                  <TD>
                    <Badge tone={priorityTone(t.priority)}>{optionLabel(options?.taskPriorities, t.priority)}</Badge>
                  </TD>
                  <TD>
                    <StatusBadge status={t.status} label={optionLabel(options?.taskStatuses, t.status)} />
                  </TD>
                  <TD className="text-muted">{t.deadline_at ? formatDateTime(t.deadline_at) : '—'}</TD>
                  <TD className="text-muted" title={formatDateTime(t.created_at)}>
                    {relativeTime(t.created_at)}
                  </TD>
                </TR>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {creating && <CreateTaskDialog onClose={() => setCreating(false)} />}
      {openId && <TaskDrawer id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function CreateTaskDialog({ onClose }: { onClose: () => void }) {
  const { options } = useOptions();
  const employees = useAiEmployees();
  const [employeeId, setEmployeeId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('');
  const [deadline, setDeadline] = useState('');
  const create = useApiMutation<void, AgentTask>({
    mutationFn: () =>
      api('/agent-tasks', {
        method: 'POST',
        body: { employeeId, title: title.trim(), description: description.trim() || undefined, priority: priority || undefined, deadlineAt: deadline ? fromLocalInput(deadline) : undefined },
      }),
    invalidate: [tk.all],
    success: 'Task created',
    errorTitle: 'Could not create task',
    onSuccess: onClose,
  });
  const usable = (employees.data ?? []).filter((e) => e.status !== 'inactive');
  return (
    <Dialog
      open
      onClose={onClose}
      title="New task"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!employeeId || !title.trim()}>Create task</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="AI employee" required>
          {(p) => (
            <Select {...p} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} disabled={employees.isLoading}>
              <option value="">Choose…</option>
              {usable.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Title" required>{(p) => <Input {...p} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Follow up with last week's no-shows" />}</Field>
        <Field label="Details">{(p) => <Textarea {...p} rows={4} maxLength={10000} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Priority">
            {(p) => (
              <Select {...p} value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">Default</option>
                {(options?.taskPriorities ?? []).map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Deadline">{(p) => <Input {...p} type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />}</Field>
        </div>
      </div>
    </Dialog>
  );
}

function TaskDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useAuth();
  const { options } = useOptions();
  const { userName } = useLookups();
  const task = useQuery({ queryKey: tk.detail(id), queryFn: () => api<AgentTaskDetail>(`/agent-tasks/${id}`) });
  const [failing, setFailing] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const move = useApiMutation<{ status: string; failureReason?: string }>({
    mutationFn: (body) => api(`/agent-tasks/${id}/transition`, { method: 'PATCH', body }),
    invalidate: [tk.all],
    success: (_d, v) => `Task moved to ${optionLabel(options?.taskStatuses, v.status).toLowerCase()}`,
    errorTitle: 'Could not update task',
    onSuccess: () => setFailing(false),
  });
  const cancel = useApiMutation<void>({
    mutationFn: () => api(`/agent-tasks/${id}/cancel`, { method: 'POST' }),
    invalidate: [tk.all],
    success: 'Task cancelled',
  });
  const t = task.data;
  const next = t ? (options?.taskTransitions[t.status] ?? []).filter((s) => s !== 'cancelled') : [];
  const canCancel = t ? (options?.taskTransitions[t.status] ?? []).includes('cancelled') : false;

  return (
    <Dialog open side onClose={onClose} title={t?.title ?? 'Task'} description={t ? `For ${t.employee_name}` : undefined}>
      {task.isLoading ? (
        <LoadingBlock rows={6} />
      ) : task.isError || !t ? (
        <ErrorState error={task.error} onRetry={() => task.refetch()} />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={t.status} label={optionLabel(options?.taskStatuses, t.status)} />
            <Badge>{optionLabel(options?.taskPriorities, t.priority)} priority</Badge>
          </div>
          {t.description && <p className="text-sm whitespace-pre-line text-fg">{t.description}</p>}
          {t.failure_reason && <Notice tone="danger" title="Failure reason">{t.failure_reason}</Notice>}
          <DescriptionList
            items={[
              { label: 'Created', value: formatDateTime(t.created_at) },
              { label: 'Deadline', value: t.deadline_at ? formatDateTime(t.deadline_at) : '—' },
              { label: 'Assigned to', value: t.assigned_to ? userName(t.assigned_to) : '—' },
              { label: 'Attempts', value: `${t.attempt_count} of ${t.max_attempts}` },
              { label: 'Completed', value: t.completed_at ? formatDateTime(t.completed_at) : '—' },
              { label: 'Depends on', value: t.dependencies.length ? `${t.dependencies.length} task(s)` : '—' },
            ]}
          />
          {can('tasks.manage') && (next.length > 0 || canCancel) && (
            <div className="space-y-3 border-t border-border pt-4">
              <p className="text-xs font-medium text-muted">Move to</p>
              <div className="flex flex-wrap gap-2">
                {next.map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={s === 'failed' ? 'outline-danger' : s === 'completed' ? 'primary' : 'secondary'}
                    loading={move.isPending && move.variables?.status === s}
                    disabled={move.isPending}
                    onClick={() => (s === 'failed' ? setFailing(true) : move.mutate({ status: s }))}
                  >
                    {optionLabel(options?.taskStatuses, s)}
                  </Button>
                ))}
                {canCancel && (
                  <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>
                    Cancel task
                  </Button>
                )}
              </div>
              {failing && (
                <div className="space-y-2">
                  <Field label="Why did it fail?">{(p) => <Textarea {...p} rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
                  <div className="flex gap-2">
                    <Button size="sm" variant="danger" loading={move.isPending} onClick={() => move.mutate({ status: 'failed', failureReason: reason.trim() || undefined })}>
                      Mark failed
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setFailing(false)}>Back</Button>
                  </div>
                </div>
              )}
            </div>
          )}
          {t.attempts.length > 0 && (
            <div className="border-t border-border pt-4">
              <p className="mb-2 text-xs font-medium text-muted">Attempts</p>
              <ul className="space-y-1 text-sm">
                {t.attempts.map((a) => (
                  <li key={a.id} className="flex items-center gap-2">
                    <span className="text-fg">#{a.attempt}</span>
                    <StatusBadge status={a.status} />
                    <span className="text-xs text-muted">
                      {formatDateTime(a.started_at)}
                      {a.finished_at ? ` → ${formatDateTime(a.finished_at)}` : ''}
                    </span>
                    {a.error && <span className="text-xs text-danger">{a.error}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title="Cancel this task?"
        description="A cancelled task cannot be restarted."
        confirmLabel="Cancel task"
        onConfirm={() => cancel.mutateAsync()}
      />
    </Dialog>
  );
}
