'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Building2, Pause, Play } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDate, relativeTime } from '@/lib/format';
import type { PlatformTenant } from '@/lib/types';
import { PlatformGate } from '@/components/platform/platform-gate';
import { pk, useTenantStatusMutation } from '@/components/platform/keys';
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/form';
import { Pagination, SearchInput, Table, TD, TH, THead, TR, Toolbar, usePagination } from '@/components/ui/table';

export default function PlatformTenantsPage() {
  return (
    <PlatformGate title="Businesses">
      <Tenants />
    </PlatformGate>
  );
}

function Tenants() {
  const router = useRouter();
  const tenants = useQuery({ queryKey: pk.tenants, queryFn: () => api<PlatformTenant[]>('/platform/tenants') });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [confirm, setConfirm] = useState<{ tenant: PlatformTenant; action: 'suspend' | 'reactivate' } | null>(null);
  const changeStatus = useTenantStatusMutation();

  const plans = useMemo(() => [...new Set((tenants.data ?? []).map((t) => t.plan_name ?? 'No plan'))].sort(), [tenants.data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (tenants.data ?? []).filter(
      (t) =>
        (!status || t.status === status) &&
        (!plan || (t.plan_name ?? 'No plan') === plan) &&
        (!q || [t.name, t.slug, t.owner_email, t.category, t.id].some((v) => String(v ?? '').toLowerCase().includes(q))),
    );
  }, [tenants.data, search, status, plan]);
  const page = usePagination(filtered, 15);
  const reset = () => page.setPage(1);

  return (
    <>
      <PageHeader title="Businesses" description="Every business workspace on ORBIN. Suspending a business blocks its team and its public chat immediately." />
      <Card>
        <Toolbar>
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              reset();
            }}
            placeholder="Search name, owner email, category…"
            className="w-full sm:w-80"
          />
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              reset();
            }}
            className="w-full sm:w-40"
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </Select>
          <Select
            aria-label="Filter by plan"
            value={plan}
            onChange={(e) => {
              setPlan(e.target.value);
              reset();
            }}
            className="w-full sm:w-40"
          >
            <option value="">All plans</option>
            {plans.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
          <div className="flex-1" />
          {tenants.data && (
            <span className="text-xs text-muted">
              {filtered.length} of {tenants.data.length}
            </span>
          )}
        </Toolbar>
        {tenants.isLoading ? (
          <LoadingBlock rows={8} />
        ) : tenants.isError ? (
          <ErrorState error={tenants.error} onRetry={() => tenants.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState icon={Building2} title={tenants.data?.length ? 'No businesses match your filters' : 'No businesses yet'} />
        ) : (
          <>
            <Table>
              <THead>
                <TH>Business</TH>
                <TH>Owner</TH>
                <TH>Plan</TH>
                <TH className="text-right">Customers</TH>
                <TH className="text-right">Conversations</TH>
                <TH className="text-right">Appointments</TH>
                <TH>Last activity</TH>
                <TH>Status</TH>
                <TH>
                  <span className="sr-only">Actions</span>
                </TH>
              </THead>
              <tbody>
                {page.items.map((t) => (
                  <TR key={t.id} onClick={() => router.push(`/platform/tenants/${t.id}`)}>
                    <TD>
                      <p className="font-medium text-fg">{t.name}</p>
                      <p className="text-xs text-muted">
                        {t.category ?? 'Uncategorised'} · joined {formatDate(t.created_at)}
                      </p>
                    </TD>
                    <TD className="text-muted">{t.owner_email ?? '—'}</TD>
                    <TD>{t.plan_name ? <Badge tone="primary">{t.plan_name}</Badge> : <span className="text-xs text-subtle">No plan</span>}</TD>
                    <TD className="text-right tabular-nums">{t.customers ?? 0}</TD>
                    <TD className="text-right tabular-nums">{t.conversations ?? 0}</TD>
                    <TD className="text-right tabular-nums">{t.appointments ?? 0}</TD>
                    <TD className="whitespace-nowrap text-muted">{t.last_activity_at ? relativeTime(t.last_activity_at) : '—'}</TD>
                    <TD>
                      <StatusBadge status={t.status} />
                    </TD>
                    <TD className="text-right">
                      <Button
                        size="sm"
                        variant={t.status === 'active' ? 'outline-danger' : 'secondary'}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirm({ tenant: t, action: t.status === 'active' ? 'suspend' : 'reactivate' });
                        }}
                      >
                        {t.status === 'active' ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                        {t.status === 'active' ? 'Suspend' : 'Reactivate'}
                      </Button>
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination {...page} />
          </>
        )}
      </Card>
      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        tone={confirm?.action === 'suspend' ? 'danger' : 'primary'}
        title={confirm?.action === 'suspend' ? `Suspend ${confirm?.tenant.name}?` : `Reactivate ${confirm?.tenant.name}?`}
        description={
          confirm?.action === 'suspend'
            ? 'Its team can no longer use the dashboard and its website chat stops working until you reactivate it. No data is deleted.'
            : 'Its team and website chat will work again immediately.'
        }
        confirmLabel={confirm?.action === 'suspend' ? 'Suspend business' : 'Reactivate business'}
        onConfirm={() => (confirm ? changeStatus.mutateAsync({ id: confirm.tenant.id, action: confirm.action }) : undefined)}
      />
    </>
  );
}
