'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Bot, CheckCircle2, Circle, Globe, KeyRound, Pause, Play, Rocket, Send, User, Wrench, Zap } from 'lucide-react';
import { api, ApiError, errorMessage, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation, useOptions, useTenant } from '@/lib/queries';
import { formatDate } from '@/lib/format';
import { type AiEmployee, type AiEmployeeDetail, type AiProgress, type AiTestReply, type AiVersion } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, CardBody, CardHeader, ErrorState, LoadingBlock, Notice, PageHeader, Progress, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Checkbox, Field, FormError, Input, Switch, Textarea } from '@/components/ui/form';
import { Tabs } from '@/components/ui/tabs';
import { cn } from '@/components/ui/cn';
import { ChipsInput, CopyButton } from '@/components/ai/inputs';

const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export default function AiEmployeeDetailPage() {
  return (
    <RequirePermission perm="ai.read">
      <Detail />
    </RequirePermission>
  );
}

function Detail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const detail = useQuery({ queryKey: qk.aiEmployee(id), queryFn: () => api<AiEmployeeDetail>(`/ai-employees/${id}`) });
  const progress = useQuery({ queryKey: qk.aiProgress(id), queryFn: () => api<AiProgress>(`/ai-employees/${id}/setup-progress`) });
  const [tab, setTab] = useState<'config' | 'test' | 'widget'>('config');

  if (detail.isLoading)
    return (
      <Card>
        <LoadingBlock rows={6} />
      </Card>
    );
  if (detail.isError)
    return (
      <Card>
        <ErrorState error={detail.error} onRetry={() => detail.refetch()} title="Could not load this AI employee" />
      </Card>
    );
  const e = detail.data!;

  return (
    <>
      <Link href="/ai-employees" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-fg">
        <ArrowLeft className="size-3.5" /> AI employees
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {e.name} <StatusBadge status={e.status} />
          </span>
        }
        description={
          <>
            Published version: <span className="font-medium text-fg">{e.active_version ? `v${e.active_version}` : 'none'}</span> · Latest saved:{' '}
            <span className="font-medium text-fg">{e.latest_version ? `v${e.latest_version}` : 'none'}</span> · Created {formatDate(e.created_at)}
          </>
        }
        actions={can('ai.manage') && <Lifecycle employee={e} progress={progress.data} />}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'config', label: 'Configuration' },
              { value: 'test', label: 'Test console', hidden: !can('ai.test') },
              { value: 'widget', label: 'Website chat widget', hidden: !can('tenant.manage') },
            ]}
          />
          {tab === 'config' && <ConfigForm employee={e} />}
          {tab === 'test' && can('ai.test') && <TestConsole employee={e} progress={progress.data} />}
          {tab === 'widget' && can('tenant.manage') && <WidgetConfig />}
        </div>
        <div className="space-y-4">
          <ProgressCard query={progress} />
          <RoutingCard employee={e} />
        </div>
      </div>
    </>
  );
}

/* ---------------- Lifecycle ---------------- */

