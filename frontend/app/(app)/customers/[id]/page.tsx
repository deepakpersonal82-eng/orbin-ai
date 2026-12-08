'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, CalendarDays, Mail, MessagesSquare, Phone, PhoneCall, ShieldCheck, StickyNote, Target } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { customerLabel, optionLabel, qk, useApiMutation, useLookups, useOptions } from '@/lib/queries';
import { formatDate, formatDateTime, fromLocalInput, initials, relativeTime, toLocalInput } from '@/lib/format';
import type { Appointment, Conversation, Customer, CustomerCallback, CustomerConsent, CustomerNote, Lead } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, StatusBadge } from '@/components/ui/display';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Tabs } from '@/components/ui/tabs';
import { AssignSelect } from '@/components/crm/assign-select';
import { CustomerTags } from '@/components/crm/customer-tags';

type Tab = 'notes' | 'consents' | 'callbacks' | 'activity';

export default function CustomerDetailPage() {
  return (
    <RequirePermission perm="customers.read.all">
      <CustomerDetail />
    </RequirePermission>
  );
}

function CustomerDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('notes');
  const customer = useQuery({ queryKey: qk.customer(id), queryFn: () => api<Customer>(`/customers/${id}`) });
  const notes = useQuery({ queryKey: qk.customerNotes(id), queryFn: () => api<CustomerNote[]>(`/customers/${id}/notes`), enabled: customer.isSuccess });
  const consents = useQuery({ queryKey: qk.customerConsents(id), queryFn: () => api<CustomerConsent[]>(`/customers/${id}/consents`), enabled: customer.isSuccess });
  const callbacks = useQuery({ queryKey: qk.customerCallbacks(id), queryFn: () => api<CustomerCallback[]>(`/customers/${id}/callbacks`), enabled: customer.isSuccess });

  const assign = useApiMutation({
    mutationFn: (userId: string | null) => api<Customer>(`/customers/${id}/assignment`, { method: 'PATCH', body: { userId } }),
    invalidate: [qk.customers],
    success: (_d, userId) => (userId ? 'Customer assigned' : 'Customer unassigned'),
  });

  if (customer.isLoading) return <Card><LoadingBlock rows={6} /></Card>;
  if (customer.isError || !customer.data)
    return (
      <Card>
        <ErrorState error={customer.error} onRetry={() => customer.refetch()} title="Could not load this customer" />
      </Card>
    );
  const c = customer.data;

  return (
    <>
      <Link href="/customers" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Customers
      </Link>
      <Card className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-5 p-5">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-primary-soft text-base font-semibold text-primary-soft-fg">{initials(customerLabel(c))}</span>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold tracking-tight">{customerLabel(c)}</h1>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
                {c.email && (
                  <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 hover:text-fg">
                    <Mail className="size-3.5" /> {c.email}
                  </a>
                )}
                {c.phone && (
                  <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1.5 hover:text-fg">
                    <Phone className="size-3.5" /> {c.phone}
                  </a>
                )}
                <span>Customer since {formatDate(c.created_at)}</span>
              </div>
            </div>
          </div>
          <div className="w-full sm:w-60">
            <p className="mb-1.5 text-xs font-medium text-muted">Assigned to</p>
            <AssignSelect value={c.assigned_to} onChange={(v) => assign.mutate(v)} disabled={!can('customers.manage') || assign.isPending} label="Assign customer" />
          </div>
        </div>
        <div className="border-t border-border px-5 py-3">
          <CustomerTags customerId={c.id} tags={c.tags ?? []} />
        </div>
      </Card>

      <Tabs<Tab>
        className="mb-5"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'notes', label: 'Notes', count: notes.data?.length },
          { value: 'consents', label: 'Consents', count: consents.data?.length },
          { value: 'callbacks', label: 'Callbacks', count: callbacks.data?.length },
          { value: 'activity', label: 'Activity' },
        ]}
      />
      {tab === 'notes' && <NotesTab id={id} query={notes} />}
      {tab === 'consents' && <ConsentsTab id={id} query={consents} />}
      {tab === 'callbacks' && <CallbacksTab id={id} query={callbacks} />}
      {tab === 'activity' && <ActivityTab id={id} />}
    </>
  );
}

type Q<T> = { data?: T; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };

/* ---------------- Notes ---------------- */

