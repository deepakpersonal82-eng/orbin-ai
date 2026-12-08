'use client';

import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation } from '@/lib/queries';
import type { AppointmentSettings } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, ErrorState, LoadingBlock, Notice } from '@/components/ui/display';
import { Field, Input, Select, Switch } from '@/components/ui/form';

const schema = z.object({
  enabled: z.boolean(),
  slotStepMin: z.number({ error: 'Enter a number' }).int('Whole minutes only').min(5, 'At least 5 minutes').max(1440, 'At most 1440 minutes'),
  advanceBookingDays: z.number({ error: 'Enter a number' }).int('Whole days only').min(1, 'At least 1 day').max(730, 'At most 730 days'),
  confirmMode: z.enum(['auto', 'manual']),
});
type Values = z.infer<typeof schema>;

export function AppointmentSettingsPanel() {
  const { can } = useAuth();
  const canManage = can('appointments.manage');
  const settings = useQuery({ queryKey: qk.appointmentSettings, queryFn: () => api<AppointmentSettings>('/appointments/settings') });
  const { register, handleSubmit, control, reset, formState } = useForm<Values>({ resolver: zodResolver(schema) });

  useEffect(() => {
    if (settings.data)
      reset({ enabled: settings.data.enabled, slotStepMin: settings.data.slot_step_min, advanceBookingDays: settings.data.advance_booking_days, confirmMode: settings.data.confirm_mode });
  }, [settings.data, reset]);

  const save = useApiMutation<Values, AppointmentSettings>({
    mutationFn: (v) => api('/appointments/settings', { method: 'PATCH', body: v }),
    invalidate: [qk.appointmentSettings, qk.onboarding, ['appointments', 'availability']],
    success: 'Appointment settings saved',
    errorTitle: 'Could not save settings',
  });

  return (
    <Card className="max-w-2xl">
      <CardHeader title="Booking settings" description="Controls how free slots are offered to your team and your AI receptionist." />
      {settings.isLoading ? (
        <LoadingBlock rows={4} />
      ) : settings.isError ? (
        <ErrorState error={settings.error} onRetry={() => settings.refetch()} />
      ) : (
        <form noValidate onSubmit={handleSubmit((v) => save.mutate(v))}>
          <CardBody className="space-y-5">
            {!canManage && <Notice>You can view these settings. Changing them requires the appointments.manage permission.</Notice>}
            <Controller
              control={control}
              name="enabled"
              render={({ field }) => (
                <Switch checked={Boolean(field.value)} onChange={field.onChange} disabled={!canManage} label="Accept bookings" description="When off, availability returns no free slots for staff or the AI receptionist." />
              )}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Slot interval (minutes)" error={formState.errors.slotStepMin?.message} hint="How often a new slot can start, e.g. every 30 min.">
                {(p) => <Input {...p} type="number" min={5} max={1440} disabled={!canManage} {...register('slotStepMin', { valueAsNumber: true })} />}
              </Field>
              <Field label="Book up to (days ahead)" error={formState.errors.advanceBookingDays?.message} hint="Slots beyond this horizon are hidden.">
                {(p) => <Input {...p} type="number" min={1} max={730} disabled={!canManage} {...register('advanceBookingDays', { valueAsNumber: true })} />}
              </Field>
            </div>
            <Field label="Confirmation mode" hint="Auto confirms new bookings immediately; manual creates them as requested for your team to confirm.">
              {(p) => (
                <Select {...p} disabled={!canManage} {...register('confirmMode')} className="sm:max-w-64">
                  <option value="auto">Auto-confirm</option>
                  <option value="manual">Manual approval</option>
                </Select>
              )}
            </Field>
          </CardBody>
          {canManage && (
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <Button variant="secondary" disabled={!formState.isDirty || save.isPending} onClick={() => settings.data && reset()}>
                Discard
              </Button>
              <Button type="submit" loading={save.isPending} disabled={!formState.isDirty}>
                Save settings
              </Button>
            </div>
          )}
        </form>
      )}
    </Card>
  );
}
