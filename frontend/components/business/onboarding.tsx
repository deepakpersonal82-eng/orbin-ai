'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Circle, ClipboardList, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, errorMessage, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation, useOnboarding } from '@/lib/queries';
import type { Onboarding, QuestionnaireQuestion, QuestionnaireRoot, QuestionnaireSection } from '@/lib/types';
import { Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, Progress, StatusBadge } from '@/components/ui/display';
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { StarterKitCard } from './starter-kit';

const STEPS: { key: keyof Onboarding['checklist']; label: string; description: string; href: string }[] = [
  { key: 'profile', label: 'Business profile', description: 'Name and address of your business.', href: '/business' },
  { key: 'services', label: 'Services', description: 'At least one active, bookable service.', href: '/business?tab=services' },
  { key: 'hours', label: 'Business hours', description: 'When you are open for appointments.', href: '/business?tab=hours' },
  { key: 'faqs', label: 'FAQs', description: 'Answers to common customer questions.', href: '/business?tab=faqs' },
  { key: 'appointmentSettings', label: 'Appointment settings', description: 'Enable booking and choose how bookings are confirmed.', href: '/appointments?tab=settings' },
  { key: 'aiEmployee', label: 'AI employee', description: 'Configure and publish your AI receptionist.', href: '/ai-employees' },
];

