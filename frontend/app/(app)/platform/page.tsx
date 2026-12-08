'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bot, Building2, CalendarDays, IndianRupee, MessagesSquare, UserPlus, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDate, formatMoney, relativeTime } from '@/lib/format';
import type { PlatformOverview } from '@/lib/types';
import { PlatformGate } from '@/components/platform/platform-gate';
import { pk } from '@/components/platform/keys';
import { Card, CardBody, CardHeader, ErrorState, LoadingBlock, PageHeader, Stat, StatusBadge } from '@/components/ui/display';
import { LinkButton } from '@/components/ui/button';

export default function PlatformOverviewPage() {
  return (
    <PlatformGate title="Platform overview">
      <Overview />
    </PlatformGate>
  );
}

function Overview() {
  const overview = useQuery({ queryKey: pk.overview, queryFn: () => api<PlatformOverview>('/platform/overview'), refetchInterval: 60_000 });
  const d = overview.data;
  const loading = overview.isLoading;
  const money = (minor: number | undefined) => formatMoney(minor ?? 0, d?.currency ?? 'INR');

  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Every business on ORBIN at a glance: growth, revenue and activity."
        actions={
          <LinkButton href="/platform/tenants" variant="primary">
            <Building2 className="size-4" /> All businesses
          </LinkButton>
        }
      />
      {overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Businesses" value={d?.tenants ?? 0} icon={Building2} loading={loading} hint={d && `${d.active_tenants} active · ${d.suspended_tenants} suspended`} />
            <Stat label="Monthly recurring revenue" value={money(d?.mrr_minor)} icon={IndianRupee} loading={loading} hint={d && `${d.paying_tenants} paying businesses`} />
            <Stat label="New businesses (30 days)" value={d?.new_tenants_30d ?? 0} icon={UserPlus} loading={loading} hint={d && `${money(d.revenue_minor)} collected to date`} />
            <Stat label="Active AI employees" value={d?.active_ai_employees ?? 0} icon={Bot} loading={loading} hint={d && `${d.users} users on the platform`} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Conversations (30 days)" value={d?.conversations_30d ?? 0} icon={MessagesSquare} loading={loading} hint={d && `${d.conversations} all time`} />
            <Stat label="Messages (30 days)" value={d?.messages_30d ?? 0} icon={MessagesSquare} loading={loading} />
            <Stat label="Appointments (30 days)" value={d?.appointments_30d ?? 0} icon={CalendarDays} loading={loading} hint={d && `${d.appointments} all time`} />
            <Stat label="End customers" value={d?.customers ?? 0} icon={Users} loading={loading} hint="Customers of all businesses" />
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="New businesses" description="Sign-ups per day, last 30 days (UTC)" />
              <CardBody>{loading ? <LoadingBlock rows={4} className="p-0" /> : <SignupChart data={d?.signups ?? []} />}</CardBody>
            </Card>
            <Card>
              <CardHeader title="Recently joined" actions={<Link href="/platform/tenants" className="text-xs font-medium text-primary hover:underline">View all</Link>} />
              {loading ? (
                <LoadingBlock rows={5} />
              ) : (
                <ul className="divide-y divide-border">
                  {d?.recentTenants.map((t) => (
                    <li key={t.id}>
                      <Link href={`/platform/tenants/${t.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-fg">{t.name}</p>
                          <p className="text-xs text-muted">{relativeTime(t.created_at)}</p>
                        </div>
                        <StatusBadge status={t.status} />
                        <ArrowRight className="size-4 text-subtle" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Breakdown title="Businesses by category" rows={d?.byCategory} loading={loading} />
            <Breakdown title="Businesses by plan" rows={d?.byPlan} loading={loading} />
          </div>
        </div>
      )}
    </>
  );
}

function SignupChart({ data }: { data: { day: string; signups: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((p) => p.signups));
  const total = data.reduce((n, p) => n + p.signups, 0);
  const active = hover === null ? null : data[hover];
  const label = (day: string, opts: Intl.DateTimeFormatOptions) => formatDate(day, { ...opts, timeZone: 'UTC' });
  return (
    <div>
      <p className="mb-3 text-xs text-muted" aria-live="polite">
        {active ? `${label(active.day, { dateStyle: 'medium' })}: ${active.signups} new business${active.signups === 1 ? '' : 'es'}` : `${total} new businesses in 30 days`}
      </p>
      <div className="flex h-44 items-end gap-[3px]" role="img" aria-label={`New businesses per day, ${total} in total`} onMouseLeave={() => setHover(null)}>
        {data.map((p, i) => (
          <div key={p.day} className="flex h-full flex-1 items-end rounded-sm hover:bg-surface-2" onMouseEnter={() => setHover(i)}>
            <div className="w-full rounded-t-sm bg-primary transition-[height]" style={{ height: `${(p.signups / max) * 100}%`, minHeight: p.signups ? 3 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-subtle">
        <span>{data[0] ? label(data[0].day, { day: 'numeric', month: 'short' }) : ''}</span>
        <span>{data.length ? label(data[data.length - 1].day, { day: 'numeric', month: 'short' }) : ''}</span>
      </div>
    </div>
  );
}

function Breakdown({ title, rows, loading }: { title: string; rows?: { label: string; count: number }[]; loading: boolean }) {
  const total = (rows ?? []).reduce((n, r) => n + r.count, 0) || 1;
  return (
    <Card>
      <CardHeader title={title} />
      <CardBody>
        {loading ? (
          <LoadingBlock rows={4} className="p-0" />
        ) : (
          <ul className="space-y-3">
            {rows?.map((r) => (
              <li key={r.label}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="text-fg">{r.label}</span>
                  <span className="tabular-nums text-muted">
                    {r.count} <span className="text-subtle">· {Math.round((r.count / total) * 100)}%</span>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(r.count / total) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
