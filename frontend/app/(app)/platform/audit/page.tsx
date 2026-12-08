'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ScrollText } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime, relativeTime, shortId } from '@/lib/format';
import type { PlatformAuditLog } from '@/lib/types';
import { PlatformGate } from '@/components/platform/platform-gate';
import { pk } from '@/components/platform/keys';
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Pagination, SearchInput, Table, TD, TH, THead, TR, Toolbar, usePagination } from '@/components/ui/table';

export default function PlatformAuditPage() {
  return (
    <PlatformGate title="Platform audit log">
      <Audit />
    </PlatformGate>
  );
}

function Audit() {
  const [limit, setLimit] = useState(100);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const logs = useQuery({ queryKey: pk.audit(limit), queryFn: () => api<PlatformAuditLog[]>('/platform/audit-logs', { query: { limit } }) });

  const actions = useMemo(() => [...new Set((logs.data ?? []).map((l) => l.action))].sort(), [logs.data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (logs.data ?? []).filter(
      (l) => (!action || l.action === action) && (!q || [l.action, l.actor_email, l.entity_name, l.entity_type, l.entity_id].some((v) => String(v ?? '').toLowerCase().includes(q))),
    );
  }, [logs.data, search, action]);
  const page = usePagination(filtered, 20);

  return (
    <>
      <PageHeader title="Platform audit log" description="Every action taken by ORBIN platform operators: MFA verification, business suspensions, category changes and privacy decisions." />
      <Card>
        <Toolbar>
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              page.setPage(1);
            }}
            placeholder="Search operator, action, business…"
            className="w-full sm:w-72"
          />
          <Select
            aria-label="Filter by action"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              page.setPage(1);
            }}
            className="w-full sm:w-60"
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
              {[50, 100, 250, 500].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </label>
        </Toolbar>
        {logs.isLoading ? (
          <LoadingBlock rows={8} />
        ) : logs.isError ? (
          <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState icon={ScrollText} title={logs.data?.length ? 'No entries match your filters' : 'No platform actions yet'} />
        ) : (
          <>
            <Table>
              <THead>
                <TH className="w-8">
                  <span className="sr-only">Details</span>
                </TH>
                <TH>Action</TH>
                <TH>Operator</TH>
                <TH>Target</TH>
                <TH>When</TH>
              </THead>
              <tbody>
                {page.items.map((l) => {
                  const open = expanded === l.id;
                  return (
                    <Fragment key={l.id}>
                      <TR>
                        <TD>
                          <Button variant="ghost" size="icon-sm" onClick={() => setExpanded(open ? null : l.id)} aria-expanded={open} aria-label={open ? 'Hide details' : 'Show details'}>
                            {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                          </Button>
                        </TD>
                        <TD>
                          <Badge tone={l.action.includes('suspend') ? 'danger' : 'primary'}>{l.action}</Badge>
                        </TD>
                        <TD className="text-muted">{l.actor_email ?? (l.actor_id ? shortId(l.actor_id) : 'System')}</TD>
                        <TD className="text-muted">
                          {l.entity_type === 'tenant' && l.entity_id ? (
                            <Link href={`/platform/tenants/${l.entity_id}`} className="text-primary hover:underline">
                              {l.entity_name ?? shortId(l.entity_id)}
                            </Link>
                          ) : (
                            <>
                              {l.entity_type ?? '—'}
                              {l.entity_id && <span className="ml-1.5 font-mono text-xs text-subtle">{shortId(l.entity_id)}</span>}
                            </>
                          )}
                        </TD>
                        <TD className="whitespace-nowrap text-muted" title={formatDateTime(l.created_at)}>
                          {relativeTime(l.created_at)}
                        </TD>
                      </TR>
                      {open && (
                        <tr className="border-b border-border bg-surface-2/50">
                          <td colSpan={5} className="px-5 py-3">
                            <p className="mb-1 text-xs text-muted">{formatDateTime(l.created_at)}</p>
                            {l.metadata && Object.keys(l.metadata).length ? (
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
