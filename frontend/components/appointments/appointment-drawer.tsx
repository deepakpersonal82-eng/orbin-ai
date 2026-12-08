'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { BellRing, CalendarClock, History } from 'lucide-react';
import { api, ApiError, errorMessage, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { optionLabel, qk, useApiMutation, useLookups, useOptions } from '@/lib/queries';
import { formatDate, formatDateTime, formatTime, fromLocalInput, relativeTime, todayDay, toLocalInput } from '@/lib/format';
import { type Appointment, type AppointmentEvent, type AppointmentReminder, type AppointmentStatus } from '@/lib/types';
import { Dialog, ConfirmDialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input, Select } from '@/components/ui/form';
import { DescriptionList, EmptyState, ErrorState, LoadingBlock, Notice, StatusBadge } from '@/components/ui/display';
import { Segmented } from '@/components/ui/tabs';
import { SlotPicker } from './slot-picker';

/** Button verbs for status changes; a status without one falls back to its label. */
const ACTION_LABEL: Partial<Record<AppointmentStatus, string>> = {
  confirmed: 'Confirm',
  completed: 'Mark completed',
  cancelled: 'Cancel appointment',
  no_show: 'Mark no-show',
  expired: 'Mark expired',
  requested: 'Requested',
};
const DESTRUCTIVE: AppointmentStatus[] = ['cancelled', 'no_show', 'expired'];

export function AppointmentDrawer({ appointment, onClose }: { appointment: Appointment | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(appointment)} onClose={onClose} side title="Appointment" description={appointment ? formatDateTime(appointment.starts_at) : undefined}>
      {appointment && <DrawerBody key={appointment.id} initial={appointment} />}
    </Dialog>
  );
}

function DrawerBody({ initial }: { initial: Appointment }) {
  const { can } = useAuth();
  const canManage = can('appointments.manage');
  const [appt, setAppt] = useState(initial);
  const [confirm, setConfirm] = useState<AppointmentStatus | null>(null);
  const { serviceName, staffName, customerName } = useLookups();
  // Allowed status changes come from the backend's state machine (GET /meta/options).
  const { options } = useOptions();
  const transitions = options?.appointmentTransitions[appt.status] ?? [];
  const open = (options?.appointmentOpenStatuses ?? []).includes(appt.status);

  const setStatus = useApiMutation<AppointmentStatus, Appointment>({
    mutationFn: (status) => api<Appointment>(`/appointments/${appt.id}/status`, { method: 'PATCH', body: { status } }),
    invalidate: [['appointments'], ['analytics']],
    success: (a) => `Appointment ${humanize(a.status).toLowerCase()}`,
    onSuccess: (a) => setAppt(a),
    errorTitle: 'Status change failed',
  });

  const duration = Math.round((new Date(appt.ends_at).getTime() - new Date(appt.starts_at).getTime()) / 60000);

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <StatusBadge status={appt.status} label={optionLabel(options?.appointmentStatuses, appt.status)} />
          <span className="text-xs text-muted">Created {relativeTime(appt.created_at)}</span>
        </div>
        <DescriptionList
          items={[
            { label: 'Customer', value: customerName(appt.customer_id) === '—' ? 'Walk-in' : customerName(appt.customer_id) },
            { label: 'Service', value: serviceName(appt.service_id) },
            { label: 'Staff', value: staffName(appt.staff_id) },
            { label: 'Duration', value: `${duration} min` },
            { label: 'Starts', value: formatDateTime(appt.starts_at) },
            { label: 'Ends', value: formatDateTime(appt.ends_at) },
          ]}
        />
        {appt.notes && (
          <div>
            <p className="text-xs text-muted">Notes</p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-fg">{appt.notes}</p>
          </div>
        )}
        {canManage && transitions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {transitions.map((s) => (
              <Button
                key={s}
                size="sm"
                variant={DESTRUCTIVE.includes(s) ? 'outline-danger' : s === 'confirmed' || s === 'completed' ? 'primary' : 'secondary'}
                loading={setStatus.isPending && setStatus.variables === s}
                disabled={setStatus.isPending}
                onClick={() => (DESTRUCTIVE.includes(s) ? setConfirm(s) : setStatus.mutate(s))}
              >
                {ACTION_LABEL[s] ?? optionLabel(options?.appointmentStatuses, s)}
              </Button>
            ))}
          </div>
        )}
        {!transitions.length && <p className="text-xs text-muted">This appointment is {humanize(appt.status).toLowerCase()} and can no longer change status.</p>}
      </section>

      {canManage && open && <RescheduleSection appt={appt} duration={duration} onDone={setAppt} />}
      <RemindersSection appt={appt} canManage={canManage && open} />
      <EventsSection id={appt.id} version={`${appt.status}-${appt.starts_at}`} />

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm ? `${ACTION_LABEL[confirm]}?` : ''}
        description={
          confirm === 'cancelled'
            ? 'The slot is released and any scheduled reminders are cancelled. This cannot be undone.'
            : 'Pending reminders are cancelled and the status cannot be changed afterwards.'
        }
        confirmLabel={confirm ? ACTION_LABEL[confirm] : 'Confirm'}
        onConfirm={() => (confirm ? setStatus.mutateAsync(confirm) : undefined)}
      />
    </div>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-fg">
      <Icon className="size-4 text-subtle" /> {children}
    </h3>
  );
}

