'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { CalendarOff, FileText, HelpCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { optionLabel, qk, useApiMutation, useOptions } from '@/lib/queries';
import { formatDate, formatDateTime, hhmm, WEEKDAYS } from '@/lib/format';
import type { BusinessHour, Faq, Holiday, Policy } from '@/lib/types';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice } from '@/components/ui/display';
import { Field, FormError, Input, Switch, Textarea } from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Pagination, SearchInput, Table, TD, TH, THead, TR, Toolbar, usePagination } from '@/components/ui/table';

/* ------------------------------------------------------------------ Hours */

type DayRow = { weekday: number; closed: boolean; open: string; close: string };
const DEFAULT_DAY = (weekday: number): DayRow => ({ weekday, closed: weekday === 0, open: '09:00', close: '18:00' });

export function HoursTab() {
  const { can } = useAuth();
  const canManage = can('tenant.manage');
  const hours = useQuery({ queryKey: qk.hours, queryFn: () => api<BusinessHour[]>('/hours') });
  const [rows, setRows] = useState<DayRow[]>(() => WEEKDAYS.map((_, i) => DEFAULT_DAY(i)));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hours.data) return;
    setRows(
      WEEKDAYS.map((_, i) => {
        const h = hours.data.find((x) => Number(x.weekday) === i);
        if (!h) return DEFAULT_DAY(i);
        return { weekday: i, closed: h.is_closed, open: hhmm(h.open_time) || '09:00', close: hhmm(h.close_time) || '18:00' };
      }),
    );
  }, [hours.data]);

  const save = useApiMutation<DayRow[]>({
    mutationFn: (r) =>
      api('/hours', {
        method: 'PUT',
        body: { hours: r.map((d) => (d.closed ? { weekday: d.weekday, isClosed: true } : { weekday: d.weekday, isClosed: false, openTime: d.open, closeTime: d.close })) },
      }),
    invalidate: [qk.hours, qk.onboarding],
    success: 'Business hours saved',
  });

  const update = (i: number, patch: Partial<DayRow>) => setRows((all) => all.map((r) => (r.weekday === i ? { ...r, ...patch } : r)));
  const submit = () => {
    const bad = rows.find((r) => !r.closed && (!r.open || !r.close || r.close <= r.open));
    if (bad) {
      setError(`${WEEKDAYS[bad.weekday]}: closing time must be after opening time.`);
      return;
    }
    setError(null);
    save.mutate(rows);
  };
  const copyMonday = () => {
    const mon = rows[1];
    setRows((all) => all.map((r) => (r.weekday >= 1 && r.weekday <= 5 ? { ...r, closed: mon.closed, open: mon.open, close: mon.close } : r)));
  };

  if (hours.isLoading) return <Card><LoadingBlock rows={7} /></Card>;
  if (hours.isError) return <Card><ErrorState error={hours.error} onRetry={() => hours.refetch()} /></Card>;

  return (
    <Card>
      <CardHeader
        title="Business hours"
        description="Opening hours in your business time zone. Appointment slots are offered only inside these hours."
        actions={canManage && <Button variant="secondary" size="sm" onClick={copyMonday}>Copy Monday to weekdays</Button>}
      />
      <CardBody className="space-y-4">
        {!hours.data?.length && <Notice tone="warning">Hours have not been saved yet. The defaults below are a suggestion until you save.</Notice>}
        <FormError message={error} />
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map((r) => (
            <li key={r.weekday} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
              <span className="w-28 text-sm font-medium">{WEEKDAYS[r.weekday]}</span>
              <Switch checked={!r.closed} onChange={(v) => update(r.weekday, { closed: !v })} disabled={!canManage} id={`open-${r.weekday}`} />
              <span className="w-14 text-xs text-muted">{r.closed ? 'Closed' : 'Open'}</span>
              {!r.closed && (
                <div className="flex items-center gap-2">
                  <Input type="time" aria-label={`${WEEKDAYS[r.weekday]} opening time`} value={r.open} onChange={(e) => update(r.weekday, { open: e.target.value })} disabled={!canManage} className="w-32" />
                  <span className="text-muted">–</span>
                  <Input type="time" aria-label={`${WEEKDAYS[r.weekday]} closing time`} value={r.close} onChange={(e) => update(r.weekday, { close: e.target.value })} disabled={!canManage} className="w-32" />
                </div>
              )}
            </li>
          ))}
        </ul>
        {canManage ? (
          <Button onClick={submit} loading={save.isPending}>
            Save hours
          </Button>
        ) : (
          <Notice>Editing hours requires the tenant.manage permission.</Notice>
        )}
      </CardBody>
    </Card>
  );
}

