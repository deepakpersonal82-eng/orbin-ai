'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarX2 } from 'lucide-react';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { formatTime } from '@/lib/format';
import type { Slot } from '@/lib/types';
import { cn } from '@/components/ui/cn';
import { ErrorState, Notice, Spinner } from '@/components/ui/display';

/** Free slots for a service on a calendar date (GET /appointments/availability). */
export function SlotPicker({
  serviceId,
  date,
  staffId,
  excludeAppointmentId,
  value,
  onChange,
}: {
  serviceId: string;
  date: string;
  staffId?: string;
  /** When rescheduling: the appointment being moved, so its own time shows as free. */
  excludeAppointmentId?: string;
  value: string | null;
  onChange: (slot: Slot) => void;
}) {
  const enabled = Boolean(serviceId && date);
  const slots = useQuery({
    queryKey: [...qk.availability(serviceId, date, staffId), excludeAppointmentId ?? ''],
    queryFn: () => api<Slot[]>('/appointments/availability', { query: { serviceId, date, staffId, excludeAppointmentId } }),
    enabled,
    staleTime: 10_000,
  });

  if (!enabled) return <p className="text-[13px] text-muted">Choose a service and date to see free slots.</p>;
  if (slots.isLoading)
    return (
      <div className="flex items-center gap-2 text-[13px] text-muted">
        <Spinner /> Checking availability…
      </div>
    );
  if (slots.isError) return <ErrorState error={slots.error} onRetry={() => slots.refetch()} className="py-4" />;
  const list = slots.data ?? [];
  if (!list.length)
    return (
      <Notice tone="warning" title="No free slots on this date">
        The business may be closed, on holiday, fully booked, or bookings may be disabled. Try another date or staff member.
      </Notice>
    );
  const tz = list[0].timezone;
  return (
    <div>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="Available time slots">
        {list.map((s) => {
          const selected = value === s.startsAt;
          return (
            <button
              key={s.startsAt}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(s)}
              className={cn(
                'rounded-md border px-2 py-1.5 text-xs font-medium tabular-nums transition-colors',
                selected ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface text-fg hover:border-primary/60 hover:bg-primary-soft',
              )}
            >
              {formatTime(s.startsAt)}
            </button>
          );
        })}
      </div>
      <p className="mt-2 flex items-center gap-1 text-xs text-muted">
        <CalendarX2 className="size-3" aria-hidden /> Times shown in your browser&apos;s time zone · business time zone: {tz}
      </p>
    </div>
  );
}
