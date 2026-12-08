'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, Plus, Tags, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation, useServices } from '@/lib/queries';
import { formatMoney } from '@/lib/format';
import type { Service } from '@/lib/types';
import { Card, CardHeader, EmptyState, ErrorState, LoadingBlock, StatusBadge } from '@/components/ui/display';
import { Field, Input, Switch, Textarea } from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Pagination, SearchInput, Table, TD, TH, THead, TR, Toolbar, usePagination } from '@/components/ui/table';

const schema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  description: z.string().trim().max(2000),
  price: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, 'Enter a price like 499 or 499.50'),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, '3-letter ISO code, e.g. INR'),
  durationMin: z.coerce.number<string>().int('Whole minutes').min(5, 'At least 5 minutes').max(1440, 'At most 1440 minutes'),
  bufferMin: z.coerce.number<string>().int('Whole minutes').min(0, 'Cannot be negative').max(1440, 'At most 1440 minutes'),
  active: z.boolean(),
});
type FormIn = z.input<typeof schema>;
type FormOut = z.output<typeof schema>;

function toBody(v: FormOut, editing: boolean) {
  return {
    name: v.name,
    description: v.description || null,
    priceMinor: Math.round(Number(v.price) * 100),
    durationMin: v.durationMin,
    bufferMin: v.bufferMin,
    ...(editing ? { active: v.active } : { currency: v.currency.toUpperCase() }),
  };
}

export function ServicesTab() {
  const { can } = useAuth();
  const canManage = can('services.manage');
  const services = useServices();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Service | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Service | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (services.data ?? []).filter((s) => !q || s.name.toLowerCase().includes(q) || (s.description ?? '').toLowerCase().includes(q));
  }, [services.data, search]);
  const pager = usePagination(filtered, 10);

  const remove = useApiMutation<string>({
    mutationFn: (id) => api(`/services/${id}`, { method: 'DELETE' }),
    invalidate: [qk.services, qk.onboarding],
    success: 'Service deleted',
  });

  return (
    <Card>
      <CardHeader
        title="Services"
        description="What customers can book. Duration and buffer drive appointment availability."
        actions={
          canManage && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus className="size-4" /> Add service
            </Button>
          )
        }
      />
      {services.isLoading ? (
        <LoadingBlock />
      ) : services.isError ? (
        <ErrorState error={services.error} onRetry={() => services.refetch()} />
      ) : (services.data ?? []).length === 0 ? (
        <EmptyState
          icon={Tags}
          title="No services yet"
          description="Add the services you offer so customers and your AI receptionist can book them."
          action={canManage && <Button size="sm" onClick={() => setEditing('new')}><Plus className="size-4" /> Add service</Button>}
        />
      ) : (
        <>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="Search services…" className="w-full sm:w-72" />
          </Toolbar>
          {filtered.length === 0 ? (
            <EmptyState title="No matching services" description="Try a different search." />
          ) : (
            <Table>
              <THead>
                <TH>Name</TH>
                <TH>Price</TH>
                <TH>Duration</TH>
                <TH>Buffer</TH>
                <TH>Status</TH>
                {canManage && <TH className="text-right">Actions</TH>}
              </THead>
              <tbody>
                {pager.items.map((s) => (
                  <TR key={s.id}>
                    <TD>
                      <p className="font-medium">{s.name}</p>
                      {s.description && <p className="max-w-md truncate text-xs text-muted">{s.description}</p>}
                    </TD>
                    <TD className="tabular-nums">{formatMoney(s.price_minor, s.currency.trim())}</TD>
                    <TD className="tabular-nums">{s.duration_min} min</TD>
                    <TD className="tabular-nums">{s.buffer_min} min</TD>
                    <TD>
                      <StatusBadge status={s.active ? 'active' : 'inactive'} />
                    </TD>
                    {canManage && (
                      <TD className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon-sm" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                            <Pencil className="size-4" />
                          </Button>
                          <Button variant="ghost" size="icon-sm" onClick={() => setDeleting(s)} aria-label={`Delete ${s.name}`} className="hover:text-danger">
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </TD>
                    )}
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
          <Pagination {...pager} />
        </>
      )}

      <ServiceDialog service={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Delete service?"
        description={
          <>
            <strong className="text-fg">{deleting?.name}</strong> will no longer be bookable. Existing appointments keep their history.
          </>
        }
        confirmLabel="Delete service"
        onConfirm={() => remove.mutateAsync(deleting!.id)}
      />
    </Card>
  );
}

function ServiceDialog({ service, onClose }: { service: Service | 'new' | null; onClose: () => void }) {
  const editing = service && service !== 'new' ? service : null;
  const form = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(schema) });
  const { reset } = form;
  useEffect(() => {
    if (!service) return;
    reset(
      editing
        ? {
            name: editing.name,
            description: editing.description ?? '',
            price: String(editing.price_minor / 100),
            currency: editing.currency.trim(),
            durationMin: String(editing.duration_min),
            bufferMin: String(editing.buffer_min),
            active: editing.active,
          }
        : { name: '', description: '', price: '0', currency: 'INR', durationMin: '30', bufferMin: '0', active: true },
    );
  }, [service, editing, reset]);

  const save = useApiMutation<FormOut, Service>({
    mutationFn: (v) =>
      editing ? api<Service>(`/services/${editing.id}`, { method: 'PATCH', body: toBody(v, true) }) : api<Service>('/services', { method: 'POST', body: toBody(v, false) }),
    invalidate: [qk.services, qk.onboarding],
    success: editing ? 'Service updated' : 'Service created',
    onSuccess: onClose,
  });
  const errors = form.formState.errors;
  const active = form.watch('active');

  return (
    <Dialog
      open={Boolean(service)}
      onClose={onClose}
      title={editing ? 'Edit service' : 'Add service'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="service-form" loading={save.isPending}>
            {editing ? 'Save changes' : 'Create service'}
          </Button>
        </>
      }
    >
      <form id="service-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4 sm:grid-cols-2" noValidate>
        <Field label="Name" error={errors.name?.message} className="sm:col-span-2" required>
          {(p) => <Input {...p} {...form.register('name')} />}
        </Field>
        <Field label="Description" error={errors.description?.message} className="sm:col-span-2">
          {(p) => <Textarea {...p} rows={3} {...form.register('description')} />}
        </Field>
        <Field label="Price" error={errors.price?.message} required>
          {(p) => <Input {...p} inputMode="decimal" {...form.register('price')} />}
        </Field>
        <Field label="Currency" error={errors.currency?.message} hint={editing ? 'Currency cannot be changed after creation.' : undefined}>
          {(p) => <Input {...p} maxLength={3} disabled={Boolean(editing)} className="uppercase" {...form.register('currency')} />}
        </Field>
        <Field label="Duration (minutes)" error={errors.durationMin?.message} required>
          {(p) => <Input {...p} type="number" min={5} max={1440} {...form.register('durationMin')} />}
        </Field>
        <Field label="Buffer after (minutes)" error={errors.bufferMin?.message} hint="Gap kept free after each booking.">
          {(p) => <Input {...p} type="number" min={0} max={1440} {...form.register('bufferMin')} />}
        </Field>
        {editing && (
          <div className="sm:col-span-2">
            <Switch checked={Boolean(active)} onChange={(v) => form.setValue('active', v, { shouldDirty: true })} label="Bookable" description="Inactive services are hidden from booking and availability." />
          </div>
        )}
      </form>
    </Dialog>
  );
}