/* ------------------------------------------------------------------ Holidays */

/** holiday_date is a SQL date; the API may serialise it as midnight in the server's zone. Show it in local time. */
function holidayLabel(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(new Date(`${value}T12:00:00`), { dateStyle: 'full' });
  return formatDate(value, { dateStyle: 'full' });
}

const holidaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'),
  name: z.string().trim().min(1, 'Name is required').max(200),
});

export function HolidaysTab() {
  const { can } = useAuth();
  const canManage = can('tenant.manage');
  const holidays = useQuery({ queryKey: qk.holidays, queryFn: () => api<Holiday[]>('/holidays') });
  const form = useForm<z.infer<typeof holidaySchema>>({ resolver: zodResolver(holidaySchema), defaultValues: { date: '', name: '' } });
  const add = useApiMutation<z.infer<typeof holidaySchema>, Holiday>({
    mutationFn: (v) => api<Holiday>('/holidays', { method: 'POST', body: v }),
    invalidate: [qk.holidays],
    success: 'Holiday added',
    onSuccess: () => form.reset({ date: '', name: '' }),
  });
  const [renaming, setRenaming] = useState<Holiday | null>(null);
  const [removing, setRemoving] = useState<Holiday | null>(null);
  const [newName, setNewName] = useState('');
  const rename = useApiMutation<{ id: string; name: string }, Holiday>({
    mutationFn: ({ id, name }) => api<Holiday>(`/holidays/${id}`, { method: 'PATCH', body: { name } }),
    invalidate: [qk.holidays],
    success: 'Holiday renamed',
    onSuccess: () => setRenaming(null),
  });
  const remove = useApiMutation<string>({
    mutationFn: (id) => api(`/holidays/${id}`, { method: 'DELETE' }),
    invalidate: [qk.holidays],
    success: 'Holiday removed — that date is open for bookings again',
  });
  const now = Date.now() - 86400000;
  const sorted = holidays.data ?? [];

  return (
    <Card>
      <CardHeader title="Holidays" description="Days when the business is closed. No appointment slots are offered on these dates." />
      <CardBody className="space-y-5">
        {canManage && (
          <form onSubmit={form.handleSubmit((v) => add.mutate(v))} className="flex flex-wrap items-start gap-3" noValidate>
            <Field label="Date" error={form.formState.errors.date?.message}>
              {(p) => <Input {...p} type="date" className="w-44" {...form.register('date')} />}
            </Field>
            <Field label="Name" error={form.formState.errors.name?.message} className="min-w-56 flex-1">
              {(p) => <Input {...p} placeholder="e.g. Diwali" {...form.register('name')} />}
            </Field>
            <Button type="submit" className="mt-[26px]" loading={add.isPending}>
              <Plus className="size-4" /> Add holiday
            </Button>
          </form>
        )}
        {holidays.isLoading ? (
          <LoadingBlock rows={3} className="p-0" />
        ) : holidays.isError ? (
          <ErrorState error={holidays.error} onRetry={() => holidays.refetch()} />
        ) : sorted.length === 0 ? (
          <EmptyState icon={CalendarOff} title="No holidays added" description="Add public holidays or closures so the AI never offers those days." />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {sorted.map((h) => {
              const past = new Date(h.holiday_date).getTime() < now;
              return (
                <li key={h.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium">{h.name}</p>
                    <p className="text-xs text-muted">{holidayLabel(h.holiday_date)}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    {past ? <Badge>Past</Badge> : <Badge tone="primary">Upcoming</Badge>}
                    {canManage && (
                      <>
                        <Button variant="ghost" size="icon-sm" aria-label={`Rename ${h.name}`} onClick={() => { setNewName(h.name); setRenaming(h); }}>
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${h.name}`} onClick={() => setRemoving(h)}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
      <Dialog
        open={Boolean(renaming)}
        onClose={() => setRenaming(null)}
        title="Rename holiday"
        description={renaming ? holidayLabel(renaming.holiday_date) : undefined}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button type="submit" form="holiday-rename" loading={rename.isPending} disabled={!newName.trim()}>Save</Button>
          </>
        }
      >
        <form id="holiday-rename" noValidate onSubmit={(e) => { e.preventDefault(); if (renaming && newName.trim()) rename.mutate({ id: renaming.id, name: newName.trim() }); }}>
          <Field label="Name">{(p) => <Input {...p} value={newName} maxLength={200} onChange={(e) => setNewName(e.target.value)} />}</Field>
        </form>
      </Dialog>
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name ?? 'holiday'}?`}
        description="The business will be treated as open on this date again, and appointment slots will be offered."
        confirmLabel="Remove holiday"
        onConfirm={() => remove.mutateAsync(removing!.id)}
      />
    </Card>
  );
}

/* ------------------------------------------------------------------ FAQs */

const faqSchema = z.object({
  question: z.string().trim().min(1, 'Question is required').max(1000),
  answer: z.string().trim().min(1, 'Answer is required').max(5000),
});

export function FaqsTab() {
  const { can } = useAuth();
  const canManage = can('knowledge.manage');
  const faqs = useQuery({ queryKey: qk.faqs, queryFn: () => api<Faq[]>('/faqs') });
  // null = closed, 'new' = add dialog, a FAQ = edit dialog.
  const [editing, setEditing] = useState<Faq | 'new' | null>(null);
  const [removing, setRemoving] = useState<Faq | null>(null);
  const setOpen = (on: boolean) => setEditing(on ? 'new' : null);
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (faqs.data ?? []).filter((f) => !q || f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q));
  }, [faqs.data, search]);
  const pager = usePagination(filtered, 8);
  const form = useForm<z.infer<typeof faqSchema>>({ resolver: zodResolver(faqSchema), defaultValues: { question: '', answer: '' } });
  const { reset } = form;
  useEffect(() => {
    if (editing) reset(editing === 'new' ? { question: '', answer: '' } : { question: editing.question, answer: editing.answer });
  }, [editing, reset]);
  const add = useApiMutation<z.infer<typeof faqSchema>, Faq>({
    mutationFn: (v) =>
      editing && editing !== 'new'
        ? api<Faq>(`/faqs/${editing.id}`, { method: 'PATCH', body: v })
        : api<Faq>('/faqs', { method: 'POST', body: v }),
    invalidate: [qk.faqs, qk.onboarding],
    success: editing && editing !== 'new' ? 'FAQ updated' : 'FAQ added',
    onSuccess: () => setEditing(null),
  });
  const remove = useApiMutation<string>({
    mutationFn: (id) => api(`/faqs/${id}`, { method: 'DELETE' }),
    invalidate: [qk.faqs, qk.onboarding],
    success: 'FAQ deleted',
  });

  return (
    <Card>
      <CardHeader
        title="FAQs"
        description="Common questions your AI receptionist can answer directly."
        actions={canManage && <Button size="sm" onClick={() => setOpen(true)}><Plus className="size-4" /> Add FAQ</Button>}
      />
      {faqs.isLoading ? (
        <LoadingBlock />
      ) : faqs.isError ? (
        <ErrorState error={faqs.error} onRetry={() => faqs.refetch()} />
      ) : (faqs.data ?? []).length === 0 ? (
        <EmptyState icon={HelpCircle} title="No FAQs yet" description="Add answers to the questions customers ask most often." action={canManage && <Button size="sm" onClick={() => setOpen(true)}><Plus className="size-4" /> Add FAQ</Button>} />
      ) : (
        <>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="Search FAQs…" className="w-full sm:w-72" />
          </Toolbar>
          {filtered.length === 0 ? (
            <EmptyState title="No matching FAQs" />
          ) : (
            <ul className="divide-y divide-border">
              {pager.items.map((f) => (
                <li key={f.id} className="flex items-start gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-fg">{f.question}</p>
                    <p className="mt-1 text-[13px] whitespace-pre-line text-muted">{f.answer}</p>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit FAQ: ${f.question}`} onClick={() => setEditing(f)}>
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label={`Delete FAQ: ${f.question}`} onClick={() => setRemoving(f)}>
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Pagination {...pager} />
        </>
      )}
      <Dialog
        open={Boolean(editing)}
        onClose={() => setOpen(false)}
        title={editing && editing !== 'new' ? 'Edit FAQ' : 'Add FAQ'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" form="faq-form" loading={add.isPending}>{editing && editing !== 'new' ? 'Save' : 'Add FAQ'}</Button>
          </>
        }
      >
        <form id="faq-form" onSubmit={form.handleSubmit((v) => add.mutate(v))} className="space-y-4" noValidate>
          <Field label="Question" error={form.formState.errors.question?.message} required>
            {(p) => <Input {...p} placeholder="Do you accept insurance?" {...form.register('question')} />}
          </Field>
          <Field label="Answer" error={form.formState.errors.answer?.message} required>
            {(p) => <Textarea {...p} rows={5} {...form.register('answer')} />}
          </Field>
        </form>
      </Dialog>
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title="Delete this FAQ?"
        description={removing ? `“${removing.question}” will no longer be used by your AI receptionist.` : undefined}
        confirmLabel="Delete FAQ"
        onConfirm={() => remove.mutateAsync(removing!.id)}
      />
    </Card>
  );
}

/* ------------------------------------------------------------------ Policies */

type PolicyRow = Policy & { effective_from?: string };

const policySchema = z.object({
  type: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,63}$/, 'Lower-case letters, digits and underscores (2–64 chars), starting with a letter'),
  body: z.string().trim().min(1, 'Policy text is required').max(20000),
});

export function PoliciesTab() {
  const { can } = useAuth();
  const canManage = can('knowledge.manage');
  const policies = useQuery({ queryKey: qk.policies, queryFn: () => api<PolicyRow[]>('/policies') });
  const [editing, setEditing] = useState<PolicyRow | 'new' | null>(null);
  const existing = editing && editing !== 'new' ? editing : null;
  const form = useForm<z.infer<typeof policySchema>>({ resolver: zodResolver(policySchema) });
  const { reset } = form;
  useEffect(() => {
    if (editing) reset(existing ? { type: existing.policy_type, body: existing.body } : { type: '', body: '' });
  }, [editing, existing, reset]);

  const save = useApiMutation<z.infer<typeof policySchema>, Policy>({
    mutationFn: (v) => api<Policy>(`/policies/${v.type}`, { method: 'PATCH', body: { body: v.body } }),
    invalidate: [qk.policies],
    success: (p) => `Policy saved as version ${p.version}`,
    onSuccess: () => setEditing(null),
  });
  // Suggested policy types come from the backend (GET /meta/options).
  const { options } = useOptions();
  const missing = (options?.policyTypes ?? []).map((o) => o.value).filter((t) => !(policies.data ?? []).some((p) => p.policy_type === t));

  return (
    <Card>
      <CardHeader
        title="Policies"
        description="Business rules your AI receptionist follows and quotes. Every save creates a new version."
        actions={canManage && <Button size="sm" onClick={() => setEditing('new')}><Plus className="size-4" /> New policy</Button>}
      />
      {policies.isLoading ? (
        <LoadingBlock />
      ) : policies.isError ? (
        <ErrorState error={policies.error} onRetry={() => policies.refetch()} />
      ) : (policies.data ?? []).length === 0 ? (
        <EmptyState icon={FileText} title="No policies yet" description="Add cancellation, refund or privacy policies so answers stay consistent." action={canManage && <Button size="sm" onClick={() => setEditing('new')}><Plus className="size-4" /> New policy</Button>} />
      ) : (
        <Table>
          <THead>
            <TH>Policy</TH>
            <TH>Content</TH>
            <TH>Version</TH>
            <TH>Effective</TH>
            {canManage && <TH className="text-right">Actions</TH>}
          </THead>
          <tbody>
            {(policies.data ?? []).map((p) => (
              <TR key={p.id}>
                <TD className="font-medium whitespace-nowrap">{optionLabel(options?.policyTypes, p.policy_type)}</TD>
                <TD>
                  <p className="line-clamp-2 max-w-lg text-[13px] text-muted">{p.body}</p>
                </TD>
                <TD>
                  <Badge>v{p.version}</Badge>
                </TD>
                <TD className="text-xs whitespace-nowrap text-muted">{formatDateTime(p.effective_from ?? p.created_at)}</TD>
                {canManage && (
                  <TD className="text-right">
                    <Button variant="ghost" size="icon-sm" onClick={() => setEditing(p)} aria-label={`Edit ${p.policy_type}`}>
                      <Pencil className="size-4" />
                    </Button>
                  </TD>
                )}
              </TR>
            ))}
          </tbody>
        </Table>
      )}
      <Dialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        size="lg"
        title={existing ? `Edit ${humanize(existing.policy_type)} policy` : 'New policy'}
        description={existing ? `Currently v${existing.version}. Saving publishes v${existing.version + 1}.` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" form="policy-form" loading={save.isPending}>Save new version</Button>
          </>
        }
      >
        <form id="policy-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4" noValidate>
          {!existing && (
            <Field label="Policy type" error={form.formState.errors.type?.message} hint={missing.length ? `Suggestions: ${missing.join(', ')}` : undefined} required>
              {(p) => <Input {...p} placeholder="cancellation" list="policy-suggestions" {...form.register('type')} />}
            </Field>
          )}
          <datalist id="policy-suggestions">
            {missing.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <Field label="Policy text" error={form.formState.errors.body?.message} required>
            {(p) => <Textarea {...p} rows={10} {...form.register('body')} />}
          </Field>
        </form>
      </Dialog>
    </Card>
  );
}
