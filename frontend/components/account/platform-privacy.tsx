'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Download, FileDown, RefreshCw } from 'lucide-react';
import { api, download, errorMessage } from '@/lib/api';
import { useApiMutation } from '@/lib/queries';
import { formatDateTime, relativeTime } from '@/lib/format';
import type { PlatformTenant, PrivacyRequest } from '@/lib/types';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';

const pk = {
  tenants: ['platform', 'tenants'] as const,
  requests: (tenantId: string) => ['platform', 'privacy-requests', tenantId] as const,
};

export function PlatformPrivacy() {
  return (
    <>
      <PageHeader title="Privacy requests" description="Platform operations: data export and deletion requests for business workspaces." />
      <PrivacyConsole />
    </>
  );
}

/* ---------------- Console ---------------- */

const requestSchema = z.object({
  type: z.enum(['export', 'deletion']),
  reason: z.string().trim().max(1000, 'At most 1000 characters'),
});

function PrivacyConsole() {
  const toast = useToast();
  const [tenantId, setTenantId] = useState('');
  const [creating, setCreating] = useState(false);
  const [decision, setDecision] = useState<{ request: PrivacyRequest; status: 'approved' | 'rejected' } | null>(null);
  const [exportNow, setExportNow] = useState(false);

  const tenants = useQuery({ queryKey: pk.tenants, queryFn: () => api<PlatformTenant[]>('/platform/tenants') });
  const requests = useQuery({
    queryKey: pk.requests(tenantId),
    queryFn: () => api<PrivacyRequest[]>(`/platform/privacy-requests/${tenantId}`),
    enabled: Boolean(tenantId),
    // Poll while an export is being generated.
    refetchInterval: (q) => (q.state.data?.some((r) => ['approved', 'processing'].includes(r.status) && r.request_type === 'export') ? 5000 : false),
  });

  const create = useApiMutation<z.infer<typeof requestSchema>>({
    mutationFn: (v) => api('/platform/privacy-requests', { method: 'POST', body: { tenantId, type: v.type, reason: v.reason || undefined } }),
    invalidate: [pk.requests(tenantId)],
    success: 'Privacy request created',
    errorTitle: 'Could not create request',
    onSuccess: () => setCreating(false),
  });
  const decide = useApiMutation<{ id: string; status: 'approved' | 'rejected' }>({
    mutationFn: ({ id, status }) => api(`/platform/privacy-requests/${id}/decision`, { method: 'POST', body: { status } }),
    invalidate: [pk.requests(tenantId)],
    success: (_d, v) => `Request ${v.status}`,
    errorTitle: 'Could not record decision',
  });
  const startExport = useApiMutation({
    mutationFn: () => api(`/platform/tenants/${tenantId}/export`),
    invalidate: [pk.requests(tenantId)],
    success: 'Export queued — the file will be ready shortly',
    errorTitle: 'Could not start export',
  });
  const refreshStatus = useApiMutation<string>({
    mutationFn: (id) => api(`/platform/privacy-requests/${id}/status`),
    invalidate: [pk.requests(tenantId)],
    errorTitle: 'Could not refresh status',
  });

  const form = useForm<z.infer<typeof requestSchema>>({ resolver: zodResolver(requestSchema), defaultValues: { type: 'export', reason: '' } });
  const selected = tenants.data?.find((t) => t.id === tenantId);

  return (
    <div className="space-y-6">
      <Notice tone="info" title="How processing works in the current backend">
        Approving an export request queues the export job; the file becomes downloadable once it completes (the list refreshes automatically). <strong>Generate export now</strong> skips the request step. Deletion approvals are recorded for follow-up; the backend does not delete data automatically.
      </Notice>

      <Card>
        <CardHeader title="Workspace" description="Choose the business workspace the request is for." />
        <CardBody>
          {tenants.isLoading ? (
            <LoadingBlock rows={1} className="p-0" />
          ) : tenants.isError ? (
            <ErrorState error={tenants.error} onRetry={() => tenants.refetch()} />
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Workspace" className="min-w-64 flex-1">
                {(p) => (
                  <Select {...p} value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
                    <option value="">Select a workspace…</option>
                    {tenants.data?.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.slug}){t.status !== 'active' ? ` — ${t.status}` : ''}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Button variant="secondary" disabled={!tenantId} onClick={() => setCreating(true)}>
                New request
              </Button>
              <Button disabled={!tenantId} onClick={() => setExportNow(true)}>
                <FileDown className="size-4" /> Generate export now
              </Button>
            </div>
          )}
        </CardBody>
      </Card>

      {tenantId && (
        <Card>
          <CardHeader
            title={`Requests for ${selected?.name ?? 'workspace'}`}
            actions={
              <Button variant="ghost" size="sm" onClick={() => requests.refetch()} loading={requests.isFetching}>
                <RefreshCw className="size-3.5" /> Refresh
              </Button>
            }
          />
          {requests.isLoading ? (
            <LoadingBlock rows={3} />
          ) : requests.isError ? (
            <ErrorState error={requests.error} onRetry={() => requests.refetch()} />
          ) : !requests.data?.length ? (
            <EmptyState title="No privacy requests" description="Requests created for this workspace will appear here." />
          ) : (
            <Table>
              <THead>
                <TH>Type</TH>
                <TH>Status</TH>
                <TH>Created</TH>
                <TH>Details</TH>
                <TH className="text-right">Actions</TH>
              </THead>
              <tbody>
                {requests.data.map((r) => (
                  <TR key={r.id}>
                    <TD>
                      <Badge tone={r.request_type === 'deletion' ? 'danger' : 'info'}>{r.request_type === 'deletion' ? 'Deletion' : 'Export'}</Badge>
                    </TD>
                    <TD>
                      <StatusBadge status={r.status} />
                    </TD>
                    <TD className="whitespace-nowrap text-muted" title={formatDateTime(r.created_at)}>
                      {relativeTime(r.created_at)}
                    </TD>
                    <TD className="max-w-72 text-xs text-muted">
                      {r.export_error ? (
                        <span className="text-danger">{r.export_error}</span>
                      ) : r.status === 'completed' ? (
                        <>
                          {r.export_records ?? 0} records{r.expires_at ? ` · expires ${formatDateTime(r.expires_at)}` : ''}
                        </>
                      ) : (
                        <span className="line-clamp-2">{r.reason || '—'}</span>
                      )}
                    </TD>
                    <TD className="text-right whitespace-nowrap">
                      <div className="flex justify-end gap-1">
                        {r.status === 'requested' && (
                          <>
                            <Button size="sm" variant="secondary" onClick={() => setDecision({ request: r, status: 'approved' })}>
                              Approve
                            </Button>
                            <Button size="sm" variant="outline-danger" onClick={() => setDecision({ request: r, status: 'rejected' })}>
                              Reject
                            </Button>
                          </>
                        )}
                        {['approved', 'processing'].includes(r.status) && (
                          <Button size="sm" variant="ghost" onClick={() => refreshStatus.mutate(r.id)} loading={refreshStatus.isPending && refreshStatus.variables === r.id}>
                            Check status
                          </Button>
                        )}
                        {r.request_type === 'export' && r.status === 'completed' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              download(`/platform/privacy-requests/${r.id}/download`, `orbin-export-${r.tenant_id}-${r.id}.ndjson`).catch((e) => toast.error('Download failed', errorMessage(e)))
                            }
                          >
                            <Download className="size-3.5" /> Download
                          </Button>
                        )}
                      </div>
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New privacy request"
        description={selected ? `For ${selected.name}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" form="privacy-request-form" loading={create.isPending}>
              Create request
            </Button>
          </>
        }
      >
        <form id="privacy-request-form" className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => create.mutateAsync(v).then(() => form.reset()).catch(() => undefined))}>
          <Field label="Request type">
            {(p) => (
              <Select {...p} {...form.register('type')}>
                <option value="export">Data export</option>
                <option value="deletion">Data deletion</option>
              </Select>
            )}
          </Field>
          <Field label="Reason" error={form.formState.errors.reason?.message} hint="Recorded with the request and in the platform audit log.">
            {(p) => <Textarea {...p} rows={3} {...form.register('reason')} />}
          </Field>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(decision)}
        onClose={() => setDecision(null)}
        tone={decision?.status === 'rejected' ? 'danger' : 'primary'}
        title={decision?.status === 'approved' ? 'Approve this request?' : 'Reject this request?'}
        confirmLabel={decision?.status === 'approved' ? 'Approve' : 'Reject'}
        description={`This ${decision?.request.request_type ?? ''} request will be marked ${decision?.status ?? ''}. Decisions cannot be changed afterwards.`}
        onConfirm={() => (decision ? decide.mutateAsync({ id: decision.request.id, status: decision.status }) : undefined)}
      />
      <ConfirmDialog
        open={exportNow}
        onClose={() => setExportNow(false)}
        tone="primary"
        title="Generate a data export?"
        confirmLabel="Generate export"
        description={`A full export of ${selected?.name ?? 'this workspace'} will be created as an approved request and processed in the background. The action is recorded in the platform audit log.`}
        onConfirm={() => startExport.mutateAsync()}
      />
    </div>
  );
}
