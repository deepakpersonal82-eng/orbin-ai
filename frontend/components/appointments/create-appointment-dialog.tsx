'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, ApiError, errorMessage, idempotencyKey } from '@/lib/api';
import { customerLabel, optionLabel, qk, useApiMutation, useLookups, useOptions } from '@/lib/queries';
import { formatDateTime, fromLocalInput, todayDay } from '@/lib/format';
import type { Appointment, AppointmentSettings } from '@/lib/types';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/display';
import { Segmented } from '@/components/ui/tabs';
import { SlotPicker } from './slot-picker';

const schema = z
  .object({
    customerId: z.string(),
    serviceId: z.string(),
    staffId: z.string(),
    mode: z.enum(['slot', 'manual']),
    date: z.string(),
    slotStart: z.string(),
    slotEnd: z.string(),
    startsAt: z.string(),
    endsAt: z.string(),
    status: z.string(),
    notes: z.string().max(2000, 'At most 2000 characters'),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'slot') {
      if (!v.serviceId) ctx.addIssue({ code: 'custom', path: ['serviceId'], message: 'Choose a service to see free slots' });
      if (!v.slotStart) ctx.addIssue({ code: 'custom', path: ['slotStart'], message: 'Pick a time slot' });
      return;
    }
    if (!v.startsAt) {
      ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Start time is required' });
      return;
    }
    const start = new Date(v.startsAt).getTime();
    if (start < Date.now() - 60_000) ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Start must be in the future' });
    if (!v.endsAt && !v.serviceId) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End time is required when no service is selected' });
    if (v.endsAt && new Date(v.endsAt).getTime() <= start) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after start' });
  });

type Values = z.infer<typeof schema>;

export function CreateAppointmentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="New appointment" description="Book a customer into a free slot or enter a time manually." size="lg">
      {open && <CreateAppointmentForm onDone={onClose} />}
    </Dialog>
  );
}

function bookingError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === 'SLOT_UNAVAILABLE') return 'That slot was just taken. Pick another time.';
    if (error.code === 'STAFF_UNAVAILABLE') return 'The selected staff member is on time off at that time.';
  }
  return errorMessage(error, 'Could not create the appointment');
}

function CreateAppointmentForm({ onDone }: { onDone: () => void }) {
  const { options } = useOptions();
  // One key per dialog opening: a retry of the same booking replays instead of double-booking.
  const [key] = useState(() => idempotencyKey());
  const { services, staff, customers } = useLookups();
  const settings = useQuery({ queryKey: qk.appointmentSettings, queryFn: () => api<AppointmentSettings>('/appointments/settings') });
  const { register, handleSubmit, watch, setValue, formState } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { customerId: '', serviceId: '', staffId: '', mode: 'slot', date: todayDay(), slotStart: '', slotEnd: '', startsAt: '', endsAt: '', status: '', notes: '' },
  });
  const v = watch();

  const create = useApiMutation<Values, Appointment>({
    mutationFn: (values) => {
      const body: Record<string, unknown> = {
        customerId: values.customerId || undefined,
        serviceId: values.serviceId || undefined,
        staffId: values.staffId || undefined,
        status: values.status || undefined,
        notes: values.notes.trim() || undefined,
      };
      if (values.mode === 'slot') {
        body.startsAt = values.slotStart;
        body.endsAt = values.slotEnd;
      } else {
        body.startsAt = fromLocalInput(values.startsAt);
        if (values.endsAt) body.endsAt = fromLocalInput(values.endsAt);
      }
      return api<Appointment>('/appointments', { method: 'POST', body, headers: { 'Idempotency-Key': key } });
    },
    invalidate: [['appointments'], ['analytics']],
    success: (a) => `Appointment ${a.status === 'requested' ? 'requested' : 'confirmed'} for ${formatDateTime(a.starts_at)}`,
    onSuccess: onDone,
    errorTitle: 'Booking failed',
  });

  const activeServices = (services.data ?? []).filter((s) => s.active);
  const defaultStatus = settings.data?.confirm_mode === 'manual' ? 'requested' : 'confirmed';

  return (
    <form onSubmit={handleSubmit((values) => create.mutate(values))} className="space-y-4" noValidate>
      {create.isError && <FormError message={bookingError(create.error)} />}
      {settings.data && !settings.data.enabled && (
        <Notice tone="warning" title="Online booking is disabled">
          Availability returns no slots while booking is disabled in Settings. You can still enter a time manually.
        </Notice>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Customer" hint="Optional — leave empty for a walk-in.">
          {(p) => (
            <Select {...p} {...register('customerId')} disabled={customers.isLoading}>
              <option value="">No customer</option>
              {(customers.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {customerLabel(c)}
                  {c.phone && c.name ? ` · ${c.phone}` : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Service" error={formState.errors.serviceId?.message}>
          {(p) => (
            <Select
              {...p}
              {...register('serviceId', { onChange: () => setValue('slotStart', '') })}
              disabled={services.isLoading}
            >
              <option value="">{activeServices.length ? 'Select a service' : 'No active services'}</option>
              {activeServices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.duration_min} min)
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Staff" hint="Optional — any available staff.">
          {(p) => (
            <Select {...p} {...register('staffId', { onChange: () => setValue('slotStart', '') })} disabled={staff.isLoading}>
              <option value="">Any staff</option>
              {(staff.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.display_name}
                  {s.designation ? ` · ${s.designation}` : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Status" hint={`Default follows confirm mode (${defaultStatus}).`}>
          {(p) => (
            <Select {...p} {...register('status')}>
              <option value="">Default ({defaultStatus})</option>
              {(options?.appointmentCreateStatuses ?? []).map((s) => (
                <option key={s} value={s}>
                  {optionLabel(options?.appointmentStatuses, s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <div className="space-y-3 rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-fg">Time</p>
          <Segmented
            label="How to choose the time"
            value={v.mode}
            onChange={(m) => setValue('mode', m, { shouldValidate: formState.isSubmitted })}
            options={[
              { value: 'slot', label: 'Free slots' },
              { value: 'manual', label: 'Manual' },
            ]}
          />
        </div>
        {v.mode === 'slot' ? (
          <>
            <Field label="Date">
              {(p) => <Input {...p} type="date" min={todayDay()} {...register('date', { onChange: () => setValue('slotStart', '') })} className="sm:max-w-48" />}
            </Field>
            <SlotPicker
              serviceId={v.serviceId}
              date={v.date}
              staffId={v.staffId || undefined}
              value={v.slotStart || null}
              onChange={(slot) => {
                setValue('slotStart', slot.startsAt, { shouldValidate: formState.isSubmitted });
                setValue('slotEnd', slot.endsAt);
              }}
            />
            {formState.errors.slotStart && <p className="text-xs text-danger" role="alert">{formState.errors.slotStart.message}</p>}
          </>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts" error={formState.errors.startsAt?.message} required>
              {(p) => <Input {...p} type="datetime-local" {...register('startsAt')} />}
            </Field>
            <Field label="Ends" error={formState.errors.endsAt?.message} hint={v.serviceId ? 'Optional — derived from the service duration.' : undefined}>
              {(p) => <Input {...p} type="datetime-local" {...register('endsAt')} />}
            </Field>
          </div>
        )}
      </div>

      <Field label="Notes" error={formState.errors.notes?.message}>
        {(p) => <Textarea {...p} rows={3} placeholder="Anything the team should know" {...register('notes')} />}
      </Field>

      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="secondary" onClick={onDone} disabled={create.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending}>
          Book appointment
        </Button>
      </div>
    </form>
  );
}
