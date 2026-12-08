'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Controller, useFieldArray, useForm, type Control, type UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, Plus, Tags, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useApiMutation } from '@/lib/queries';
import { AI_GUARDRAIL_OPTIONS, type PlatformCategory, type QuestionnaireTemplate, type StarterKit } from '@/lib/types';
import { PlatformGate } from '@/components/platform/platform-gate';
import { pk } from '@/components/platform/keys';
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';

export default function PlatformCategoriesPage() {
  return (
    <PlatformGate title="Business categories">
      <Categories />
    </PlatformGate>
  );
}

const policyType = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,63}$/, 'Lower-case letters, digits and underscores');

const schema = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{1,63}$/, 'Lowercase letters, digits and underscores; start with a letter'),
  label: z.string().trim().min(1, 'Label is required').max(120, 'At most 120 characters'),
  description: z.string().trim().max(500, 'At most 500 characters'),
  sortOrder: z.coerce.number().int('Whole number').min(0).max(10000),
  active: z.boolean(),
  questionnaireCode: z.string(),
  aiGuardrails: z.array(z.string()),
  aiInstructions: z.string().trim().max(2000, 'At most 2000 characters'),
  services: z.array(
    z.object({
      name: z.string().trim().min(1, 'Name is required').max(200),
      description: z.string().trim().max(2000),
      durationMin: z.coerce.number().int('Whole minutes').min(5, 'At least 5').max(1440),
      bufferMin: z.coerce.number().int('Whole minutes').min(0).max(1440),
      price: z.coerce.number().min(0, 'Cannot be negative').max(10_000_000),
    }),
  ),
  faqs: z.array(z.object({ question: z.string().trim().min(1, 'Question is required').max(1000), answer: z.string().trim().min(1, 'Answer is required').max(5000) })),
  policies: z.array(z.object({ type: policyType, body: z.string().trim().min(1, 'Text is required').max(20000) })),
});
type FormIn = z.input<typeof schema>;
type FormOut = z.output<typeof schema>;

function kitOf(c: PlatformCategory | null): StarterKit {
  return { services: c?.starter_kit?.services ?? [], faqs: c?.starter_kit?.faqs ?? [], policies: c?.starter_kit?.policies ?? [] };
}

