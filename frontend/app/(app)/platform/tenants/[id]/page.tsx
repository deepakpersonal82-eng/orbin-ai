'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Bot, CalendarDays, MessagesSquare, Pause, Play, ShieldCheck, Target, Users } from 'lucide-react';
import { api, humanize } from '@/lib/api';
import { formatDate, formatDateTime, formatMoney, relativeTime } from '@/lib/format';
import type { PlatformCategory, PlatformTenantDetail } from '@/lib/types';
import { useApiMutation } from '@/lib/queries';
import { Select } from '@/components/ui/form';
import { PlatformGate } from '@/components/platform/platform-gate';
import { pk, useTenantStatusMutation } from '@/components/platform/keys';
import { Badge, Card, CardBody, CardHeader, DescriptionList, EmptyState, ErrorState, LoadingBlock, PageHeader, Stat, StatusBadge } from '@/components/ui/display';
import { Button, LinkButton } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';

export default function PlatformTenantPage() {
  return (
    <PlatformGate title="Business">
      <TenantDetail />
    </PlatformGate>
  );
}

function TenantDetail() {
  const { id } = useParams<{ id: string }>();
  const tenant = useQuery({ queryKey: pk.tenant(id), queryFn: () => api<PlatformTenantDetail>(`/platform/tenants/${id}`) });
  const [confirm, setConfirm] = useState(false);
  const changeStatus = useTenantStatusMutation();

  if (tenant.isLoading) return <LoadingBlock rows={8} />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  const t = tenant.data!;
  const active = t.status === 'active';
  const owner = t.members.find((m) => ['admin', 'business_owner'].includes(m.role)) ?? t.members[0];

  return (
    <>
      <Link href="/platform/tenants" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> All businesses
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {t.name} <StatusBadge status={t.status} />
          </span>
        }
        description={`${t.category ?? 'Uncategorised'} · joined ${formatDate(t.created_at)} · ${t.slug}`}
        actions={
          <>
            <LinkButton href="/privacy" variant="secondary">
              <ShieldCheck className="size-4" /> Privacy requests
            </LinkButton>
            <Button variant={active ? 'outline-danger' : 'primary'} onClick={() => setConfirm(true)}>
              {active ? <Pause className="size-4" /> : <Play className="size-4" />}
              {active ? 'Suspend' : 'Reactivate'}
            </Button>
          </>
        }
      />

      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <Stat label="Customers" value={t.usage.customers} icon={Users} />
          <Stat label="Conversations" value={t.usage.conversations} icon={MessagesSquare} hint={`${t.usage.messages} messages`} />
          <Stat label="Appointments" value={t.usage.appointments} icon={CalendarDays} />
          <Stat label="Leads" value={t.usage.leads} icon={Target} />
          <Stat label="AI usage" value={t.usage.usage} icon={Bot} hint={`${t.usage.knowledge_sources} knowledge sources`} />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Business" />
            <CardBody>
              <DescriptionList
                items={[
                  { label: 'Owner', value: owner ? owner.display_name || owner.email : '—' },
                  { label: 'Owner email', value: owner?.email },
                  { label: 'Owner phone', value: owner?.phone },
                  { label: 'Email verified', value: owner?.email_verified_at ? formatDate(owner.email_verified_at) : 'Not verified' },
                  { label: 'Business type', value: <CategoryControl tenantId={t.id} current={t.category_code} /> },
                  { label: 'Address', value: t.address },
                  { label: 'Time zone', value: t.timezone },
                  { label: 'Onboarding', value: t.onboarding_status ? <StatusBadge status={t.onboarding_status} /> : '—' },
                  { label: 'Business ID', value: <span className="font-mono text-xs">{t.id}</span> },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Subscription" />
            <CardBody className="space-y-5">
              <DescriptionList
                items={[
                  { label: 'Plan', value: t.plan_name ? <Badge tone="primary">{t.plan_name}</Badge> : 'No plan' },
                  { label: 'Price', value: t.plan_name ? `${formatMoney(t.monthly_minor, t.currency ?? 'INR')} / month` : '—' },
                  { label: 'Status', value: t.subscription_status ? <StatusBadge status={t.subscription_status} /> : '—' },
                  { label: 'Renews', value: t.renews_at ? formatDate(t.renews_at) : '—' },
                ]}
              />
              <div>
                <p className="mb-2 text-xs font-medium text-muted">Recent invoices</p>
                {t.invoices.length === 0 ? (
                  <p className="text-sm text-subtle">No invoices.</p>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {t.invoices.map((i) => (
                      <li key={i.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="text-muted">{formatDate(i.created_at)}</span>
                        <span className="tabular-nums text-fg">{formatMoney(i.amount_minor, i.currency)}</span>
                        <StatusBadge status={i.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardBody>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Team" description={`${t.members.length} member${t.members.length === 1 ? '' : 's'}`} />
            <Table>
              <THead>
                <TH>Member</TH>
                <TH>Role</TH>
                <TH>Joined</TH>
              </THead>
              <tbody>
                {t.members.map((m) => (
                  <TR key={m.id}>
                    <TD>
                      <p className="text-fg">{m.display_name || m.email}</p>
                      {m.display_name && <p className="text-xs text-muted">{m.email}</p>}
                    </TD>
                    <TD>
                      <Badge>{humanize(m.role)}</Badge>
                    </TD>
                    <TD className="text-muted">{formatDate(m.joined_at)}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </Card>
          <Card>
            <CardHeader title="AI employees" />
            {t.aiEmployees.length === 0 ? (
              <EmptyState icon={Bot} title="No AI employees" />
            ) : (
              <ul className="divide-y divide-border">
                {t.aiEmployees.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 px-5 py-3">
                    <Bot className="size-4 text-subtle" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-fg">{e.name}</p>
                      <p className="text-xs text-muted">
                        {humanize(e.type)} · website chat {e.public_chat_enabled ? 'on' : 'off'}
                      </p>
                    </div>
                    <StatusBadge status={e.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card>
          <CardHeader title="Recent activity" description="The business's own audit log, newest first." />
          {t.recentAudit.length === 0 ? (
            <EmptyState title="No activity recorded" />
          ) : (
            <Table>
              <THead>
                <TH>Action</TH>
                <TH>Entity</TH>
                <TH>When</TH>
              </THead>
              <tbody>
                {t.recentAudit.map((a) => (
                  <TR key={a.id}>
                    <TD>
                      <Badge tone="primary">{a.action}</Badge>
                    </TD>
                    <TD className="text-muted">{a.entity_type ?? '—'}</TD>
                    <TD className="text-muted" title={formatDateTime(a.created_at)}>
                      {relativeTime(a.created_at)}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        tone={active ? 'danger' : 'primary'}
        title={active ? `Suspend ${t.name}?` : `Reactivate ${t.name}?`}
        description={
          active
            ? 'Its team can no longer use the dashboard and its website chat stops working until you reactivate it. No data is deleted.'
            : 'Its team and website chat will work again immediately.'
        }
        confirmLabel={active ? 'Suspend business' : 'Reactivate business'}
        onConfirm={() => changeStatus.mutateAsync({ id: t.id, action: active ? 'suspend' : 'reactivate' })}
      />
    </>
  );
}

/** Moves the business to another category; its questionnaire, AI rules and starter suggestions follow. */
function CategoryControl({ tenantId, current }: { tenantId: string; current: string | null }) {
  const categories = useQuery({ queryKey: pk.categories, queryFn: () => api<PlatformCategory[]>('/platform/categories') });
  const [value, setValue] = useState(current ?? '');
  const [confirm, setConfirm] = useState(false);
  const change = useApiMutation<string>({
    mutationFn: (categoryCode) => api(`/platform/tenants/${tenantId}/category`, { method: 'POST', body: { categoryCode } }),
    invalidate: [['platform']],
    success: 'Business type changed',
    errorTitle: 'Could not change business type',
  });
  const label = (code: string) => categories.data?.find((c) => c.code === code)?.label ?? code;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Business type" className="max-w-56" value={value} onChange={(e) => setValue(e.target.value)} disabled={categories.isLoading}>
        {!current && <option value="">Uncategorised</option>}
        {(categories.data ?? []).map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
            {c.active ? '' : ' (inactive)'}
          </option>
        ))}
      </Select>
      {value && value !== (current ?? '') && (
        <Button size="sm" onClick={() => setConfirm(true)} loading={change.isPending}>
          Change
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        tone="primary"
        title={`Change business type to ${label(value)}?`}
        description="The business gets this category's setup questionnaire, AI rules and starter suggestions from now on. Its existing services, FAQs and answers are kept. The change is recorded in its audit log."
        confirmLabel="Change business type"
        onConfirm={() => change.mutateAsync(value)}
      />
    </div>
  );
}