/* ---------------- Reschedule ---------------- */

const rescheduleSchema = z
  .object({
    mode: z.enum(['slot', 'manual']),
    staffId: z.string(),
    date: z.string(),
    slotStart: z.string(),
    startsAt: z.string(),
    endsAt: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'slot') {
      if (!v.slotStart) ctx.addIssue({ code: 'custom', path: ['slotStart'], message: 'Pick a new time slot' });
      return;
    }
    if (!v.startsAt) return ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Start time is required' });
    if (new Date(v.startsAt).getTime() < Date.now() - 60_000) ctx.addIssue({ code: 'custom', path: ['startsAt'], message: 'Start must be in the future' });
    if (!v.endsAt) return ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End time is required' });
    if (new Date(v.endsAt) <= new Date(v.startsAt)) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after start' });
  });

function RescheduleSection({ appt, duration, onDone }: { appt: Appointment; duration: number; onDone: (a: Appointment) => void }) {
  const [openForm, setOpenForm] = useState(false);
  const { staff } = useLookups();
  const hasService = Boolean(appt.service_id);
  const { register, handleSubmit, watch, setValue, formState, reset } = useForm<z.infer<typeof rescheduleSchema>>({
    resolver: zodResolver(rescheduleSchema),
    defaultValues: { mode: hasService ? 'slot' : 'manual', staffId: '', date: todayDay(), slotStart: '', startsAt: toLocalInput(appt.starts_at), endsAt: toLocalInput(appt.ends_at) },
  });
  const v = watch();

  const reschedule = useApiMutation<z.infer<typeof rescheduleSchema>, Appointment>({
    mutationFn: (values) => {
      const startsAt = values.mode === 'slot' ? values.slotStart : fromLocalInput(values.startsAt);
      // Keep the original duration when picking a slot.
      const endsAt = values.mode === 'slot' ? new Date(new Date(startsAt).getTime() + duration * 60000).toISOString() : fromLocalInput(values.endsAt);
      return api<Appointment>(`/appointments/${appt.id}/reschedule`, { method: 'PATCH', body: { startsAt, endsAt, staffId: values.staffId || undefined } });
    },
    invalidate: [['appointments']],
    success: (a) => `Rescheduled to ${formatDateTime(a.starts_at)}`,
    onSuccess: (a) => {
      onDone(a);
      setOpenForm(false);
      reset();
    },
    errorTitle: 'Reschedule failed',
  });

  const err =
    reschedule.error instanceof ApiError && reschedule.error.code === 'SLOT_UNAVAILABLE'
      ? 'That time overlaps another booking for this staff member.'
      : reschedule.error instanceof ApiError && reschedule.error.code === 'STAFF_UNAVAILABLE'
        ? 'The staff member is on time off at that time.'
        : reschedule.error
          ? errorMessage(reschedule.error)
          : null;

  return (
    <section className="border-t border-border pt-5">
      <div className="flex items-center justify-between">
        <SectionTitle icon={CalendarClock}>Reschedule</SectionTitle>
        {!openForm && (
          <Button size="sm" variant="secondary" onClick={() => setOpenForm(true)} className="-mt-3">
            Change time
          </Button>
        )}
      </div>
      {openForm && (
        <form className="space-y-3" noValidate onSubmit={handleSubmit((values) => reschedule.mutate(values))}>
          <FormError message={err} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {hasService ? (
              <Segmented
                label="How to choose the new time"
                value={v.mode}
                onChange={(m) => setValue('mode', m)}
                options={[
                  { value: 'slot', label: 'Free slots' },
                  { value: 'manual', label: 'Manual' },
                ]}
              />
            ) : (
              <p className="text-xs text-muted">No service on this booking — enter the new time manually.</p>
            )}
          </div>
          <Field label="Staff" hint="Leave as is to keep the current staff member.">
            {(p) => (
              <Select {...p} {...register('staffId', { onChange: () => setValue('slotStart', '') })}>
                <option value="">Keep current</option>
                {(staff.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.display_name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {v.mode === 'slot' && appt.service_id ? (
            <>
              <Field label="Date">{(p) => <Input {...p} type="date" min={todayDay()} className="sm:max-w-48" {...register('date', { onChange: () => setValue('slotStart', '') })} />}</Field>
              <SlotPicker serviceId={appt.service_id} excludeAppointmentId={appt.id} date={v.date} staffId={v.staffId || appt.staff_id || undefined} value={v.slotStart || null} onChange={(s) => setValue('slotStart', s.startsAt, { shouldValidate: formState.isSubmitted })} />
              {formState.errors.slotStart && <p className="text-xs text-danger" role="alert">{formState.errors.slotStart.message}</p>}
              <p className="text-xs text-muted">Keeps the current duration ({duration} min). The current time is shown as free so you can shift it slightly.</p>
            </>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Starts" error={formState.errors.startsAt?.message}>{(p) => <Input {...p} type="datetime-local" {...register('startsAt')} />}</Field>
              <Field label="Ends" error={formState.errors.endsAt?.message}>{(p) => <Input {...p} type="datetime-local" {...register('endsAt')} />}</Field>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setOpenForm(false)} disabled={reschedule.isPending}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={reschedule.isPending}>
              Save new time
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

/* ---------------- Reminders ---------------- */

function RemindersSection({ appt, canManage }: { appt: Appointment; canManage: boolean }) {
  const { options } = useOptions();
  const reminders = useQuery({ queryKey: qk.appointmentReminders(appt.id), queryFn: () => api<AppointmentReminder[]>(`/appointments/${appt.id}/reminders`) });
  const startsAt = new Date(appt.starts_at).getTime();
  const schema = z.object({
    channel: z.string().min(1, 'Choose a channel'),
    remindAt: z
      .string()
      .min(1, 'Choose when to send the reminder')
      .refine((v) => new Date(v).getTime() > Date.now(), 'Must be in the future')
      .refine((v) => new Date(v).getTime() < startsAt, 'Must be before the appointment starts'),
  });
  const defaultAt = startsAt - 24 * 3600_000 > Date.now() + 60_000 ? toLocalInput(new Date(startsAt - 24 * 3600_000)) : '';
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { channel: '', remindAt: defaultAt } });
  const add = useApiMutation<z.infer<typeof schema>, AppointmentReminder>({
    mutationFn: (v) => api(`/appointments/${appt.id}/reminders`, { method: 'POST', body: { channel: v.channel, remindAt: fromLocalInput(v.remindAt) } }),
    invalidate: [qk.appointmentReminders(appt.id)],
    success: (r) => `Reminder scheduled for ${formatDateTime(r.remind_at)}`,
    onSuccess: () => reset({ channel: '', remindAt: '' }),
    errorTitle: 'Could not schedule reminder',
  });

  return (
    <section className="border-t border-border pt-5">
      <SectionTitle icon={BellRing}>Reminders</SectionTitle>
      {reminders.isLoading ? (
        <LoadingBlock rows={1} className="p-0" />
      ) : reminders.isError ? (
        <ErrorState error={reminders.error} onRetry={() => reminders.refetch()} className="py-4" />
      ) : reminders.data?.length ? (
        <ul className="mb-4 divide-y divide-border rounded-lg border border-border">
          {reminders.data.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-fg">
                {optionLabel(options?.reminderChannels, r.channel)} · <span className="text-muted">{formatDateTime(r.remind_at)}</span>
              </span>
              <StatusBadge status={r.status} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-[13px] text-muted">No reminders scheduled.</p>
      )}
      {canManage ? (
        <form className="flex flex-wrap items-start gap-2" noValidate onSubmit={handleSubmit((v) => add.mutate(v))}>
          <Select aria-label="Reminder channel" className="w-32" {...register('channel')}>
            <option value="">Channel…</option>
            {(options?.reminderChannels ?? []).map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
          <div className="min-w-48 flex-1">
            <Input type="datetime-local" aria-label="Send reminder at" aria-invalid={formState.errors.remindAt ? true : undefined} {...register('remindAt')} />
            {formState.errors.remindAt && <p className="mt-1 text-xs text-danger" role="alert">{formState.errors.remindAt.message}</p>}
          </div>
          <Button type="submit" variant="secondary" loading={add.isPending}>
            Schedule
          </Button>
        </form>
      ) : (
        !(options?.appointmentOpenStatuses ?? []).includes(appt.status) && <Notice>Reminders can only be scheduled for requested or confirmed appointments.</Notice>
      )}
    </section>
  );
}

/* ---------------- Event history ---------------- */

function describeEvent(e: AppointmentEvent) {
  const m = e.metadata ?? {};
  if (e.event_type === 'rescheduled') {
    const from = m.from as { startsAt?: string } | undefined;
    const to = m.to as { startsAt?: string } | undefined;
    return `Moved from ${formatDate(from?.startsAt, { dateStyle: 'medium', timeStyle: 'short' })} to ${formatDate(to?.startsAt, { dateStyle: 'medium', timeStyle: 'short' })}`;
  }
  if (typeof m.from === 'string') return `Status changed from ${humanize(m.from).toLowerCase()} to ${humanize(e.event_type).toLowerCase()}`;
  if (e.event_type === 'created') return 'Appointment created';
  return humanize(e.event_type);
}

function EventsSection({ id, version }: { id: string; version: string }) {
  const events = useQuery({ queryKey: [...qk.appointmentEvents(id), version], queryFn: () => api<AppointmentEvent[]>(`/appointments/${id}/events`) });
  return (
    <section className="border-t border-border pt-5">
      <SectionTitle icon={History}>History</SectionTitle>
      {events.isLoading ? (
        <LoadingBlock rows={2} className="p-0" />
      ) : events.isError ? (
        <ErrorState error={events.error} onRetry={() => events.refetch()} className="py-4" />
      ) : !events.data?.length ? (
        <EmptyState title="No events yet" className="py-6" />
      ) : (
        <ol className="relative space-y-4 border-l border-border pl-5">
          {events.data.map((e) => (
            <li key={e.id} className="relative">
              <span className="absolute -left-[25px] top-1 size-2.5 rounded-full border-2 border-surface bg-primary" aria-hidden />
              <p className="text-sm text-fg">{describeEvent(e)}</p>
              <p className="text-xs text-muted">
                {e.actor === 'ai' ? 'AI receptionist' : humanize(e.actor)} · {formatDate(e.created_at)} {formatTime(e.created_at)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