function Categories() {
  const categories = useQuery({ queryKey: pk.categories, queryFn: () => api<PlatformCategory[]>('/platform/categories') });
  const templates = useQuery({ queryKey: pk.questionnaires, queryFn: () => api<QuestionnaireTemplate[]>('/platform/questionnaires/templates') });
  const [editing, setEditing] = useState<PlatformCategory | 'new' | null>(null);
  const templateName = (code: string | null) => (code ? (templates.data?.find((t) => t.code === code)?.name ?? code) : null);

  return (
    <>
      <PageHeader
        title="Business categories"
        description="What each business type gets: its setup questionnaire, AI rules and suggested services, FAQs and policies. Inactive categories are hidden from new sign-ups; existing businesses keep theirs."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" /> New category
          </Button>
        }
      />
      <Card>
        {categories.isLoading ? (
          <LoadingBlock rows={8} />
        ) : categories.isError ? (
          <ErrorState error={categories.error} onRetry={() => categories.refetch()} />
        ) : !categories.data?.length ? (
          <EmptyState icon={Tags} title="No categories yet" />
        ) : (
          <Table>
            <THead>
              <TH className="w-16">Order</TH>
              <TH>Label</TH>
              <TH>Questionnaire</TH>
              <TH>AI rules</TH>
              <TH>Starter kit</TH>
              <TH>Status</TH>
              <TH>
                <span className="sr-only">Edit</span>
              </TH>
            </THead>
            <tbody>
              {categories.data.map((c) => {
                const kit = kitOf(c);
                return (
                  <TR key={c.id}>
                    <TD className="tabular-nums text-muted">{c.sort_order}</TD>
                    <TD>
                      <span className="font-medium text-fg">{c.label}</span>
                      <span className="block font-mono text-xs text-muted">{c.code}</span>
                    </TD>
                    <TD className="text-muted">{templateName(c.questionnaire_code) ?? <span className="text-subtle">Default</span>}</TD>
                    <TD>
                      <div className="flex flex-wrap gap-1">
                        {c.ai_guardrails.length === 0 && !c.ai_instructions && <span className="text-subtle">—</span>}
                        {c.ai_guardrails.map((g) => (
                          <Badge key={g} tone="warning">
                            {AI_GUARDRAIL_OPTIONS.find((o) => o.value === g)?.label ?? g}
                          </Badge>
                        ))}
                        {c.ai_instructions && <Badge>Guidance</Badge>}
                      </div>
                    </TD>
                    <TD className="text-xs text-muted">
                      {kit.services.length} services · {kit.faqs.length} FAQs · {kit.policies.length} policies
                    </TD>
                    <TD>
                      <StatusBadge status={c.active ? 'active' : 'inactive'} />
                    </TD>
                    <TD className="text-right">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.label}`} onClick={() => setEditing(c)}>
                        <Pencil className="size-3.5" />
                      </Button>
                    </TD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {editing && <CategoryDialog category={editing === 'new' ? null : editing} templates={templates.data ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

function CategoryDialog({ category, templates, onClose }: { category: PlatformCategory | null; templates: QuestionnaireTemplate[]; onClose: () => void }) {
  const kit = kitOf(category);
  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(schema),
    defaultValues: {
      code: category?.code ?? '',
      label: category?.label ?? '',
      description: category?.description ?? '',
      sortOrder: category?.sort_order ?? 0,
      active: category?.active ?? true,
      questionnaireCode: category?.questionnaire_code ?? '',
      aiGuardrails: category?.ai_guardrails ?? [],
      aiInstructions: category?.ai_instructions ?? '',
      services: kit.services.map((s) => ({ name: s.name, description: s.description ?? '', durationMin: s.durationMin, bufferMin: s.bufferMin ?? 0, price: (s.priceMinor ?? 0) / 100 })),
      faqs: kit.faqs,
      policies: kit.policies,
    },
  });
  const save = useApiMutation<FormOut>({
    mutationFn: (v) => {
      const profile = {
        label: v.label,
        description: v.description || undefined,
        sortOrder: v.sortOrder,
        active: v.active,
        questionnaireCode: v.questionnaireCode || null,
        aiGuardrails: v.aiGuardrails,
        aiInstructions: v.aiInstructions || null,
        starterKit: {
          services: v.services.map((s) => ({ name: s.name, description: s.description || undefined, durationMin: s.durationMin, bufferMin: s.bufferMin, priceMinor: Math.round(s.price * 100), currency: 'INR' })),
          faqs: v.faqs,
          policies: v.policies,
        },
      };
      return category ? api(`/platform/categories/${category.id}`, { method: 'PATCH', body: profile }) : api('/platform/categories', { method: 'POST', body: { code: v.code, ...profile } });
    },
    invalidate: [pk.categories, ['business-categories']],
    success: category ? 'Category updated' : 'Category created',
    errorTitle: 'Could not save category',
    onSuccess: onClose,
  });
  const errors = form.formState.errors;
  const { register, control } = form;

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title={category ? `Edit ${category.label}` : 'New category'}
      description="Changes apply immediately to every business in this category."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="category-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="category-form" className="space-y-6" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <section className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" hint={category ? 'The code cannot be changed after creation.' : 'Used by the API, e.g. pet_care.'} error={errors.code?.message}>
            {(p) => <Input {...p} disabled={Boolean(category)} className="font-mono" {...register('code')} />}
          </Field>
          <Field label="Label" error={errors.label?.message}>
            {(p) => <Input {...p} {...register('label')} />}
          </Field>
          <Field label="Description" error={errors.description?.message} className="sm:col-span-2">
            {(p) => <Textarea {...p} rows={2} {...register('description')} />}
          </Field>
          <Field label="Sort order" error={errors.sortOrder?.message}>
            {(p) => <Input {...p} type="number" min={0} max={10000} {...register('sortOrder')} />}
          </Field>
          <div className="self-end pb-1">
            <Controller control={control} name="active" render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label="Active" description="Shown to new businesses at sign-up" />} />
          </div>
        </section>

        <section className="space-y-4 border-t border-border pt-5">
          <h3 className="text-sm font-semibold text-fg">Setup questionnaire</h3>
          <Field label="Questionnaire" hint="Businesses of this type answer this questionnaire during setup. Default = the general business questionnaire.">
            {(p) => (
              <Select {...p} {...register('questionnaireCode')}>
                <option value="">Default (general business)</option>
                {templates.map((t) => (
                  <option key={t.code} value={t.code} disabled={t.published_version === null}>
                    {t.name}
                    {t.published_version === null ? ' (not published)' : ` (v${t.published_version})`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </section>

        <section className="space-y-4 border-t border-border pt-5">
          <h3 className="text-sm font-semibold text-fg">AI receptionist rules</h3>
          <Controller
            control={control}
            name="aiGuardrails"
            render={({ field }) => (
              <div className="space-y-3">
                {AI_GUARDRAIL_OPTIONS.map((o) => (
                  <Switch
                    key={o.value}
                    checked={field.value.includes(o.value)}
                    onChange={(on: boolean) => field.onChange(on ? [...field.value, o.value] : field.value.filter((g) => g !== o.value))}
                    label={o.label}
                    description={o.description}
                  />
                ))}
              </div>
            )}
          />
          <Field label="Guidance for the AI" hint="Added to the AI's instructions for every business of this type." error={errors.aiInstructions?.message}>
            {(p) => <Textarea {...p} rows={3} placeholder="e.g. This is a salon. Mention patch tests for colour services." {...register('aiInstructions')} />}
          </Field>
        </section>

        <StarterKitEditor control={control} register={register} errors={errors} />
      </form>
    </Dialog>
  );
}

function StarterKitEditor({ control, register, errors }: { control: Control<FormIn, unknown, FormOut>; register: UseFormRegister<FormIn>; errors: ReturnType<typeof useForm<FormIn, unknown, FormOut>>['formState']['errors'] }) {
  const services = useFieldArray({ control, name: 'services' });
  const faqs = useFieldArray({ control, name: 'faqs' });
  const policies = useFieldArray({ control, name: 'policies' });
  const remove = (fn: () => void, label: string) => (
    <Button variant="ghost" size="icon-sm" aria-label={label} onClick={fn}>
      <Trash2 className="size-4" />
    </Button>
  );

  return (
    <section className="space-y-5 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-fg">Starter kit</h3>
        <p className="text-xs text-muted">Suggestions a new business of this type can add from its Setup page in one click.</p>
      </div>

      <div className="space-y-3">
        <p className="text-[13px] font-medium text-fg">Services</p>
        {services.fields.map((f, i) => (
          <div key={f.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
            <Field label="Name" error={errors.services?.[i]?.name?.message}>
              {(p) => <Input {...p} {...register(`services.${i}.name`)} />}
            </Field>
            <Field label="Minutes" error={errors.services?.[i]?.durationMin?.message}>
              {(p) => <Input {...p} type="number" min={5} {...register(`services.${i}.durationMin`)} />}
            </Field>
            <Field label="Buffer" error={errors.services?.[i]?.bufferMin?.message}>
              {(p) => <Input {...p} type="number" min={0} {...register(`services.${i}.bufferMin`)} />}
            </Field>
            <Field label="Price (₹)" error={errors.services?.[i]?.price?.message}>
              {(p) => <Input {...p} type="number" min={0} step="0.01" {...register(`services.${i}.price`)} />}
            </Field>
            <div className="self-end pb-1">{remove(() => services.remove(i), `Remove service ${i + 1}`)}</div>
            <Field label="Description" className="sm:col-span-5">
              {(p) => <Input {...p} {...register(`services.${i}.description`)} />}
            </Field>
          </div>
        ))}
        <Button variant="secondary" size="sm" onClick={() => services.append({ name: '', description: '', durationMin: 30, bufferMin: 0, price: 0 })}>
          <Plus className="size-4" /> Add service
        </Button>
      </div>

      <div className="space-y-3">
        <p className="text-[13px] font-medium text-fg">FAQs</p>
        {faqs.fields.map((f, i) => (
          <div key={f.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-2">
              <Field label="Question" error={errors.faqs?.[i]?.question?.message}>
                {(p) => <Input {...p} {...register(`faqs.${i}.question`)} />}
              </Field>
              <Field label="Answer" error={errors.faqs?.[i]?.answer?.message}>
                {(p) => <Textarea {...p} rows={2} {...register(`faqs.${i}.answer`)} />}
              </Field>
            </div>
            <div className="pt-6">{remove(() => faqs.remove(i), `Remove FAQ ${i + 1}`)}</div>
          </div>
        ))}
        <Button variant="secondary" size="sm" onClick={() => faqs.append({ question: '', answer: '' })}>
          <Plus className="size-4" /> Add FAQ
        </Button>
      </div>

      <div className="space-y-3">
        <p className="text-[13px] font-medium text-fg">Policies</p>
        {policies.fields.map((f, i) => (
          <div key={f.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-2">
              <Field label="Type" hint="e.g. cancellation, refund, late_arrival" error={errors.policies?.[i]?.type?.message}>
                {(p) => <Input {...p} className="font-mono" {...register(`policies.${i}.type`)} />}
              </Field>
              <Field label="Text" error={errors.policies?.[i]?.body?.message}>
                {(p) => <Textarea {...p} rows={2} {...register(`policies.${i}.body`)} />}
              </Field>
            </div>
            <div className="pt-6">{remove(() => policies.remove(i), `Remove policy ${i + 1}`)}</div>
          </div>
        ))}
        <Button variant="secondary" size="sm" onClick={() => policies.append({ type: '', body: '' })}>
          <Plus className="size-4" /> Add policy
        </Button>
      </div>
    </section>
  );
}