function Lifecycle({ employee: e, progress }: { employee: AiEmployeeDetail; progress?: AiProgress }) {
  const [confirm, setConfirm] = useState<null | 'publish' | 'pause'>(null);
  const invalidate = [qk.aiEmployee(e.id), qk.aiProgress(e.id), qk.aiEmployees, qk.onboarding];
  const call = (action: string) => () => api<AiEmployee>(`/ai-employees/${e.id}/${action}`, { method: 'POST' });
  const publish = useApiMutation({ mutationFn: call('publish'), invalidate, success: 'Latest version published', errorTitle: 'Could not publish' });
  const activate = useApiMutation({ mutationFn: call('activate'), invalidate, success: 'AI employee is now live', errorTitle: 'Could not activate' });
  const pause = useApiMutation({ mutationFn: call('pause'), invalidate, success: 'AI employee paused', errorTitle: 'Could not pause' });
  const resume = useApiMutation({ mutationFn: call('resume'), invalidate, success: 'AI employee resumed', errorTitle: 'Could not resume' });

  const hasDraft = Boolean(e.latest_version && e.latest_version !== e.active_version);
  const live = e.status === 'active';

  return (
    <>
      {hasDraft && (
        <Button variant={live ? 'secondary' : 'primary'} onClick={() => (live ? setConfirm('publish') : publish.mutate())} loading={publish.isPending} title={progress && !progress.canTest ? 'Complete the required fields first' : undefined}>
          <Rocket className="size-4" /> Publish v{e.latest_version}
        </Button>
      )}
      {(e.status === 'ready_for_testing' || e.status === 'inactive') && (
        <Button onClick={() => activate.mutate()} loading={activate.isPending} title={progress && !progress.canActivate ? 'Some requirements are missing' : undefined}>
          <Zap className="size-4" /> Activate
        </Button>
      )}
      {live && (
        <Button variant="secondary" onClick={() => setConfirm('pause')}>
          <Pause className="size-4" /> Pause
        </Button>
      )}
      {e.status === 'paused' && (
        <Button onClick={() => resume.mutate()} loading={resume.isPending}>
          <Play className="size-4" /> Resume
        </Button>
      )}
      <ConfirmDialog
        open={confirm === 'publish'}
        onClose={() => setConfirm(null)}
        tone="primary"
        title={`Publish version ${e.latest_version}?`}
        description="This employee is live. Customers will immediately get answers from the new configuration."
        confirmLabel="Publish"
        onConfirm={() => publish.mutateAsync()}
      />
      <ConfirmDialog
        open={confirm === 'pause'}
        onClose={() => setConfirm(null)}
        title="Pause this AI employee?"
        description="While paused it stops answering customers and replies with an unavailable message. Resuming re-runs the activation checks."
        confirmLabel="Pause"
        onConfirm={() => pause.mutateAsync()}
      />
    </>
  );
}

/* ---------------- Progress ---------------- */

const FIELD_LINKS: Record<string, { label: string; href?: string }> = {
  business_hours: { label: 'Business hours', href: '/business?tab=hours' },
  approved_knowledge: { label: 'Approved knowledge', href: '/knowledge' },
  published_version: { label: 'Published version' },
};

