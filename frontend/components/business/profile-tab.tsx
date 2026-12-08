'use client';

import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation, useTenant } from '@/lib/queries';
import type { BusinessCategory, Tenant } from '@/lib/types';
import { Card, CardBody, CardHeader, ErrorState, LoadingBlock, Notice, StatusBadge } from '@/components/ui/display';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Button } from '@/components/ui/button';

const schema = z.object({
  name: z.string().trim().min(1, 'Business name is required').max(200),
  slug: z
    .string()
    .trim()
    .min(1, 'Slug is required')
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lower-case letters, digits and single hyphens only'),
  timezone: z.string().min(1, 'Choose a time zone'),
  address: z.string().trim().max(500),
});
type Values = z.infer<typeof schema>;

function timeZones(current?: string | null) {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    zones = [];
  }
  if (!zones.length) zones = ['UTC', 'Asia/Kolkata', 'Europe/London', 'America/New_York'];
  if (current && !zones.includes(current)) zones = [current, ...zones];
  return zones;
}

export function ProfileTab() {
  const { can } = useAuth();
  const canManage = can('tenant.manage');
  const tenant = useTenant();
  const categories = useQuery({ queryKey: qk.categories, queryFn: () => api<BusinessCategory[]>('/public/business-categories', { auth: false }), staleTime: 3600_000 });
  const zones = useMemo(() => timeZones(tenant.data?.timezone), [tenant.data?.timezone]);

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', slug: '', timezone: '', address: '' } });
  const { reset } = form;
  useEffect(() => {
    if (tenant.data) reset({ name: tenant.data.name, slug: tenant.data.slug, timezone: tenant.data.timezone ?? 'Asia/Kolkata', address: tenant.data.address ?? '' });
  }, [tenant.data, reset]);

  const save = useApiMutation<Values, Tenant>({
    mutationFn: (v) => api<Tenant>('/tenant', { method: 'PATCH', body: { name: v.name, slug: v.slug, timezone: v.timezone, ...(v.address ? { address: v.address } : {}) } }),
    invalidate: [qk.tenant, qk.onboarding],
    success: 'Business profile saved',
  });

  if (tenant.isLoading) return <Card><LoadingBlock rows={5} /></Card>;
  if (tenant.isError) return <Card><ErrorState error={tenant.error} onRetry={() => tenant.refetch()} /></Card>;
  const t = tenant.data!;
  // The label comes with the tenant, so it shows even when the category is no longer offered at sign-up.
  const categoryLabel = t.business_category_label ?? categories.data?.find((c) => c.code === t.business_category)?.label ?? t.business_category ?? '—';
  const errors = form.formState.errors;

  return (
    <Card>
      <CardHeader title="Business profile" description="How your business is identified to customers and your AI receptionist." actions={<StatusBadge status={t.status} />} />
      <CardBody>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid max-w-3xl gap-4 sm:grid-cols-2" noValidate>
          <Field label="Business name" error={errors.name?.message} required>
            {(p) => <Input {...p} disabled={!canManage} {...form.register('name')} />}
          </Field>
          <Field label="Slug" error={errors.slug?.message} hint="Used in public links. Must be unique." required>
            {(p) => <Input {...p} disabled={!canManage} {...form.register('slug')} />}
          </Field>
          <Field label="Business type" hint="Decides your setup questionnaire, AI rules and suggestions. Contact ORBIN support to change it.">
            {(p) => <Input {...p} value={categoryLabel} disabled readOnly />}
          </Field>
          <Field label="Time zone" error={errors.timezone?.message} hint="Used for business hours and appointment slots." required>
            {(p) => (
              <Select {...p} disabled={!canManage} {...form.register('timezone')}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Address" error={errors.address?.message} className="sm:col-span-2">
            {(p) => <Textarea {...p} rows={2} disabled={!canManage} {...form.register('address')} />}
          </Field>
          {canManage ? (
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
                Save changes
              </Button>
              <Button variant="secondary" disabled={!form.formState.isDirty || save.isPending} onClick={() => reset()}>
                Discard
              </Button>
            </div>
          ) : (
            <Notice className="sm:col-span-2">You can view the profile but need the tenant.manage permission to edit it.</Notice>
          )}
        </form>
      </CardBody>
    </Card>
  );
}
