'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { useApiMutation } from '@/lib/queries';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, CardBody, CardHeader, DescriptionList, EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';

type Approval = {
  id: string; status: string; action_type: string; action_description: string; action_payload: unknown; risk_classification: string;
  employee_name?: string; assigned_approver?: string; decision_reason?: string; expires_at: string; created_at: string;
  task_id?: string; history?: Array<{ from_status: string; to_status: string; actor_id: string; reason?: string; created_at: string }>;
};

export default function ApprovalsPage() {
  return <RequirePermission perm="approvals.read"><Approvals /></RequirePermission>;
}

function Approvals() {
  const [status, setStatus] = useState('pending');
  const [selected, setSelected] = useState<Approval | null>(null);
  const list = useQuery({ queryKey: ['approvals', status], queryFn: () => api<Approval[]>('/approvals', { query: { status, limit: 100 } }) });
  const detail = useQuery({ queryKey: ['approval', selected?.id], queryFn: () => api<Approval>(`/approvals/${selected!.id}`), enabled: Boolean(selected?.id) });
  const decision = useApiMutation<{ id: string; action: 'approve' | 'reject' | 'cancel'; reason: string }>({
    mutationFn: ({ id, action, reason }) => api(`/approvals/${id}/${action}`, { method: 'POST', body: { reason } }),
    invalidate: [['approvals', status], ['approval', selected?.id ?? '']],
    success: 'Approval updated', errorTitle: 'Could not update approval',
  });
  const reassign = useApiMutation<{ id: string; userId: string }>({
    mutationFn: ({ id, userId }) => api(`/approvals/${id}/reassign`, { method: 'POST', body: { userId } }),
    invalidate: [['approvals', status], ['approval', selected?.id ?? '']], success: 'Approval reassigned', errorTitle: 'Could not reassign approval',
  });
  const act = (action: 'approve' | 'reject' | 'cancel') => {
    if (!selected || !window.confirm(`${action[0].toUpperCase()}${action.slice(1)} this approval?`)) return;
    const reason = window.prompt('Decision reason (optional):') ?? '';
    decision.mutate({ id: selected.id, action, reason });
  };
  const assign = () => {
    if (!selected) return;
    const userId = window.prompt('Authorized approver user UUID:');
    if (userId) reassign.mutate({ id: selected.id, userId });
  };
  return <>
    <PageHeader title="Approval Center" description="Review sensitive AI employee actions before they execute." actions={<Button variant="secondary" onClick={() => list.refetch()}><RefreshCw className="size-4" /> Refresh</Button>} />
    <div className="mb-4 flex flex-wrap gap-2">{['pending','approved','rejected','expired','execution_failed'].map((s) => <Button key={s} size="sm" variant={status === s ? 'primary' : 'secondary'} onClick={() => { setStatus(s); setSelected(null); }}>{s.replace('_', ' ')}</Button>)}</div>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
      <Card>{list.isLoading ? <LoadingBlock rows={6} /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.length ? <EmptyState icon={ClipboardCheck} title="No approvals" description={`There are no ${status.replace('_', ' ')} approval requests.`} /> : <div className="divide-y divide-border">{list.data.map((a) => <button key={a.id} className="block w-full px-5 py-4 text-left hover:bg-surface-2" onClick={() => setSelected(a)}><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium text-fg">{a.action_description}</p><StatusBadge status={a.status} /></div><div className="mt-2 flex flex-wrap gap-2"><Badge tone={a.risk_classification === 'critical' || a.risk_classification === 'high' ? 'danger' : 'warning'}>{a.risk_classification} risk</Badge><Badge>{a.employee_name ?? 'AI employee'}</Badge><span className="text-xs text-subtle">Expires {new Date(a.expires_at).toLocaleString()}</span></div></button>)}</div>}</Card>
      <Card>{!selected ? <EmptyState icon={ClipboardCheck} title="Select an approval" description="Choose a request to review its action snapshot and history." /> : detail.isLoading ? <LoadingBlock rows={7} /> : detail.isError ? <ErrorState error={detail.error} onRetry={() => detail.refetch()} /> : <><CardHeader title="Approval details" actions={<StatusBadge status={detail.data?.status} />} /><CardBody className="space-y-5"><DescriptionList items={[{ label: 'Action', value: detail.data?.action_type }, { label: 'Risk', value: detail.data?.risk_classification }, { label: 'AI employee', value: detail.data?.employee_name }, { label: 'Related task', value: detail.data?.task_id ?? 'None' }, { label: 'Approver', value: detail.data?.assigned_approver ?? 'Role-based' }, { label: 'Expires', value: detail.data?.expires_at && new Date(detail.data.expires_at).toLocaleString() }]} /><div><p className="mb-1 text-xs text-muted">Requested action</p><p className="text-sm text-fg">{detail.data?.action_description}</p></div><pre className="max-h-48 overflow-auto rounded-lg bg-surface-2 p-3 text-xs text-muted">{JSON.stringify(detail.data?.action_payload, null, 2)}</pre>{['pending'].includes(detail.data?.status ?? '') && <div className="flex flex-wrap gap-2"><Button onClick={() => act('approve')} loading={decision.isPending}>Approve</Button><Button variant="danger" onClick={() => act('reject')} loading={decision.isPending}>Reject</Button><Button variant="secondary" onClick={() => act('cancel')} loading={decision.isPending}>Cancel</Button><Button variant="secondary" onClick={assign} loading={reassign.isPending}>Reassign</Button></div>}<div><p className="mb-2 text-xs font-medium text-muted">Decision history</p>{detail.data?.history?.length ? <ul className="space-y-2 text-xs text-muted">{detail.data.history.map((h, i) => <li key={`${h.created_at}-${i}`} className="rounded border border-border p-2"><StatusBadge status={h.to_status} /> <span>{new Date(h.created_at).toLocaleString()}</span>{h.reason && <p className="mt-1">{h.reason}</p>}</li>)}</ul> : <p className="text-sm text-subtle">No decisions recorded.</p>}</div></CardBody></>}</Card>
    </div>
  </>;
}