function ProgressCard({ query }: { query: ReturnType<typeof useQuery<AiProgress>> }) {
  const p = query.data;
  return (
    <Card>
      <CardHeader title="Setup progress" description={p ? `${p.completedSteps} of ${p.totalSteps} configuration fields` : undefined} />
      {query.isLoading ? (
        <LoadingBlock rows={3} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : p ? (
        <CardBody className="space-y-4">
          <div className="flex items-center gap-3">
            <Progress value={p.percentage} label="Setup progress" />
            <span className="text-sm font-medium tabular-nums">{p.percentage}%</span>
          </div>
          <ul className="space-y-1.5 text-[13px]">
            <li className="flex items-center gap-2">
              {p.canTest ? <CheckCircle2 className="size-4 text-primary" /> : <Circle className="size-4 text-subtle" />} Ready to publish &amp; test
            </li>
            <li className="flex items-center gap-2">
              {p.canActivate ? <CheckCircle2 className="size-4 text-primary" /> : <Circle className="size-4 text-subtle" />} Ready to go live
            </li>
          </ul>
          {p.missingFields.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Still missing</p>
              <ul className="flex flex-wrap gap-1.5">
                {p.missingFields.map((f) => {
                  const link = FIELD_LINKS[f];
                  return (
                    <li key={f}>
                      {link?.href ? (
                        <Link href={link.href}>
                          <Badge tone="warning">{link.label} →</Badge>
                        </Link>
                      ) : (
                        <Badge tone="warning">{link?.label ?? humanize(f)}</Badge>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </CardBody>
      ) : null}
    </Card>
  );
}

/* ---------------- Routing ---------------- */

function RoutingCard({ employee: e }: { employee: AiEmployeeDetail }) {
  const { can } = useAuth();
  const routing = useApiMutation({
    mutationFn: (publicChat: boolean) => api<AiEmployee>(`/ai-employees/${e.id}/routing`, { method: 'PATCH', body: { publicChat } }),
    invalidate: [qk.aiEmployee(e.id), qk.aiEmployees],
    success: (_d, on) => (on ? 'Website chat routed to this employee' : 'Website chat routing removed'),
    errorTitle: 'Could not change routing',
  });
  const blocked = !e.public_chat_enabled && e.status !== 'active';
  return (
    <Card>
      <CardHeader title="Routing" />
      <CardBody className="space-y-3">
        <Switch
          label={
            <span className="flex items-center gap-1.5">
              <Globe className="size-4 text-subtle" /> Website chat
            </span>
          }
          description="Answers visitors in your website chat widget. Only one employee can handle website chat; enabling it here turns it off for the others."
          checked={e.public_chat_enabled}
          disabled={!can('ai.manage') || routing.isPending || blocked}
          onChange={(v) => routing.mutate(v)}
        />
        {blocked && <p className="text-xs text-muted">Activate this employee before routing website chat to it.</p>}
        {e.public_chat_enabled && e.status !== 'active' && <Notice tone="warning">Website chat is routed here, but this employee is not active, so visitors get an unavailable message.</Notice>}
      </CardBody>
    </Card>
  );
}

/* ---------------- Configuration ---------------- */

const configSchema = z.object({
  persona: z.string().max(2000, 'At most 2000 characters'),
  tone: z.string().max(200, 'At most 200 characters'),
  responseStyle: z.string().max(200, 'At most 200 characters'),
  languages: z.array(z.string().regex(LANG)).min(1, 'Add at least one language code'),
  welcomeMessage: z.string().max(1000, 'At most 1000 characters'),
  instructions: z.string().max(10000, 'At most 10000 characters'),
  allowedTools: z.array(z.string()),
  escalationRules: z.string().refine((v) => {
    if (!v.trim()) return true;
    try {
      const parsed = JSON.parse(v);
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
    } catch {
      return false;
    }
  }, 'Must be a JSON object, e.g. {"keywords": ["refund"]}'),
});
type ConfigValues = z.infer<typeof configSchema>;

function toValues(src: Partial<AiVersion> | AiEmployeeDetail): ConfigValues {
  return {
    persona: src.persona ?? '',
    tone: src.tone ?? '',
    responseStyle: src.response_style ?? '',
    languages: src.languages?.length ? src.languages : ['en'],
    welcomeMessage: src.welcome_message ?? '',
    instructions: src.instructions ?? '',
    allowedTools: src.allowed_tools ?? [],
    escalationRules: src.escalation_rules && Object.keys(src.escalation_rules).length ? JSON.stringify(src.escalation_rules, null, 2) : '',
  };
}

const API_FIELD: Record<keyof ConfigValues, string> = {
  persona: 'persona',
  tone: 'tone',
  responseStyle: 'responseStyle',
  languages: 'languages',
  welcomeMessage: 'welcomeMessage',
  instructions: 'instructions',
  allowedTools: 'allowedTools',
  escalationRules: 'escalationRules',
};

function ConfigForm({ employee: e }: { employee: AiEmployeeDetail }) {
  const { options } = useOptions();
  const { can } = useAuth();
  const editable = can('ai.manage');
  // The API exposes the published version's fields only; after a save in this session we show the saved draft instead.
  const [draft, setDraft] = useState<AiVersion | null>(null);
  const source = draft && draft.version >= (e.latest_version ?? 0) ? draft : e;
  const sourceKey = draft && source === draft ? `draft-${draft.version}` : `active-${e.active_version ?? 0}-${e.id}`;
  const form = useForm<ConfigValues>({ resolver: zodResolver(configSchema), defaultValues: toValues(source) });
  const lastKey = useRef(sourceKey);
  useEffect(() => {
    if (lastKey.current !== sourceKey) {
      lastKey.current = sourceKey;
      form.reset(toValues(source));
    }
  }, [sourceKey, source, form]);

  const hiddenDraft = Boolean(e.latest_version && e.latest_version !== e.active_version && source !== draft);
  const [error, setError] = useState<string | null>(null);

  const save = useApiMutation({
    mutationFn: (body: Record<string, unknown>) => api<AiVersion>(`/ai-employees/${e.id}/config`, { method: 'PUT', body }),
    invalidate: [qk.aiEmployee(e.id), qk.aiProgress(e.id), qk.onboarding],
    success: (v) => `Saved as draft v${v.version}. Publish it to make it live.`,
    errorTitle: 'Could not save configuration',
    onSuccess: (v) => setDraft(v),
  });

  const onSubmit = form.handleSubmit((values) => {
    setError(null);
    // Send only the fields that changed: the backend builds the new draft on top of the latest version, so untouched
    // fields keep whatever the latest (possibly unpublished) draft contains.
    const dirty = form.formState.dirtyFields as Partial<Record<keyof ConfigValues, unknown>>;
    const body: Record<string, unknown> = {};
    for (const key of Object.keys(values) as (keyof ConfigValues)[]) {
      if (!dirty[key]) continue;
      if (key === 'escalationRules') body[API_FIELD[key]] = values.escalationRules.trim() ? JSON.parse(values.escalationRules) : {};
      else body[API_FIELD[key]] = values[key];
    }
    if (!Object.keys(body).length) return setError('No changes to save.');
    save.mutate(body);
  });

  const errors = form.formState.errors;
  return (
    <Card>
      <CardHeader title="Configuration" description="Each save creates a new draft version. Publish it to make the changes live." />
      <form onSubmit={onSubmit} noValidate>
        <CardBody className="space-y-5">
          {hiddenDraft && (
            <Notice tone="info" title={`Unpublished draft v${e.latest_version} exists`}>
              The form shows the published version{e.active_version ? ` (v${e.active_version})` : ''}. Only the fields you change are saved; everything else keeps the draft&apos;s values. Publish to make the draft live.
            </Notice>
          )}
          {save.isError && <FormError message={errorMessage(save.error)} />}
          <FormError message={error} />
          <fieldset disabled={!editable} className="space-y-5">
            <Field label="Persona" hint="Who the assistant is and how it introduces itself." error={errors.persona?.message} required>
              {(p) => <Textarea {...p} rows={3} placeholder="You are Aria, the friendly front-desk assistant for…" {...form.register('persona')} />}
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Tone" error={errors.tone?.message} required>
                {(p) => <Input {...p} placeholder="Warm and professional" {...form.register('tone')} />}
              </Field>
              <Field label="Response style" error={errors.responseStyle?.message} required>
                {(p) => <Input {...p} placeholder="Short, clear answers" {...form.register('responseStyle')} />}
              </Field>
            </div>
            <Field label="Languages" hint="Language codes such as en, hi, ta, en-IN. Press Enter to add." error={errors.languages?.message} required>
              {(p) => (
                <Controller
                  control={form.control}
                  name="languages"
                  render={({ field }) => (
                    <ChipsInput
                      id={p.id}
                      describedBy={p['aria-describedby']}
                      invalid={p['aria-invalid']}
                      disabled={!editable}
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="en"
                      validate={(v) => (LANG.test(v) ? null : 'Use a code like en, hi or en-IN')}
                    />
                  )}
                />
              )}
            </Field>
            <Field label="Welcome message" error={errors.welcomeMessage?.message} required>
              {(p) => <Textarea {...p} rows={2} placeholder="Hi! How can I help you today?" {...form.register('welcomeMessage')} />}
            </Field>
            <Field label="Instructions" hint="Business rules, what to do and what to avoid." error={errors.instructions?.message} required>
              {(p) => <Textarea {...p} rows={6} {...form.register('instructions')} />}
            </Field>
            <div>
              <p className="mb-2 text-[13px] font-medium text-fg">Allowed tools</p>
              <Controller
                control={form.control}
                name="allowedTools"
                render={({ field }) => (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(options?.aiTools ?? []).map(({ value: tool, label, description }) => (
                      <div key={tool}>
                        <Checkbox
                          label={label}
                          checked={field.value.includes(tool)}
                          onChange={(ev) => field.onChange(ev.target.checked ? [...field.value, tool] : field.value.filter((t) => t !== tool))}
                        />
                        {description && <p className="ml-6 text-xs text-muted">{description}</p>}
                      </div>
                    ))}
                  </div>
                )}
              />
            </div>
            <Field label="Escalation rules (JSON)" hint="Optional object describing when to hand over to a human." error={errors.escalationRules?.message}>
              {(p) => <Textarea {...p} rows={4} className="font-mono text-xs" placeholder='{"keywords": ["complaint", "refund"]}' {...form.register('escalationRules')} />}
            </Field>
          </fieldset>
        </CardBody>
        {editable && (
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
            <Button variant="secondary" onClick={() => form.reset(toValues(source))} disabled={!form.formState.isDirty || save.isPending}>
              Discard changes
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
              Save draft
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

/* ---------------- Test console ---------------- */

type ChatTurn = { role: 'user'; text: string } | { role: 'assistant'; reply: AiTestReply } | { role: 'error'; text: string };

function TestConsole({ employee: e, progress }: { employee: AiEmployeeDetail; progress?: AiProgress }) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  // Block body: scrollIntoView returns a Promise in current browsers, and an effect must not return one.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns, pending]);

  const send = async () => {
    const text = message.trim();
    if (!text || pending) return;
    setMessage('');
    setTurns((t) => [...t, { role: 'user', text }]);
    setPending(true);
    try {
      const reply = await api<AiTestReply>(`/ai-employees/${e.id}/test`, { method: 'POST', body: { message: text } });
      setTurns((t) => [...t, { role: 'assistant', reply }]);
    } catch (err) {
      const msg =
        err instanceof ApiError && err.code === 'USAGE_LIMIT_EXCEEDED'
          ? 'Monthly AI test-run limit reached for your plan. Upgrade in Billing to keep testing.'
          : err instanceof ApiError && err.status === 503
            ? `The AI provider is unavailable right now (${err.message}). Try again shortly.`
            : errorMessage(err);
      setTurns((t) => [...t, { role: 'error', text: msg }]);
    } finally {
      setPending(false);
    }
  };

  const unpublished = !e.active_version_id;
  return (
    <Card className="flex h-[620px] flex-col">
      <CardHeader
        title="Test console"
        description="Messages run against the published version and count towards your monthly AI test runs. Nothing is sent to customers."
        actions={turns.length > 0 && <Button variant="ghost" size="sm" onClick={() => setTurns([])}>Clear</Button>}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 scrollbar-thin" aria-live="polite">
        {unpublished && <Notice tone="warning">No version is published yet{progress && !progress.canTest ? ' — complete the configuration and publish it' : ' — publish it'} to test real answers.</Notice>}
        {turns.length === 0 && !unpublished && (
          <div className="py-10 text-center text-sm text-muted">
            <Bot className="mx-auto mb-2 size-6 text-subtle" />
            Ask something a customer would, e.g. “What are your opening hours?”
          </div>
        )}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="flex justify-end gap-2">
              <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-fg whitespace-pre-wrap">{t.text}</div>
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-muted"><User className="size-3.5" /></span>
            </div>
          ) : t.role === 'error' ? (
            <Notice key={i} tone="danger">{t.text}</Notice>
          ) : (
            <AssistantTurn key={i} reply={t.reply} />
          ),
        )}
        {pending && (
          <div className="flex items-center gap-2 text-sm text-muted">
            <span className="grid size-7 place-items-center rounded-full bg-primary-soft text-primary-soft-fg"><Bot className="size-3.5" /></span>
            <span className="animate-pulse">Thinking…</span>
          </div>
        )}
        <div ref={end} />
      </div>
      <form
        className="flex gap-2 border-t border-border p-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          void send();
        }}
      >
        <Input aria-label="Test message" value={message} onChange={(ev) => setMessage(ev.target.value)} placeholder="Type a customer message…" maxLength={4000} disabled={pending} />
        <Button type="submit" loading={pending} disabled={!message.trim()} aria-label="Send">
          <Send className="size-4" />
        </Button>
      </form>
    </Card>
  );
}

function AssistantTurn({ reply }: { reply: AiTestReply }) {
  const meta = [reply.language && `lang: ${reply.language}`, typeof reply.latencyMs === 'number' && `${reply.latencyMs} ms`, typeof reply.provider === 'string' && `provider: ${reply.provider}`, reply.simulated === true && 'simulated']
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="flex gap-2">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-primary-soft-fg"><Bot className="size-3.5" /></span>
      <div className="min-w-0 max-w-[85%] space-y-2">
        <div className="rounded-2xl rounded-bl-sm bg-surface-2 px-3.5 py-2 text-sm text-fg whitespace-pre-wrap">{reply.text}</div>
        {!!reply.toolCalls?.length && (
          <div className="flex flex-wrap gap-1.5">
            {reply.toolCalls.map((c, i) => (
              <Badge key={i} tone={c.ok ? 'neutral' : 'danger'}>
                <Wrench className="size-3" /> {humanize(c.name)}
                {!c.ok && c.error ? `: ${c.error}` : ''}
              </Badge>
            ))}
          </div>
        )}
        {!!reply.citations?.length && (
          <details className="rounded-lg border border-border px-3 py-2 text-xs">
            <summary className="cursor-pointer font-medium text-muted">{reply.citations.length} knowledge source{reply.citations.length === 1 ? '' : 's'} used</summary>
            <ul className="mt-2 space-y-2">
              {reply.citations.map((c, i) => (
                <li key={i}>
                  <p className="font-medium text-fg">{c.label ?? 'Source'}</p>
                  {c.excerpt && <p className="line-clamp-3 text-muted">{c.excerpt}</p>}
                </li>
              ))}
            </ul>
          </details>
        )}
        {(reply.handover === true || meta) && (
          <p className="text-[11px] text-subtle">
            {reply.handover === true && <span className="mr-2 font-medium text-warning-soft-fg">Would hand over to a human</span>}
            {meta}
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------------- Website chat widget ---------------- */

const widgetSchema = z.object({
  allowedDomains: z.array(z.string()).max(50, 'At most 50 domains'),
  rateLimitPerMinute: z.coerce.number().int('Whole number').min(1, 'At least 1').max(10000, 'At most 10000'),
});

function WidgetConfig() {
  const { user } = useAuth();
  const [result, setResult] = useState<{ tenantId: string; publicKey: string; allowedDomains: string[] } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const form = useForm<z.input<typeof widgetSchema>, unknown, z.output<typeof widgetSchema>>({ resolver: zodResolver(widgetSchema), defaultValues: { allowedDomains: [], rateLimitPerMinute: 60 } });
  const configure = useApiMutation({
    mutationFn: (v: z.output<typeof widgetSchema>) => {
      // The hosted chat page (link and iframe) calls the API from this app's origin, so it must stay allowed.
      const own = window.location.origin.toLowerCase();
      const allowedDomains = v.allowedDomains.length && !v.allowedDomains.some((d) => d.trim().toLowerCase().replace(/\/$/, '') === own) ? [...v.allowedDomains, own] : v.allowedDomains;
      return api<{ tenantId: string; publicKey: string; allowedDomains: string[] }>('/public/chat/config', { method: 'POST', body: { ...v, allowedDomains } });
    },
    success: 'Website chat key generated',
    errorTitle: 'Could not configure website chat',
    onSuccess: (d) => setResult(d),
  });
  const tenantId = result?.tenantId ?? user?.tenantId ?? '';
  const tenant = useTenant();
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const chatLink = useMemo(() => {
    const fragment = new URLSearchParams({ key: result?.publicKey ?? 'YOUR_PUBLIC_KEY', ...(tenant.data?.name ? { name: tenant.data.name } : {}) });
    return `${origin}/chat/${tenantId}#${fragment.toString()}`;
  }, [origin, tenantId, result, tenant.data?.name]);
  const embed = `<iframe src="${chatLink}" title="Chat" style="width:380px;height:600px;border:0;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,.15)"></iframe>`;

  return (
    <Card>
      <CardHeader title="Website chat widget" description="Generate the public key your website uses to start chat sessions with the employee routed to website chat." />
      <CardBody className="space-y-5">
        <Notice tone="warning" title="Generating a key replaces the previous one">
          Any website still using the old key stops working until you update it. The key is shown only once — the server stores only a hash.
        </Notice>
        <form
          id="widget-form"
          className="space-y-4"
          noValidate
          onSubmit={form.handleSubmit(() => setConfirming(true))}
        >
          <Field label="Allowed domains" hint="Origins allowed to open chat sessions, e.g. https://www.example.com. Leave empty to allow any origin. This app's own address is added automatically so the hosted chat link and iframe keep working." error={form.formState.errors.allowedDomains?.message}>
            {(p) => (
              <Controller
                control={form.control}
                name="allowedDomains"
                render={({ field }) => (
                  <ChipsInput id={p.id} describedBy={p['aria-describedby']} value={field.value} onChange={field.onChange} placeholder="https://www.example.com" validate={(v) => (v.length > 253 ? 'Too long' : null)} />
                )}
              />
            )}
          </Field>
          <Field label="Rate limit (messages per minute)" error={form.formState.errors.rateLimitPerMinute?.message} className="max-w-xs">
            {(p) => <Input {...p} type="number" min={1} max={10000} {...form.register('rateLimitPerMinute')} />}
          </Field>
          <Button type="submit" loading={configure.isPending}>
            <KeyRound className="size-4" /> Generate public key
          </Button>
        </form>

        {result && (
          <div className="space-y-3 rounded-lg border border-border bg-surface-2/60 p-4">
            <p className="text-sm font-medium text-fg">Copy this key now — it won&apos;t be shown again.</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-md bg-surface px-3 py-2 font-mono text-xs">{result.publicKey}</code>
              <CopyButton value={result.publicKey} label="Copy key" />
            </div>
            <p className="text-xs text-muted">Allowed domains: {result.allowedDomains.length ? result.allowedDomains.join(', ') : 'any origin'}</p>
          </div>
        )}

        <div className="space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-fg">Customer chat link</p>
              <div className="flex items-center gap-2">
                {result && (
                  <a href={chatLink} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary hover:underline">
                    Open chat
                  </a>
                )}
                <CopyButton value={chatLink} label="Copy link" />
              </div>
            </div>
            <pre className={cn('overflow-x-auto rounded-lg bg-surface-2 p-3 font-mono text-xs text-fg scrollbar-thin')}>{chatLink}</pre>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-fg">Embed on your website</p>
              <CopyButton value={embed} label="Copy embed code" />
            </div>
            <pre className={cn('overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2 p-3 font-mono text-xs text-fg scrollbar-thin')}>{embed}</pre>
          </div>
          <p className="text-xs text-muted">
            Customers chat with the active AI employee that has website chat enabled (see Routing). Generate a key first: the link works only with the key shown above.
          </p>
        </div>
      </CardBody>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        tone="primary"
        title="Generate a new public key?"
        description="The current key (if any) stops working immediately."
        confirmLabel="Generate key"
        onConfirm={() => form.handleSubmit((v) => configure.mutateAsync(v))()}
      />
    </Card>
  );
}
