'use client';

import { Suspense, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { optionLabel, qk, useLookups, useOptions } from '@/lib/queries';
import { formatDate, formatTime } from '@/lib/format';
import type { Appointment } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui/display';
import { Input, Select } from '@/components/ui/form';
import { Tabs } from '@/components/ui/tabs';
import { Pagination, SearchInput, Table, TD, TH, THead, Toolbar, TR, usePagination } from '@/components/ui/table';
import { CreateAppointmentDialog } from '@/components/appointments/create-appointment-dialog';
import { AppointmentDrawer } from '@/components/appointments/appointment-drawer';
import { AppointmentSettingsPanel } from '@/components/appointments/appointment-settings';

type Tab = 'list' | 'settings';
type Preset = 'today' | 'next7' | 'next30' | 'past30' | 'custom';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'next7', label: 'Next 7 days' },
  { value: 'next30', label: 'Next 30 days' },
  { value: 'past30', label: 'Past 30 days' },
  { value: 'custom', label: 'Custom range' },
];

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
const DAY = 86400000;

function presetRange(preset: Preset, customFrom: string, customTo: string): { from?: string; to?: string; error?: string } {
  const today = startOfDay(new Date());
  switch (preset) {
    case 'today':
      return { from: today.toISOString(), to: new Date(today.getTime() + DAY).toISOString() };
    case 'next7':
      return { from: today.toISOString(), to: new Date(today.getTime() + 7 * DAY).toISOString() };
    case 'next30':
      return { from: today.toISOString(), to: new Date(today.getTime() + 30 * DAY).toISOString() };
    case 'past30':
      return { from: new Date(today.getTime() - 30 * DAY).toISOString(), to: new Date(today.getTime() + DAY).toISOString() };
    case 'custom': {
      if (!customFrom || !customTo) return { error: 'Choose both a start and an end date.' };
      const from = new Date(`${customFrom}T00:00:00`);
      const to = new Date(new Date(`${customTo}T00:00:00`).getTime() + DAY);
      if (to <= from) return { error: 'The end date must be on or after the start date.' };
      return { from: from.toISOString(), to: to.toISOString() };
    }
  }
}

export default function AppointmentsPage() {
  return (
    <RequirePermission perm="appointments.read.all">
      <Suspense fallback={<LoadingBlock />}>
        <AppointmentsView />
      </Suspense>
    </RequirePermission>
  );
}

function AppointmentsView() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab: Tab = params.get('tab') === 'settings' ? 'settings' : 'list';
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        title="Appointments"
        description="Bookings made by your team and your AI receptionist."
        actions={
          can('appointments.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New appointment
            </Button>
          )
        }
      />
      <Tabs<Tab>
        className="mb-6"
        value={tab}
        onChange={(t) => router.replace(t === 'list' ? pathname : `${pathname}?tab=${t}`, { scroll: false })}
        tabs={[
          { value: 'list', label: 'Bookings' },
          { value: 'settings', label: 'Settings' },
        ]}
      />
      {tab === 'list' ? <AppointmentList onCreate={() => setCreating(true)} /> : <AppointmentSettingsPanel />}
      <CreateAppointmentDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function AppointmentList({ onCreate }: { onCreate: () => void }) {
  const { options } = useOptions();
  const { can } = useAuth();
  const [preset, setPreset] = useState<Preset>('next7');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Appointment | null>(null);
  const { serviceName, staffName, customerName } = useLookups();

  const range = useMemo(() => presetRange(preset, customFrom, customTo), [preset, customFrom, customTo]);
  const list = useQuery({
    queryKey: qk.appointments(range.from, range.to),
    queryFn: () => api<Appointment[]>('/appointments', { query: { from: range.from, to: range.to } }),
    enabled: !range.error,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (list.data ?? []).filter((a) => {
      if (status && a.status !== status) return false;
      if (!q) return true;
      return [customerName(a.customer_id), serviceName(a.service_id), staffName(a.staff_id), a.notes ?? ''].some((s) => s.toLowerCase().includes(q));
    });
  }, [list.data, status, search, customerName, serviceName, staffName]);
  const page = usePagination(filtered, 15);

  return (
    <Card>
      <Toolbar>
        <Select aria-label="Date range" value={preset} onChange={(e) => { setPreset(e.target.value as Preset); page.setPage(1); }} className="w-40">
          {PRESETS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="From date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="w-40" />
            <span className="text-xs text-muted">to</span>
            <Input type="date" aria-label="To date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} className="w-40" />
          </div>
        )}
        <Select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); page.setPage(1); }} className="w-36">
          <option value="">All statuses</option>
          {(options?.appointmentStatuses ?? []).map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </Select>
        <SearchInput value={search} onChange={(v) => { setSearch(v); page.setPage(1); }} placeholder="Search customer, service, staff…" className="min-w-52 flex-1" />
      </Toolbar>

      {range.error ? (
        <EmptyState icon={CalendarDays} title="Choose a date range" description={range.error} />
      ) : list.isLoading ? (
        <LoadingBlock rows={6} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={list.data?.length ? 'No appointments match your filters' : 'No appointments in this period'}
          description={list.data?.length ? 'Try a different status or search term.' : 'Bookings created by your team or the AI receptionist will show up here.'}
          action={!list.data?.length && can('appointments.manage') ? <Button variant="secondary" onClick={onCreate}><Plus className="size-4" /> New appointment</Button> : undefined}
        />
      ) : (
        <>
          <Table>
            <THead>
              <TH>When</TH>
              <TH>Customer</TH>
              <TH>Service</TH>
              <TH className="hidden md:table-cell">Staff</TH>
              <TH>Status</TH>
            </THead>
            <tbody>
              {page.items.map((a) => (
                <TR key={a.id} onClick={() => setSelected(a)}>
                  <TD className="whitespace-nowrap">
                    <p className="font-medium">{formatDate(a.starts_at, { weekday: 'short', day: 'numeric', month: 'short' })}</p>
                    <p className="text-xs text-muted tabular-nums">
                      {formatTime(a.starts_at)} – {formatTime(a.ends_at)}
                    </p>
                  </TD>
                  <TD className="max-w-48 truncate">{customerName(a.customer_id) === '—' ? <span className="text-muted">Walk-in</span> : customerName(a.customer_id)}</TD>
                  <TD className="max-w-48 truncate">{serviceName(a.service_id)}</TD>
                  <TD className="hidden max-w-40 truncate text-muted md:table-cell">{staffName(a.staff_id)}</TD>
                  <TD>
                    <StatusBadge status={a.status} label={optionLabel(options?.appointmentStatuses, a.status)} />
                  </TD>
                </TR>
              ))}
            </tbody>
          </Table>
          <Pagination {...page} />
        </>
      )}
      <AppointmentDrawer appointment={selected} onClose={() => setSelected(null)} />
    </Card>
  );
}