const noteSchema = z.object({ body: z.string().trim().min(1, 'Write a note').max(10000, 'At most 10,000 characters') });

function NotesTab({ id, query }: { id: string; query: Q<CustomerNote[]> }) {
  const { can } = useAuth();
  const { userName } = useLookups();
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof noteSchema>>({ resolver: zodResolver(noteSchema) });
  const add = useApiMutation({
    mutationFn: (v: z.infer<typeof noteSchema>) => api<CustomerNote>(`/customers/${id}/notes`, { method: 'POST', body: v }),
    invalidate: [qk.customerNotes(id)],
    success: 'Note added',
    onSuccess: () => reset({ body: '' }),
  });
  return (
    <Card>
      {can('customers.manage') && (
        <form className="space-y-3 border-b border-border p-5" noValidate onSubmit={handleSubmit((v) => add.mutate(v))}>
          <Field label="Add a note" error={formState.errors.body?.message}>
            {(p) => <Textarea {...p} rows={3} placeholder="Context for your team — preferences, history, follow-ups…" {...register('body')} />}
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={add.isPending}>
              Save note
            </Button>
          </div>
        </form>
      )}
      {query.isLoading ? (
        <LoadingBlock rows={3} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={query.refetch} />
      ) : !query.data?.length ? (
        <EmptyState icon={StickyNote} title="No notes yet" description="Notes are visible to everyone on your team." />
      ) : (
        <ul className="divide-y divide-border">
          {query.data.map((n) => (
            <li key={n.id} className="px-5 py-4">
              <p className="text-sm whitespace-pre-wrap text-fg">{n.body}</p>
              <p className="mt-1.5 text-xs text-muted">
                {userName(n.author_id)} · <span title={formatDateTime(n.created_at)}>{relativeTime(n.created_at)}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* ---------------- Consents ---------------- */


const consentSchema = z
  .object({
    preset: z.string().min(1, 'Choose a consent type'),
    custom: z.string().trim().max(80),
    granted: z.enum(['true', 'false']),
    source: z.string().trim().min(1, 'Source is required').max(80),
  })
  .refine((v) => v.preset !== 'custom' || /^[a-z][a-z0-9_]{0,79}$/.test(v.custom), { path: ['custom'], message: 'Use lower-case letters, digits and underscores' });

function ConsentsTab({ id, query }: { id: string; query: Q<CustomerConsent[]> }) {
  const { can } = useAuth();
  // Suggested consent types come from the backend (GET /meta/options); a custom type is also allowed.
  const { options } = useOptions();
  const consentLabel = (t: string) => optionLabel(options?.consentTypes, t);
  const { register, handleSubmit, formState, watch } = useForm<z.infer<typeof consentSchema>>({
    resolver: zodResolver(consentSchema),
    defaultValues: { preset: '', custom: '', granted: 'true', source: 'staff' },
  });
  const record = useApiMutation({
    mutationFn: (body: { consentType: string; granted: boolean; source: string }) => api<CustomerConsent>(`/customers/${id}/consents`, { method: 'POST', body }),
    invalidate: [qk.customerConsents(id)],
    success: (_d, v) => `${consentLabel(v.consentType)} ${v.granted ? 'granted' : 'revoked'}`,
  });

  // Rows are newest first: the first row per type is the current state.
  const current = useMemo(() => {
    const map = new Map<string, CustomerConsent>();
    for (const row of query.data ?? []) if (!map.has(row.consent_type)) map.set(row.consent_type, row);
    return [...map.values()];
  }, [query.data]);

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card>
          <CardHeader title="Current consent" description="The latest recorded decision for each consent type." />
          {query.isLoading ? (
            <LoadingBlock rows={2} />
          ) : query.isError ? (
            <ErrorState error={query.error} onRetry={query.refetch} />
          ) : !current.length ? (
            <EmptyState icon={ShieldCheck} title="No consent recorded" description="Record what this customer has agreed to before contacting them." />
          ) : (
            <ul className="divide-y divide-border">
              {current.map((r) => (
                <li key={r.consent_type} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div>
                    <p className="text-sm font-medium">{consentLabel(r.consent_type)}</p>
                    <p className="text-xs text-muted">
                      via {r.source} · {formatDateTime(r.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={r.granted ? 'success' : 'danger'} dot>
                      {r.granted ? 'Granted' : 'Revoked'}
                    </Badge>
                    {can('customers.manage') && (
                      <Button size="sm" variant="secondary" loading={record.isPending && record.variables?.consentType === r.consent_type} onClick={() => record.mutate({ consentType: r.consent_type, granted: !r.granted, source: 'staff' })}>
                        {r.granted ? 'Revoke' : 'Grant'}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {!!query.data?.length && (
          <Card>
            <CardHeader title="History" description="Every consent change is kept for compliance." />
            <ul className="divide-y divide-border">
              {query.data.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-[13px]">
                  <span>
                    <span className="font-medium">{consentLabel(r.consent_type)}</span> <span className="text-muted">— {r.granted ? 'granted' : 'revoked'} via {r.source}</span>
                  </span>
                  <span className="text-xs text-muted">{formatDateTime(r.created_at)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      {can('customers.manage') && (
        <Card className="h-fit">
          <CardHeader title="Record consent" />
          <CardBody>
            <form
              className="space-y-4"
              noValidate
              onSubmit={handleSubmit((v) => record.mutate({ consentType: v.preset === 'custom' ? v.custom : v.preset, granted: v.granted === 'true', source: v.source }))}
            >
              <Field label="Consent type" error={formState.errors.preset?.message}>
                {(p) => (
                  <Select {...p} {...register('preset')}>
                    <option value="">Choose…</option>
                    {(options?.consentTypes ?? []).map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                    <option value="custom">Custom…</option>
                  </Select>
                )}
              </Field>
              {watch('preset') === 'custom' && (
                <Field label="Custom type" error={formState.errors.custom?.message} hint="e.g. newsletter">
                  {(p) => <Input {...p} {...register('custom')} />}
                </Field>
              )}
              <Field label="Decision">
                {(p) => (
                  <Select {...p} {...register('granted')}>
                    <option value="true">Granted</option>
                    <option value="false">Revoked / declined</option>
                  </Select>
                )}
              </Field>
              <Field label="Source" error={formState.errors.source?.message} hint="Where the customer gave this decision (staff, phone, web form…).">
                {(p) => <Input {...p} {...register('source')} />}
              </Field>
              <Button type="submit" className="w-full" loading={record.isPending}>
                Record consent
              </Button>
            </form>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

/* ---------------- Callbacks ---------------- */


const callbackSchema = z.object({
  scheduledAt: z
    .string()
    .min(1, 'Choose a date and time')
    .refine((v) => new Date(v).getTime() > Date.now(), 'Must be in the future'),
  channel: z.string().min(1, 'Choose a channel'),
  notes: z.string().trim().max(2000),
});

function CallbacksTab({ id, query }: { id: string; query: Q<CustomerCallback[]> }) {
  const { can } = useAuth();
  const { options } = useOptions();
  const CHANNELS = options?.callbackChannels ?? [];
  const { userName } = useLookups();
  const defaultTime = toLocalInput(new Date(Date.now() + 3600_000));
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof callbackSchema>>({
    resolver: zodResolver(callbackSchema),
    defaultValues: { scheduledAt: defaultTime, channel: '', notes: '' },
  });
  const schedule = useApiMutation({
    mutationFn: (v: z.infer<typeof callbackSchema>) =>
      api<CustomerCallback>(`/customers/${id}/callbacks`, { method: 'POST', body: { scheduledAt: fromLocalInput(v.scheduledAt), channel: v.channel, notes: v.notes || undefined } }),
    invalidate: [qk.customerCallbacks(id)],
    success: 'Callback scheduled',
    onSuccess: () => reset({ scheduledAt: toLocalInput(new Date(Date.now() + 3600_000)), channel: '', notes: '' }),
  });
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Callbacks" description="Scheduled follow-ups with this customer." />
        <div className="px-5 pt-4">
          <Notice tone="info">The ORBIN API does not yet support updating or cancelling a callback after it is scheduled.</Notice>
        </div>
        {query.isLoading ? (
          <LoadingBlock rows={3} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={query.refetch} />
        ) : !query.data?.length ? (
          <EmptyState icon={PhoneCall} title="No callbacks scheduled" />
        ) : (
          <ul className="mt-3 divide-y divide-border border-t border-border">
            {query.data.map((cb) => (
              <li key={cb.id} className="flex items-start justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {formatDateTime(cb.scheduled_at)} <span className="font-normal text-muted">· {CHANNELS.find((c) => c.value === cb.channel)?.label ?? cb.channel}</span>
                  </p>
                  {cb.notes && <p className="mt-0.5 text-[13px] whitespace-pre-wrap text-muted">{cb.notes}</p>}
                  <p className="mt-1 text-xs text-subtle">Requested by {userName(cb.requested_by)}</p>
                </div>
                <StatusBadge status={new Date(cb.scheduled_at).getTime() < Date.now() && cb.status === 'requested' ? 'expired' : cb.status} label={new Date(cb.scheduled_at).getTime() < Date.now() && cb.status === 'requested' ? 'Overdue' : undefined} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      {can('customers.manage') && (
        <Card className="h-fit">
          <CardHeader title="Schedule a callback" />
          <CardBody>
            <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => schedule.mutate(v))}>
              <Field label="When" error={formState.errors.scheduledAt?.message}>
                {(p) => <Input {...p} type="datetime-local" {...register('scheduledAt')} />}
              </Field>
              <Field label="Channel" error={formState.errors.channel?.message}>
                {(p) => (
                  <Select {...p} {...register('channel')}>
                    <option value="">Choose…</option>
                    {CHANNELS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Notes" error={formState.errors.notes?.message}>
                {(p) => <Textarea {...p} rows={3} {...register('notes')} />}
              </Field>
              <Button type="submit" className="w-full" loading={schedule.isPending}>
                Schedule callback
              </Button>
            </form>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

/* ---------------- Activity ---------------- */

function ActivityTab({ id }: { id: string }) {
  const { can } = useAuth();
  const { serviceName } = useLookups();
  const leads = useQuery({ queryKey: qk.leads(), queryFn: () => api<Lead[]>('/leads'), enabled: can('leads.read') });
  const appts = useQuery({ queryKey: qk.appointments(), queryFn: () => api<Appointment[]>('/appointments'), enabled: can('appointments.read.all') });
  const convs = useQuery({ queryKey: qk.conversations, queryFn: () => api<Conversation[]>('/conversations'), enabled: can('conversations.read.all') });

  const section = <T,>(
    title: string,
    icon: React.ComponentType<{ className?: string }>,
    q: { data?: T[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown },
    allowed: boolean,
    filter: (x: T) => boolean,
    render: (x: T) => React.ReactNode,
    link: string,
  ) => {
    if (!allowed) return null;
    const rows = (q.data ?? []).filter(filter);
    return (
      <Card>
        <CardHeader title={title} actions={<Link href={link} className="text-[13px] font-medium text-primary hover:underline">Open {title.toLowerCase()}</Link>} />
        {q.isLoading ? <LoadingBlock rows={2} /> : q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : !rows.length ? <EmptyState icon={icon} title={`No ${title.toLowerCase()}`} /> : <ul className="divide-y divide-border">{rows.map(render)}</ul>}
      </Card>
    );
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {section<Lead>('Leads', Target, leads, can('leads.read'), (l) => l.customer_id === id, (l) => (
        <li key={l.id} className="flex items-center justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm">{l.request || <span className="text-muted italic">No request details</span>}</p>
            <p className="text-xs text-muted">
              {l.source ?? 'manual'} · {formatDate(l.created_at)}
            </p>
          </div>
          <StatusBadge status={l.stage} />
        </li>
      ), '/leads')}
      {section<Appointment>('Appointments', CalendarDays, appts, can('appointments.read.all'), (a) => a.customer_id === id, (a) => (
        <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm">{serviceName(a.service_id)}</p>
            <p className="text-xs text-muted">{formatDateTime(a.starts_at)}</p>
          </div>
          <StatusBadge status={a.status} />
        </li>
      ), '/appointments')}
      {section<Conversation>('Conversations', MessagesSquare, convs, can('conversations.read.all'), (c) => c.customer_id === id, (c) => (
        <li key={c.id}>
          <Link href={`/conversations?id=${c.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-surface-2/60">
            <div>
              <p className="text-sm capitalize">{c.channel.replace(/_/g, ' ')}</p>
              <p className="text-xs text-muted">Updated {relativeTime(c.updated_at)}</p>
            </div>
            <StatusBadge status={c.status} />
          </Link>
        </li>
      ), '/conversations')}
    </div>
  );
}