export function OnboardingView() {
  const onboarding = useOnboarding();
  const ob = onboarding.data;
  return (
    <>
      <PageHeader title="Setup" description="Complete these steps so your AI receptionist can answer questions and take bookings." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="space-y-6 self-start">
        <Card>
          <CardHeader title="Setup checklist" description={ob ? `${ob.completed} of ${ob.total} complete` : undefined} actions={ob && <StatusBadge status={ob.completed === ob.total ? 'completed' : 'pending'} label={humanize(ob.status.toLowerCase())} />} />
          {onboarding.isLoading ? (
            <LoadingBlock rows={6} />
          ) : onboarding.isError ? (
            <ErrorState error={onboarding.error} onRetry={() => onboarding.refetch()} />
          ) : ob ? (
            <CardBody className="space-y-4">
              <Progress value={(ob.completed / ob.total) * 100} label="Setup progress" />
              <ul className="space-y-1">
                {STEPS.map((s) => {
                  const done = ob.checklist[s.key];
                  return (
                    <li key={s.key}>
                      <Link href={s.href} className="group flex items-start gap-3 rounded-lg px-2.5 py-2.5 hover:bg-surface-2">
                        {done ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" /> : <Circle className="mt-0.5 size-5 shrink-0 text-subtle" />}
                        <span className="min-w-0 flex-1">
                          <span className={done ? 'text-sm font-medium text-muted' : 'text-sm font-medium text-fg'}>{s.label}</span>
                          <span className="block text-xs text-muted">{s.description}</span>
                        </span>
                        {!done && <ArrowRight className="mt-0.5 size-4 text-subtle opacity-0 transition-opacity group-hover:opacity-100" />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </CardBody>
          ) : null}
        </Card>
        <StarterKitCard />
        </div>
        <Questionnaire />
      </div>
    </>
  );
}

/* ---------------- Questionnaire ---------------- */

type Answers = Record<string, unknown>;

function visible(q: QuestionnaireQuestion, row: Answers) {
  if (!q.when) return true;
  const value = row[q.when.key];
  if (Object.prototype.hasOwnProperty.call(q.when, 'equals')) return value === q.when.equals;
  return Array.isArray(q.when.in) && q.when.in.some((c) => c === value);
}

function answered(v: unknown) {
  return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);
}

function Questionnaire() {
  const { can } = useAuth();
  const canManage = can('tenant.manage');
  const toast = useToast();
  const queryClient = useQueryClient();
  const root = useQuery({ queryKey: qk.questionnaire, queryFn: () => api<QuestionnaireRoot>('/questionnaires'), retry: false });
  const [answers, setAnswers] = useState<Answers>({});
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<'submit' | 'approve' | null>(null);

  const data = root.data;
  useEffect(() => {
    if (data) {
      setAnswers((data.answers?.answers as Answers) ?? {});
      setDirty(false);
    }
  }, [data]);

  const status = data?.answers?.status ?? data?.progress.status ?? 'draft';
  const revision = data?.answers?.revision ?? data?.progress.revision ?? 0;
  const readOnly = !canManage || status === 'approved';

  const save = useMutation({
    mutationFn: () => api(`/questionnaires/versions/${data!.version_id}/answers`, { method: 'PATCH', body: { answers, revision } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.questionnaire });
      toast.success('Answers saved');
    },
    onError: async (e) => {
      if (e instanceof ApiError && e.code === 'QUESTIONNAIRE_REVISION_CONFLICT') {
        toast.error('Someone else changed this questionnaire', 'We loaded the latest answers. Re-apply your changes and save again.');
        await queryClient.invalidateQueries({ queryKey: qk.questionnaire });
      } else toast.error('Could not save answers', errorMessage(e));
    },
  });
  const submit = useApiMutation({
    mutationFn: () => api(`/questionnaires/versions/${data!.version_id}/submit`, { method: 'POST' }),
    invalidate: [qk.questionnaire],
    success: 'Questionnaire submitted for approval',
  });
  const approve = useApiMutation<void, { mappedFields?: string[] }>({
    mutationFn: () => api(`/questionnaires/versions/${data!.version_id}/approve`, { method: 'POST' }),
    invalidate: [qk.questionnaire, qk.tenant, qk.onboarding],
    success: (r) => (r.mappedFields?.length ? `Approved — updated ${r.mappedFields.length} profile field(s)` : 'Questionnaire approved'),
  });

  const sections = useMemo(() => data?.sections ?? [], [data]);
  const missingLocal = useMemo(() => {
    const out: string[] = [];
    for (const s of sections) {
      if (s.repeatable) continue;
      for (const q of s.questions ?? []) if (q.required && visible(q, answers) && !answered(answers[q.key])) out.push(q.label ?? humanize(q.key));
    }
    return out;
  }, [sections, answers]);

  if (root.isLoading) return <Card><LoadingBlock rows={6} /></Card>;
  if (root.isError) {
    const notFound = root.error instanceof ApiError && root.error.status === 404;
    return (
      <Card>
        <CardHeader title="Business setup questionnaire" />
        {notFound ? (
          <EmptyState icon={ClipboardList} title="No questionnaire published yet" description="The ORBIN team hasn’t published a setup questionnaire. You can complete setup using the checklist." />
        ) : (
          <ErrorState error={root.error} onRetry={() => root.refetch()} />
        )}
      </Card>
    );
  }
  if (!data) return null;

  const setValue = (key: string, value: unknown) => {
    setAnswers((a) => ({ ...a, [key]: value }));
    setDirty(true);
  };

  return (
    <Card>
      <CardHeader
        title={data.name}
        description={`Version ${data.version} · ${data.progress.completedRequired} of ${data.progress.requiredQuestions} required answered`}
        actions={<StatusBadge status={status} />}
      />
      <CardBody className="space-y-6">
        <Progress value={data.progress.percentage} label="Questionnaire progress" />
        {status === 'approved' && <Notice tone="success" title="Approved">Approved answers are locked. Mapped answers were copied to your business profile.</Notice>}
        {status === 'submitted' && canManage && <Notice tone="info" title="Awaiting approval">Editing and saving will return the questionnaire to draft.</Notice>}
        {!canManage && <Notice>You need the tenant.manage permission to edit this questionnaire.</Notice>}

        {sections.map((section, si) => (
          <fieldset key={section.key ?? si} className="space-y-4" disabled={readOnly}>
            <legend className="mb-1 text-sm font-semibold text-fg">{section.title ?? (section.key ? humanize(section.key) : `Section ${si + 1}`)}</legend>
            {section.repeatable ? (
              <RepeatableSection section={section} rows={Array.isArray(answers[section.key ?? '']) ? (answers[section.key ?? ''] as Answers[]) : []} readOnly={readOnly} onChange={(rows) => setValue(section.key ?? '', rows)} />
            ) : (
              (section.questions ?? []).filter((q) => visible(q, answers)).map((q) => <QuestionInput key={q.key} q={q} value={answers[q.key]} onChange={(v) => setValue(q.key, v)} readOnly={readOnly} />)
            )}
          </fieldset>
        ))}

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>
              Save answers
            </Button>
            {status !== 'submitted' && (
              <Button variant="secondary" onClick={() => setConfirm('submit')} disabled={dirty || missingLocal.length > 0 || revision === 0}>
                Submit for approval
              </Button>
            )}
            {status === 'submitted' && (
              <Button variant="secondary" onClick={() => setConfirm('approve')} disabled={dirty}>
                Approve
              </Button>
            )}
            {dirty && <span className="text-xs text-muted">Unsaved changes</span>}
            {!dirty && missingLocal.length > 0 && status !== 'submitted' && <span className="text-xs text-muted">Answer required questions to submit: {missingLocal.join(', ')}</span>}
          </div>
        )}
      </CardBody>
      <ConfirmDialog
        open={confirm === 'submit'}
        onClose={() => setConfirm(null)}
        tone="primary"
        title="Submit questionnaire?"
        description="It will be marked as submitted and can then be approved."
        confirmLabel="Submit"
        onConfirm={() => submit.mutateAsync()}
      />
      <ConfirmDialog
        open={confirm === 'approve'}
        onClose={() => setConfirm(null)}
        tone="primary"
        title="Approve questionnaire?"
        description="Approved answers become read-only, and mapped answers (business name, address, time zone) overwrite your business profile."
        confirmLabel="Approve"
        onConfirm={() => approve.mutateAsync()}
      />
    </Card>
  );
}

function optionList(q: QuestionnaireQuestion) {
  return (q.options ?? []).map((o) => (typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label ?? o.value }));
}

function QuestionInput({ q, value, onChange, readOnly }: { q: QuestionnaireQuestion; value: unknown; onChange: (v: unknown) => void; readOnly: boolean }) {
  const label = q.label ?? humanize(q.key);
  const type = (q.type ?? (q.options?.length ? 'select' : 'text')).toLowerCase();
  if (type === 'boolean' || type === 'checkbox') {
    return <Switch checked={value === true} onChange={onChange} disabled={readOnly} label={label} description={q.help} />;
  }
  return (
    <Field label={label} hint={q.help} required={q.required}>
      {(p) =>
        type === 'textarea' || type === 'longtext' ? (
          <Textarea {...p} rows={3} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
        ) : type === 'select' || type === 'choice' ? (
          <Select {...p} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
            <option value="">Select…</option>
            {optionList(q).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        ) : type === 'number' ? (
          <Input {...p} type="number" value={value === undefined || value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
        ) : (
          <Input {...p} type={type === 'email' ? 'email' : type === 'url' ? 'url' : type === 'date' ? 'date' : type === 'time' ? 'time' : 'text'} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
        )
      }
    </Field>
  );
}

function RepeatableSection({ section, rows, readOnly, onChange }: { section: QuestionnaireSection; rows: Answers[]; readOnly: boolean; onChange: (rows: Answers[]) => void }) {
  const max = section.maxItems ?? 100;
  return (
    <div className="space-y-3">
      {rows.length === 0 && <p className="text-[13px] text-muted">No entries yet.</p>}
      {rows.map((row, i) => (
        <div key={i} className="space-y-3 rounded-lg border border-border p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted">Entry {i + 1}</p>
            {!readOnly && (
              <Button variant="ghost" size="icon-sm" aria-label={`Remove entry ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
          {(section.questions ?? []).filter((q) => visible(q, row)).map((q) => (
            <QuestionInput key={q.key} q={q} value={row[q.key]} readOnly={readOnly} onChange={(v) => onChange(rows.map((r, j) => (j === i ? { ...r, [q.key]: v } : r)))} />
          ))}
        </div>
      ))}
      {!readOnly && rows.length < max && (
        <Button variant="secondary" size="sm" onClick={() => onChange([...rows, {}])}>
          <Plus className="size-4" /> Add entry
        </Button>
      )}
    </div>
  );
}
