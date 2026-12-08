'use client';

import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ScrollText } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useLookups } from '@/lib/queries';
import { formatDateTime, relativeTime, shortId } from '@/lib/format';
import type { AuditLog } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui/display';
import { Select } from '@/components/ui/form';
import { Pagination, SearchInput, Table, TD, TH, THead, TR, Toolbar, usePagination } from '@/components/ui/table';
import { Button } from '@/components/ui/button';

export default function AuditPage() {
  return (
    <RequirePermission perm="audit.read">
      <Audit />
    </RequirePermission>
  );
}

function Audit() {
  const { user } = useAuth();
  const { userName } = useLookups();
  const [limit, setLimit] = useState(50);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const logs = useQuery({ queryKey: qk.audit(limit), queryFn: () => api<AuditLog[]>('/audit-logs', { query: { limit } }) });

  const actions = useMemo(() => [...new Set((logs.data ?? []).map((l) => l.action))].sort(), [logs.data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (logs.data ?? []).filter(
      (l) =>
        (!action || l.action === action) &&
        (!q || [l.action, l.entity_type, l.entity_id, l.actor_id].some((v) => String(v ?? '').toLowerCase().includes(q))),
    );
  }, [logs.data, search, action]);
  const page = usePagination(filtered, 15);

  const actor = (id: string | null) => {
    if (!id) return 'System';
    if (id === user?.id) return 'You';
    const name = userName(id);
    return name === 'Team member' ? `User ${shortId(id)}` : name;
  };

  return (
    <>
      <PageHeader title="Audit log" description="A record of sensitive actions in this workspace, newest first." />
      <Card>
        <Toolbar>
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              page.setPage(1);
            }}
            placeholder="Search action, entity or ID…"
            className="w-full sm:w-72"
          />
          <Select
            aria-label="Filter by action"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              page.setPage(1);
            }}
            className="w-full sm:w-56"
          >
            <option value="">All actions</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </Select>
          <div className="flex-1" />
          <label className="flex items-center gap-2 text-xs text-muted">
            Load latest
            <Select aria-label="Number of entries to load" value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="w-20">
              {[25, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </label>
        </Toolbar>
        {logs.isLoading ? (
          <LoadingBlock rows={6} />
        ) : logs.isError ? (
          <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState icon={ScrollText} title={logs.data?.length ? 'No entries match your filters' : 'No audit entries yet'} />
        ) : (
          <>
            <Table>
              <THead>
                <TH className="w-8">
                  <span className="sr-only">Details</span>
                </TH>
                <TH>Action</TH>
                <TH>Actor</TH>
                <TH>Entity</TH>
                <TH>When</TH>
              </THead>
              <tbody>
                {page.items.map((l) => {
                  const open = expanded === l.id;
                  const hasMeta = l.metadata && Object.keys(l.metadata).length > 0;
                  return (
                    <Fragment key={l.id}>
                      <TR>
                        <TD>
                          <Button variant="ghost" size="icon-sm" onClick={() => setExpanded(open ? null : l.id)} aria-expanded={open} aria-label={open ? 'Hide details' : 'Show details'}>
                            {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                          </Button>
                        </TD>
                        <TD>
                          <Badge tone="primary">{l.action}</Badge>
                        </TD>
                        <TD className="whitespace-nowrap">{actor(l.actor_id)}</TD>
                        <TD className="text-muted">
                          {l.entity_type ?? '—'}
                          {l.entity_id && <span className="ml-1.5 font-mono text-xs text-subtle">{shortId(l.entity_id)}</span>}
                        </TD>
                        <TD className="whitespace-nowrap text-muted" title={formatDateTime(l.created_at)}>
                          {relativeTime(l.created_at)}
                        </TD>
                      </TR>
                      {open && (
                        <tr className="border-b border-border bg-surface-2/50">
                          <td colSpan={5} className="px-5 py-3">
                            <dl className="grid gap-2 text-xs sm:grid-cols-3">
                              <div>
                                <dt className="text-muted">Timestamp</dt>
                                <dd className="text-fg">{formatDateTime(l.created_at)}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Actor ID</dt>
                                <dd className="font-mono break-all text-fg">{l.actor_id ?? '—'}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Entity ID</dt>
                                <dd className="font-mono break-all text-fg">{l.entity_id ?? '—'}</dd>
                              </div>
                            </dl>
                            <p className="mt-3 mb-1 text-xs text-muted">Metadata</p>
                            {hasMeta ? (
                              <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs text-fg scrollbar-thin">{JSON.stringify(l.metadata, null, 2)}</pre>
                            ) : (
                              <p className="text-xs text-subtle">No metadata recorded.</p>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </Table>
            <Pagination {...page} />
          </>
        )}
      </Card>
    </>
  );
}
