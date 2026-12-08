'use client';

import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, CheckCircle2, Circle, Headset, MessagesSquare, Target, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useAiEmployees, useLookups, useOnboarding, useOptions } from '@/lib/queries';
import { formatDateTime, relativeTime } from '@/lib/format';
import type { Appointment, Conversation, Overview, TrendPoint } from '@/lib/types';
import { Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Progress, Stat, StatusBadge } from '@/components/ui/display';
import { LinkButton } from '@/components/ui/button';
import { TrendChart } from '@/components/trend-chart';

const CHECKLIST: { key: keyof NonNullable<ReturnType<typeof useOnboarding>['data']>['checklist']; label: string; href: string }[] = [
  { key: 'profile', label: 'Business profile', href: '/business' },
  { key: 'services', label: 'Add services', href: '/business?tab=services' },
  { key: 'hours', label: 'Set business hours', href: '/business?tab=hours' },
  { key: 'faqs', label: 'Add FAQs', href: '/business?tab=faqs' },
  { key: 'appointmentSettings', label: 'Appointment settings', href: '/appointments?tab=settings' },
  { key: 'aiEmployee', label: 'Configure an AI employee', href: '/ai-employees' },
];

export default function OverviewPage() {
  const { can, isPlatform, user } = useAuth();
  const { options } = useOptions();
  const router = useRouter();
  useEffect(() => {
    if (isPlatform) router.replace('/platform');
  }, [isPlatform, router]);

  const range = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86400000);
    return { from: from.toISOString(), to: to.toISOString() };
  }, []);
  const upcomingRange = useMemo(() => {
    const from = new Date();
    return { from: from.toISOString(), to: new Date(from.getTime() + 7 * 86400000).toISOString() };
  }, []);

  const canAnalytics = can('analytics.read.all');
  const overview = useQuery({ queryKey: qk.overview(range.from, range.to), queryFn: () => api<Overview>('/analytics/overview', { query: range }), enabled: canAnalytics });
  const trends = useQuery({ queryKey: qk.trends(range.from, range.to), queryFn: () => api<TrendPoint[]>('/analytics/trends', { query: range }), enabled: canAnalytics });
  const onboarding = useOnboarding();
  const ai = useAiEmployees();
  const appointments = useQuery({
    queryKey: qk.appointments(upcomingRange.from, upcomingRange.to),
    queryFn: () => api<Appointment[]>('/appointments', { query: upcomingRange }),
    enabled: can('appointments.read.all'),
  });
  const conversations = useQuery({ queryKey: qk.conversations, queryFn: () => api<Conversation[]>('/conversations'), enabled: can('conversations.read.all') });
  const { serviceName, customerName } = useLookups();

  if (isPlatform) return null;

  const apptTotal = overview.data?.appointments.reduce((n, a) => n + a.count, 0) ?? 0;
  const upcoming = (appointments.data ?? []).filter((a) => (options?.appointmentOpenStatuses ?? []).includes(a.status)).slice(0, 6);
  const needsAttention = (conversations.data ?? []).filter((c) => c.status === 'human_handover').slice(0, 5);
  const ob = onboarding.data;
  const firstName = user?.display_name?.split(' ')[0];

  return (
    <>
      <PageHeader title={firstName ? `Welcome back, ${firstName}` : 'Overview'} description="What’s happening across your business in the last 30 days." />

      {canAnalytics && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Conversations" value={overview.data?.conversations ?? 0} icon={MessagesSquare} loading={overview.isLoading} />
          <Stat label="Human handovers" value={overview.data?.handovers ?? 0} icon={Headset} loading={overview.isLoading} />
          <Stat label="New leads" value={overview.data?.leads ?? 0} icon={Target} loading={overview.isLoading} />
          <Stat label="New customers" value={overview.data?.customers ?? 0} icon={Users} loading={overview.isLoading} />
          <Stat label="Appointments" value={apptTotal} icon={CalendarDays} loading={overview.isLoading} />
        </div>
      )}
      {overview.isError && <ErrorState error={overview.error} onRetry={() => overview.refetch()} />}

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {canAnalytics && (
            <Card>
              <CardHeader title="Activity" description="Daily conversations, leads and appointments created" actions={<LinkButton href="/analytics" size="sm" variant="ghost">Analytics <ArrowRight className="size-3.5" /></LinkButton>} />
              <CardBody>
                {trends.isLoading ? <LoadingBlock rows={3} className="p-0" /> : trends.isError ? <ErrorState error={trends.error} onRetry={() => trends.refetch()} /> : <TrendChart data={trends.data ?? []} height={200} />}
              </CardBody>
            </Card>
          )}

          {can('appointments.read.all') && (
            <Card>
              <CardHeader title="Upcoming appointments" description="Next 7 days" actions={<LinkButton href="/appointments" size="sm" variant="ghost">View all <ArrowRight className="size-3.5" /></LinkButton>} />
              {appointments.isLoading ? (
                <LoadingBlock rows={3} />
              ) : appointments.isError ? (
                <ErrorState error={appointments.error} onRetry={() => appointments.refetch()} />
              ) : upcoming.length === 0 ? (
                <EmptyState icon={CalendarDays} title="No upcoming appointments" description="Bookings made by your team or AI receptionist will appear here." />
              ) : (
                <ul className="divide-y divide-border">
                  {upcoming.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-4 px-5 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-fg">{customerName(a.customer_id) === '—' ? 'Walk-in' : customerName(a.customer_id)}</p>
                        <p className="truncate text-xs text-muted">
                          {serviceName(a.service_id)} · {formatDateTime(a.starts_at)}
                        </p>
                      </div>
                      <StatusBadge status={a.status} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {ob && ob.completed < ob.total && (
            <Card>
              <CardHeader title="Finish setting up" description={`${ob.completed} of ${ob.total} steps complete`} />
              <CardBody className="space-y-4">
                <Progress value={(ob.completed / ob.total) * 100} label="Setup progress" />
                <ul className="space-y-1">
                  {CHECKLIST.map((item) => {
                    const done = ob.checklist[item.key];
                    return (
                      <li key={item.key}>
                        <Link href={item.href} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                          {done ? <CheckCircle2 className="size-4 text-primary" /> : <Circle className="size-4 text-subtle" />}
                          <span className={done ? 'text-muted line-through' : 'text-fg'}>{item.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </CardBody>
            </Card>
          )}

          {can('conversations.read.all') && (
            <Card>
              <CardHeader title="Needs attention" description="Conversations waiting for your team" />
              {conversations.isLoading ? (
                <LoadingBlock rows={2} />
              ) : conversations.isError ? (
                <ErrorState error={conversations.error} onRetry={() => conversations.refetch()} />
              ) : needsAttention.length === 0 ? (
                <EmptyState icon={CheckCircle2} title="All clear" description="No conversations are waiting for a human." />
              ) : (
                <ul className="divide-y divide-border">
                  {needsAttention.map((c) => (
                    <li key={c.id}>
                      <Link href={`/conversations?id=${c.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-surface-2/60">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg">{customerName(c.customer_id) === '—' ? 'Website visitor' : customerName(c.customer_id)}</p>
                          <p className="text-xs text-muted">Updated {relativeTime(c.updated_at)}</p>
                        </div>
                        <StatusBadge status={c.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {can('ai.read') && (
            <Card>
              <CardHeader title="AI employees" actions={<LinkButton href="/ai-employees" size="sm" variant="ghost">Manage <ArrowRight className="size-3.5" /></LinkButton>} />
              {ai.isLoading ? (
                <LoadingBlock rows={2} />
              ) : ai.isError ? (
                <ErrorState error={ai.error} onRetry={() => ai.refetch()} />
              ) : (
                <ul className="divide-y divide-border">
                  {(ai.data ?? []).map((e) => (
                    <li key={e.id}>
                      <Link href={`/ai-employees/${e.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-surface-2/60">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg">{e.name}</p>
                          <p className="text-xs text-muted">{e.public_chat_enabled ? 'Handles website chat' : 'Not routed to chat'}</p>
                        </div>
                        <StatusBadge status={e.status} />
                      </Link>
                    </li>
                  ))}
                  {ai.data?.length === 0 && <EmptyState title="No AI employees yet" />}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
