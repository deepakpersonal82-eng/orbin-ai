'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ClipboardList, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useApiMutation, useOptions } from '@/lib/queries';
import type { QuestionnaireQuestion, QuestionnaireSection, QuestionnaireTemplate } from '@/lib/types';
import { PlatformGate } from '@/components/platform/platform-gate';
import { pk } from '@/components/platform/keys';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';

type Question = QuestionnaireQuestion & { mapping?: { target: string } };
type Section = Omit<QuestionnaireSection, 'questions'> & { questions: Question[] };
type Version = { id: string; version: number; status: 'draft' | 'published' | 'archived'; sections: Section[]; created_at: string; published_at: string | null };
type TemplateDetail = QuestionnaireTemplate & { versions: Version[] };

const KEY = /^[a-zA-Z][a-zA-Z0-9_.-]{0,99}$/;

export default function PlatformQuestionnairesPage() {
  return (
    <PlatformGate title="Questionnaires">
      <Questionnaires />
    </PlatformGate>
  );
}

function Questionnaires() {
  const templates = useQuery({ queryKey: pk.questionnaires, queryFn: () => api<QuestionnaireTemplate[]>('/platform/questionnaires/templates') });
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const code = selected ?? templates.data?.[0]?.code ?? null;

  return (
    <>
      <PageHeader
        title="Questionnaires"
        description="Setup questionnaires businesses answer during onboarding. Each business type uses the one chosen on its category. Edits are saved as a new draft version; publishing replaces the live version."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New questionnaire
          </Button>
        }
      />
      {templates.isLoading ? (
        <Card><LoadingBlock rows={6} /></Card>
      ) : templates.isError ? (
        <Card><ErrorState error={templates.error} onRetry={() => templates.refetch()} /></Card>
      ) : !templates.data?.length ? (
        <Card><EmptyState icon={ClipboardList} title="No questionnaires yet" /></Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <Card className="self-start">
            <ul className="divide-y divide-border">
              {templates.data.map((t) => (
                <li key={t.code}>
                  <button
                    type="button"
                    onClick={() => setSelected(t.code)}
                    aria-current={t.code === code}
                    className={cn('w-full px-4 py-3 text-left hover:bg-surface-2', t.code === code && 'bg-primary-soft/40')}
                  >
                    <p className="text-sm font-medium text-fg">{t.name}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {t.published_version ? `Live: v${t.published_version}` : 'Not published'} · {t.category_codes.length} categories
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {code && <TemplateEditor key={code} code={code} />}
        </div>
      )}
      {creating && <CreateTemplateDialog onClose={() => setCreating(false)} onCreated={(c) => { setSelected(c); setCreating(false); }} />}
    </>
  );
}

function CreateTemplateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (code: string) => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const valid = /^[a-z][a-z0-9_]{1,63}$/.test(code) && name.trim().length > 0;
  const create = useApiMutation<void, QuestionnaireTemplate>({
    mutationFn: () => api('/platform/questionnaires/templates', { method: 'POST', body: { code, name: name.trim() } }),
    invalidate: [pk.questionnaires],
    success: 'Questionnaire created — add questions, then publish it',
    errorTitle: 'Could not create questionnaire',
    onSuccess: (t) => onCreated(t.code),
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="New questionnaire"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!valid}>Create</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pet care setup questionnaire" />}</Field>
        <Field label="Code" hint="Lower-case letters, digits and underscores, e.g. pet_care_setup. Cannot be changed later.">
          {(p) => <Input {...p} className="font-mono" value={code} onChange={(e) => setCode(e.target.value.toLowerCase())} />}
        </Field>
      </div>
    </Dialog>
  );
}

function TemplateEditor({ code }: { code: string }) {
  const detail = useQuery({ queryKey: pk.questionnaire(code), queryFn: () => api<TemplateDetail>(`/platform/questionnaires/templates/${code}`) });
  const [draft, setDraft] = useState<Section[] | null>(null);
  const [publishing, setPublishing] = useState<Version | null>(null);

  const saveDraft = useApiMutation<Section[], Version>({
    mutationFn: (sections) => api(`/platform/questionnaires/templates/${code}/versions`, { method: 'POST', body: { sections: clean(sections) } }),
    invalidate: [pk.questionnaires, pk.questionnaire(code)],
    success: (v) => `Saved as draft v${v.version} — publish it to make it live`,
    errorTitle: 'Could not save questionnaire',
    onSuccess: () => setDraft(null),
  });
  const publish = useApiMutation<string>({
    mutationFn: (id) => api(`/platform/questionnaires/versions/${id}/publish`, { method: 'POST' }),
    invalidate: [pk.questionnaires, pk.questionnaire(code), pk.categories],
    success: 'Published — businesses using this questionnaire now see this version',
    errorTitle: 'Could not publish',
  });

  if (detail.isLoading) return <Card><LoadingBlock rows={8} /></Card>;
  if (detail.isError) return <Card><ErrorState error={detail.error} onRetry={() => detail.refetch()} /></Card>;
  const t = detail.data!;
  const latest = t.versions[0];
  const problems = draft ? validate(draft) : [];

  return (
    <div className="min-w-0 space-y-6">
      <Card>
        <CardHeader
          title={t.name}
          description={<span className="font-mono text-xs">{t.code}</span>}
          actions={
            !draft && (
              <Button size="sm" onClick={() => setDraft(structuredClone(latest?.sections ?? []))}>
                {latest ? `Edit (from v${latest.version})` : 'Add questions'}
              </Button>
            )
          }
        />
        <CardBody>
          {t.versions.length === 0 ? (
            <p className="text-sm text-muted">No versions yet. Add questions and save a draft, then publish it.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {t.versions.map((v) => (
                <li key={v.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
                  <span className="font-medium">v{v.version}</span>
                  <StatusBadge status={v.status === 'published' ? 'active' : v.status} label={v.status} />
                  <span className="text-xs text-muted">{formatDate(v.published_at ?? v.created_at)}</span>
                  {v.status === 'draft' && (
                    <Button size="sm" variant="secondary" onClick={() => setPublishing(v)}>
                      Publish
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {draft ? (
        <Card>
          <CardHeader title="Editing" description="Saving creates a new draft version. The live version does not change until you publish." />
          <CardBody className="space-y-5">
            <SectionsEditor sections={draft} onChange={setDraft} />
            {problems.length > 0 && (
              <Notice tone="warning" title="Fix before saving">
                <ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </Notice>
            )}
            <div className="flex gap-2 border-t border-border pt-4">
              <Button onClick={() => saveDraft.mutate(draft)} loading={saveDraft.isPending} disabled={problems.length > 0}>
                Save as draft
              </Button>
              <Button variant="secondary" onClick={() => setDraft(null)}>Discard changes</Button>
            </div>
          </CardBody>
        </Card>
      ) : (
        latest && <Preview version={latest} />
      )}

      <ConfirmDialog
        open={Boolean(publishing)}
        onClose={() => setPublishing(null)}
        tone="primary"
        title={`Publish v${publishing?.version}?`}
        description="Businesses whose category uses this questionnaire will see this version. Answers to the previous version are kept but not carried over."
        confirmLabel="Publish"
        onConfirm={() => publish.mutateAsync(publishing!.id)}
      />
    </div>
  );
}

function Preview({ version }: { version: Version }) {
  const { options } = useOptions();
  const typeLabel = (t?: string) => options?.questionTypes.find((o) => o.value === (t ?? 'text'))?.label ?? t ?? 'Short text';
  return (
    <Card>
      <CardHeader title={`Questions in v${version.version}`} />
      <CardBody className="space-y-5">
        {version.sections.map((s, si) => (
          <div key={si}>
            <p className="mb-2 text-sm font-semibold text-fg">
              {s.title ?? `Section ${si + 1}`} {s.repeatable && <Badge>Repeatable</Badge>}
            </p>
            <ul className="space-y-1.5">
              {s.questions.map((q) => (
                <li key={q.key} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-fg">{q.label ?? q.key}</span>
                  {q.required && <span className="text-danger">*</span>}
                  <Badge>{typeLabel(q.type)}</Badge>
                  {q.mapping && <Badge tone="info">→ {options?.questionMappings.find((m) => m.value === q.mapping?.target)?.label ?? q.mapping.target}</Badge>}
                  {q.when && <Badge tone="warning">Conditional</Badge>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

function SectionsEditor({ sections, onChange }: { sections: Section[]; onChange: (s: Section[]) => void }) {
  const set = (i: number, s: Section) => onChange(sections.map((x, j) => (j === i ? s : x)));
  const move = (i: number, d: number) => {
    const next = [...sections];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-4">
      {sections.map((s, i) => (
        <div key={i} className="space-y-3 rounded-lg border border-border p-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Section title" className="min-w-56 flex-1">{(p) => <Input {...p} value={s.title ?? ''} onChange={(e) => set(i, { ...s, title: e.target.value })} />}</Field>
            <Checkbox label="Repeatable (e.g. one entry per branch)" checked={Boolean(s.repeatable)} onChange={(e) => set(i, { ...s, repeatable: e.target.checked || undefined })} className="pb-2" />
            {s.repeatable && (
              <Field label="Section key" className="w-40">{(p) => <Input {...p} className="font-mono" value={s.key ?? ''} onChange={(e) => set(i, { ...s, key: e.target.value })} />}</Field>
            )}
            <div className="flex gap-1 pb-1">
              <Button variant="ghost" size="icon-sm" aria-label="Move section up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Move section down" disabled={i === sections.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Remove section" onClick={() => onChange(sections.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button>
            </div>
          </div>
          <QuestionsEditor questions={s.questions} onChange={(questions) => set(i, { ...s, questions })} />
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...sections, { title: 'New section', questions: [] }])}>
        <Plus className="size-4" /> Add section
      </Button>
    </div>
  );
}

function QuestionsEditor({ questions, onChange }: { questions: Question[]; onChange: (q: Question[]) => void }) {
  const { options } = useOptions();
  const set = (i: number, q: Question) => onChange(questions.map((x, j) => (j === i ? q : x)));
  const move = (i: number, d: number) => {
    const next = [...questions];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-2">
      {questions.map((q, i) => {
        const type = q.type ?? (q.options?.length ? 'select' : 'text');
        return (
          <div key={i} className="grid gap-2 rounded-md bg-surface-2/60 p-3 md:grid-cols-[1.4fr_1fr_1fr_auto]">
            <Field label="Question">{(p) => <Input {...p} value={q.label ?? ''} onChange={(e) => set(i, { ...q, label: e.target.value })} />}</Field>
            <Field label="Key" hint="Stored answer name">{(p) => <Input {...p} className="font-mono" value={q.key} onChange={(e) => set(i, { ...q, key: e.target.value })} />}</Field>
            <Field label="Type">
              {(p) => (
                <Select {...p} value={type} onChange={(e) => set(i, { ...q, type: e.target.value })}>
                  {(options?.questionTypes ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              )}
            </Field>
            <div className="flex items-end gap-1 pb-1">
              <Button variant="ghost" size="icon-sm" aria-label="Move question up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Move question down" disabled={i === questions.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Remove question" onClick={() => onChange(questions.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button>
            </div>
            {type === 'select' && (
              <Field label="Choices" hint="One per line" className="md:col-span-2">
                {(p) => (
                  <Textarea
                    {...p}
                    rows={3}
                    value={(q.options ?? []).map((o) => (typeof o === 'string' ? o : o.value)).join('\n')}
                    onChange={(e) => set(i, { ...q, options: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })}
                  />
                )}
              </Field>
            )}
            <Field label="Help text" className={type === 'select' ? 'md:col-span-2' : 'md:col-span-2'}>{(p) => <Input {...p} value={q.help ?? ''} onChange={(e) => set(i, { ...q, help: e.target.value || undefined })} />}</Field>
            <Field label="Copy approved answer to">
              {(p) => (
                <Select {...p} value={q.mapping?.target ?? ''} onChange={(e) => set(i, { ...q, mapping: e.target.value ? { target: e.target.value } : undefined })}>
                  <option value="">Nothing</option>
                  {(options?.questionMappings ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              )}
            </Field>
            <div className="flex items-end pb-2">
              <Checkbox label="Required" checked={Boolean(q.required)} onChange={(e) => set(i, { ...q, required: e.target.checked || undefined })} />
            </div>
            {q.when && <p className="text-xs text-muted md:col-span-4">Shown only when “{q.when.key}” matches a condition (kept as is).</p>}
          </div>
        );
      })}
      <Button variant="ghost" size="sm" onClick={() => onChange([...questions, { key: `question_${questions.length + 1}`, label: '', type: 'text' }])}>
        <Plus className="size-4" /> Add question
      </Button>
    </div>
  );
}

function validate(sections: Section[]): string[] {
  const out: string[] = [];
  const keys = new Set<string>();
  if (!sections.length) out.push('Add at least one section.');
  sections.forEach((s, i) => {
    const name = s.title || `Section ${i + 1}`;
    if (s.repeatable && !KEY.test(s.key ?? '')) out.push(`${name}: a repeatable section needs a key (letters, digits, _ . -).`);
    s.questions.forEach((q, j) => {
      if (!KEY.test(q.key)) out.push(`${name}, question ${j + 1}: the key must start with a letter and use letters, digits, _ . -`);
      else if (keys.has(q.key)) out.push(`${name}: the key “${q.key}” is used twice.`);
      keys.add(q.key);
      if (!q.label?.trim()) out.push(`${name}, question ${j + 1}: write the question.`);
      if ((q.type ?? 'text') === 'select' && !q.options?.length) out.push(`${name}, “${q.label || q.key}”: add at least one choice.`);
    });
  });
  return out;
}

/** Drops empty optional fields before saving. */
function clean(sections: Section[]): Section[] {
  return sections.map((s) => ({
    ...s,
    title: s.title?.trim() || undefined,
    key: s.repeatable ? s.key : undefined,
    questions: s.questions.map((q) => ({
      ...q,
      label: q.label?.trim(),
      help: q.help?.trim() || undefined,
      options: (q.type ?? 'text') === 'select' ? q.options : undefined,
    })),
  }));
}
