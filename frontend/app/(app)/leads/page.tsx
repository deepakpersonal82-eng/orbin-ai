'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Target } from 'lucide-react';
import { api, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { customerLabel, optionLabel, qk, useApiMutation, useLookups, useOptions } from '@/lib/queries';
import { formatDate, relativeTime } from '@/lib/format';
import type { Lead, LeadStage } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui/display';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Segmented } from '@/components/ui/tabs';
import { Pagination, SearchInput, Table, TD, TH, THead, Toolbar, TR, usePagination } from '@/components/ui/table';
import { cn } from '@/components/ui/cn';
import { AssignSelect } from '@/components/crm/assign-select';

type StageFilter = 'all' | LeadStage;

export default function LeadsPage() {
  return (
    <RequirePermission perm="leads.read">
      <Leads />
    </RequirePermission>
  );
}

/** Lead stages from the backend (GET /meta/options), with their labels. */
function useStages() {
  const { options } = useOptions();
  return { STAGES: (options?.leadStages ?? []).map((o) => o.value), stageLabel: (s: string) => optionLabel(options?.leadStages, s) };
}

function Leads() {
  const { STAGES, stageLabel } = useStages();
  const { can } = useAuth();
  const canManage = can('leads.manage');
  const [stage, setStage] = useState<StageFilter>('all');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const { customerName } = useLookups();

  // Server-side stage filter (GET /leads?stage=); the unfiltered list also drives the summary counts.
  const all = useQuery({ queryKey: qk.leads(), queryFn: () => api<Lead[]>('/leads') });
  const filtered = useQuery({
    queryKey: qk.leads(stage),
    queryFn: () => api<Lead[]>('/leads', { query: { stage } }),
    enabled: stage !== 'all',
  });
  const source = stage === 'all' ? all : filtered;

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of all.data ?? []) m[l.stage] = (m[l.stage] ?? 0) + 1;
    return m;
  }, [all.data]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return source.data ?? [];
    return (source.data ?? []).filter((l) => [l.request, l.source, l.customer_id ? customerName(l.customer_id) : ''].some((v) => v?.toLowerCase().includes(q)));
  }, [source.data, search, customerName]);
  const pager = usePagination(rows, 15);

  const setLeadStage = useApiMutation({
    mutationFn: ({ id, stage }: { id: string; stage: LeadStage }) => api<Lead>(`/leads/${id}/stage`, { method: 'PATCH', body: { stage } }),
    invalidate: [['leads']],
    success: (_d, v) => `Moved to ${humanize(v.stage)}`,
  });
  const assign = useApiMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string | null }) => api<Lead>(`/leads/${id}/assignment`, { method: 'PATCH', body: { userId } }),
    invalidate: [['leads']],
    success: (_d, v) => (v.userId ? 'Lead assigned' : 'Lead unassigned'),
  });

  return (
    <>
      <PageHeader
        title="Leads"
        description="Sales opportunities captured by your AI receptionist and team."
        actions={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New lead
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {STAGES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setStage(stage === s ? 'all' : s);
              pager.setPage(1);
            }}
            aria-pressed={stage === s}
            className={cn('rounded-xl border bg-surface p-3.5 text-left shadow-card transition-colors hover:border-border-strong', stage === s ? 'border-primary ring-2 ring-primary/15' : 'border-border')}
          >
            <p className="text-xs font-medium text-muted">{stageLabel(s)}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{all.isLoading ? '–' : (counts[s] ?? 0)}</p>
          </button>
        ))}
      </div>

      <Card>
        <Toolbar>
          <Segmented<StageFilter>
            label="Filter by stage"
            value={stage}
            onChange={(v) => {
              setStage(v);
              pager.setPage(1);
            }}
            options={[{ value: 'all', label: 'All' }, ...STAGES.map((s) => ({ value: s, label: stageLabel(s) }))]}
          />
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              pager.setPage(1);
            }}
            placeholder="Search request, source or customer"
            className="w-full sm:ml-auto sm:w-72"
          />
        </Toolbar>
        {source.isLoading ? (
          <LoadingBlock rows={6} />
        ) : source.isError ? (
          <ErrorState error={source.error} onRetry={() => source.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Target}
            title={source.data?.length ? 'No leads match your search' : stage === 'all' ? 'No leads yet' : `No ${humanize(stage).toLowerCase()} leads`}
            description={stage === 'all' && !source.data?.length ? 'Leads are created when customers ask about your services, or add one manually.' : undefined}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TH>Request</TH>
                <TH>Customer</TH>
                <TH>Source</TH>
                <TH>Stage</TH>
                <TH>Assigned to</TH>
                <TH>Created</TH>
              </THead>
              <tbody>
                {pager.items.map((l) => (
                  <TR key={l.id}>
                    <TD className="max-w-xs">
                      <p className="line-clamp-2 text-sm">{l.request || <span className="text-muted italic">No details</span>}</p>
                    </TD>
                    <TD>
                      {l.customer_id ? (
                        <Link href={`/customers/${l.customer_id}`} className="font-medium text-primary hover:underline">
                          {customerName(l.customer_id)}
                        </Link>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </TD>
                    <TD className="text-muted">{l.source ? humanize(l.source) : '—'}</TD>
                    <TD>
                      {canManage ? (
                        <Select
                          aria-label="Lead stage"
                          className="h-8 w-32 text-xs"
                          value={l.stage}
                          disabled={setLeadStage.isPending && setLeadStage.variables?.id === l.id}
                          onChange={(e) => setLeadStage.mutate({ id: l.id, stage: e.target.value as LeadStage })}
                        >
                          {STAGES.map((s) => (
                            <option key={s} value={s}>
                              {stageLabel(s)}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <StatusBadge status={l.stage} label={stageLabel(l.stage)} />
                      )}
                    </TD>
                    <TD>
                      <AssignSelect
                        className="h-8 w-40 text-xs"
                        value={l.assigned_to}
                        disabled={!canManage || (assign.isPending && assign.variables?.id === l.id)}
                        onChange={(userId) => assign.mutate({ id: l.id, userId })}
                        label="Assign lead"
                      />
                    </TD>
                    <TD className="text-muted" title={formatDate(l.created_at)}>
                      {relativeTime(l.created_at)}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination {...pager} />
          </>
        )}
      </Card>
      <CreateLeadDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

const schema = z.object({
  customerId: z.string(),
  stage: z.string().min(1, 'Choose a stage'),
  source: z.string().trim().max(50),
  request: z.string().trim().max(5000),
});

function CreateLeadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { STAGES, stageLabel } = useStages();
  const { customers } = useLookups();
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { customerId: '', stage: 'new', source: 'manual', request: '' },
  });
  const create = useApiMutation({
    mutationFn: (v: z.infer<typeof schema>) =>
      api<Lead>('/leads', { method: 'POST', body: { customerId: v.customerId || undefined, stage: v.stage, source: v.source || undefined, request: v.request || undefined } }),
    invalidate: [['leads']],
    success: 'Lead created',
    onSuccess: () => {
      reset();
      onClose();
    },
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New lead"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="create-lead" loading={create.isPending}>
            Create lead
          </Button>
        </>
      }
    >
      <form id="create-lead" className="space-y-4" noValidate onSubmit={handleSubmit((v) => create.mutate(v))}>
        <Field label="Customer" hint={customers.isError ? 'Could not load customers' : 'Optional'}>
          {(p) => (
            <Select {...p} disabled={customers.isLoading} {...register('customerId')}>
              <option value="">No customer</option>
              {customers.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {customerLabel(c)}
                  {c.email && c.name ? ` (${c.email})` : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Stage">
            {(p) => (
              <Select {...p} {...register('stage')}>
                {STAGES.map((s) => (
                  <option key={s} value={s}>
                    {stageLabel(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Source" error={formState.errors.source?.message}>
            {(p) => <Input {...p} placeholder="manual, website, referral…" {...register('source')} />}
          </Field>
        </div>
        <Field label="Request" error={formState.errors.request?.message} hint="What is the customer interested in?">
          {(p) => <Textarea {...p} rows={4} {...register('request')} />}
        </Field>
      </form>
    </Dialog>
  );
}
