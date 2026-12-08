'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, FileDown, FileSpreadsheet, Headset, MessagesSquare, Target, Users } from 'lucide-react';
import { api, download, errorMessage, humanize } from '@/lib/api';
import { qk } from '@/lib/queries';
import { formatDate } from '@/lib/format';
import type { Overview, TrendPoint } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, Stat } from '@/components/ui/display';
import { Input } from '@/components/ui/form';
import { Segmented } from '@/components/ui/tabs';
import { Pagination, Table, TD, TH, THead, TR, usePagination } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { TrendChart } from '@/components/trend-chart';

type Preset = '7' | '30' | '90' | 'custom';
const DAY = 86400000;
const MAX_DAYS = 366;

const STATUS_COLORS: Record<string, string> = {
  confirmed: '#14b8a6',
  completed: '#22c55e',
  requested: '#f59e0b',
  cancelled: '#ef4444',
  no_show: '#f97316',
  expired: '#94a3b8',
};

function dayInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function computeRange(preset: Preset, from: string, to: string, anchor: number): { from?: string; to?: string; error?: string; days?: number } {
  if (preset !== 'custom') {
    const end = new Date(anchor);
    const start = new Date(end.getTime() - Number(preset) * DAY);
    return { from: start.toISOString(), to: end.toISOString(), days: Number(preset) };
  }
  if (!from || !to) return { error: 'Choose both a start and an end date.' };
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(new Date(`${to}T00:00:00`).getTime() + DAY);
  if (end <= start) return { error: 'The start date must be before the end date.' };
  const days = Math.round((end.getTime() - start.getTime()) / DAY);
  if (days > MAX_DAYS) return { error: `The range can span at most ${MAX_DAYS} days (selected ${days}).` };
  return { from: start.toISOString(), to: end.toISOString(), days };
}

export default function AnalyticsPage() {
  return (
    <RequirePermission perm="analytics.read.all">
      <AnalyticsView />
    </RequirePermission>
  );
}

function AnalyticsView() {
  const toast = useToast();
  const [preset, setPreset] = useState<Preset>('30');
  const [customFrom, setCustomFrom] = useState(() => dayInput(new Date(Date.now() - 30 * DAY)));
  const [customTo, setCustomTo] = useState(() => dayInput(new Date()));
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);

  // Preset ranges are anchored when the preset is picked (not on every render) so query keys stay stable.
  const [anchor, setAnchor] = useState(() => Date.now());
  const range = useMemo(() => computeRange(preset, customFrom, customTo, anchor), [preset, customFrom, customTo, anchor]);
  const query = { from: range.from, to: range.to };
  const enabled = !range.error;

  const overview = useQuery({ queryKey: qk.overview(range.from, range.to), queryFn: () => api<Overview>('/analytics/overview', { query }), enabled });
  const trends = useQuery({ queryKey: qk.trends(range.from, range.to), queryFn: () => api<TrendPoint[]>('/analytics/trends', { query }), enabled });

  const rows = useMemo(() => [...(trends.data ?? [])].reverse(), [trends.data]);
  const page = usePagination(rows, 10);
  const totals = useMemo(
    () => (trends.data ?? []).reduce((t, d) => ({ conversations: t.conversations + d.conversations, leads: t.leads + d.leads, appointments: t.appointments + d.appointments }), { conversations: 0, leads: 0, appointments: 0 }),
    [trends.data],
  );

  const apptTotal = overview.data?.appointments.reduce((n, a) => n + a.count, 0) ?? 0;
  const handoverRate = overview.data?.conversations ? Math.round((overview.data.handovers / overview.data.conversations) * 100) : 0;

  async function runExport(kind: 'csv' | 'pdf') {
    setExporting(kind);
    try {
      await download(`/analytics/exports/trends.${kind}`, `orbin-analytics-trends.${kind}`, query);
      toast.success(`${kind.toUpperCase()} export downloaded`);
    } catch (e) {
      toast.error('Export failed', errorMessage(e));
    } finally {
      setExporting(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Conversations, leads and bookings across your workspace."
        actions={
          <>
            <Button variant="secondary" onClick={() => runExport('csv')} loading={exporting === 'csv'} disabled={!enabled || exporting !== null}>
              <FileSpreadsheet className="size-4" /> Export CSV
            </Button>
            <Button variant="secondary" onClick={() => runExport('pdf')} loading={exporting === 'pdf'} disabled={!enabled || exporting !== null}>
              <FileDown className="size-4" /> Export PDF
            </Button>
          </>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Segmented<Preset>
          label="Date range"
          value={preset}
          onChange={(p) => {
            setPreset(p);
            setAnchor(Date.now());
          }}
          options={[
            { value: '7', label: 'Last 7 days' },
            { value: '30', label: 'Last 30 days' },
            { value: '90', label: 'Last 90 days' },
            { value: 'custom', label: 'Custom' },
          ]}
        />
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="From date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="w-40" />
            <span className="text-xs text-muted">to</span>
            <Input type="date" aria-label="To date" value={customTo} min={customFrom || undefined} max={dayInput(new Date())} onChange={(e) => setCustomTo(e.target.value)} className="w-40" />
          </div>
        )}
        {range.days && !range.error && <span className="text-xs text-muted">{range.days} days · times in UTC days</span>}
      </div>

      {range.error ? (
        <Notice tone="warning" title="Invalid date range">
          {range.error}
        </Notice>
      ) : (
        <>
          {overview.isError ? (
            <Card className="mb-6">
              <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
            </Card>
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label="Conversations" value={overview.data?.conversations ?? 0} icon={MessagesSquare} loading={overview.isLoading} />
              <Stat label="Human handovers" value={overview.data?.handovers ?? 0} hint={overview.data ? `${handoverRate}% of conversations` : undefined} icon={Headset} loading={overview.isLoading} />
              <Stat label="Leads" value={overview.data?.leads ?? 0} icon={Target} loading={overview.isLoading} />
              <Stat label="New customers" value={overview.data?.customers ?? 0} icon={Users} loading={overview.isLoading} />
              <Stat label="Appointments" value={apptTotal} hint="Booked in this period" icon={CalendarDays} loading={overview.isLoading} />
            </div>
          )}

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Daily trend" description="Records created per day" />
              <CardBody>
                {trends.isLoading ? <LoadingBlock rows={4} className="p-0" /> : trends.isError ? <ErrorState error={trends.error} onRetry={() => trends.refetch()} /> : <TrendChart data={trends.data ?? []} height={240} />}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Appointments by status" description={`${apptTotal} in this period`} />
              <CardBody>
                {overview.isLoading ? (
                  <LoadingBlock rows={3} className="p-0" />
                ) : !overview.data?.appointments.length ? (
                  <EmptyState icon={CalendarDays} title="No appointments" description="No bookings start within this range." className="py-6" />
                ) : (
                  <ul className="space-y-3.5">
                    {[...overview.data.appointments].sort((a, b) => b.count - a.count).map((s) => {
                      const pct = apptTotal ? Math.round((s.count / apptTotal) * 100) : 0;
                      return (
                        <li key={s.status}>
                          <div className="mb-1 flex items-center justify-between text-[13px]">
                            <span className="text-fg">{humanize(s.status)}</span>
                            <span className="text-muted tabular-nums">
                              {s.count} · {pct}%
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label={`${humanize(s.status)} ${pct}%`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: STATUS_COLORS[s.status] ?? '#64748b' }} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardBody>
            </Card>
          </div>

          <Card className="mt-6">
            <CardHeader title="Daily breakdown" description="Most recent day first" />
            {trends.isLoading ? (
              <LoadingBlock rows={5} />
            ) : trends.isError ? (
              <ErrorState error={trends.error} onRetry={() => trends.refetch()} />
            ) : rows.length === 0 ? (
              <EmptyState title="No data for this range" />
            ) : (
              <>
                <Table>
                  <THead>
                    <TH>Day</TH>
                    <TH className="text-right">Conversations</TH>
                    <TH className="text-right">Leads</TH>
                    <TH className="text-right">Appointments</TH>
                  </THead>
                  <tbody>
                    {page.items.map((d) => (
                      <TR key={d.day}>
                        <TD>{formatDate(d.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</TD>
                        <TD className="text-right tabular-nums">{d.conversations}</TD>
                        <TD className="text-right tabular-nums">{d.leads}</TD>
                        <TD className="text-right tabular-nums">{d.appointments}</TD>
                      </TR>
                    ))}
                    <tr className="border-t border-border bg-surface-2/60 font-medium">
                      <TD>Total</TD>
                      <TD className="text-right tabular-nums">{totals.conversations}</TD>
                      <TD className="text-right tabular-nums">{totals.leads}</TD>
                      <TD className="text-right tabular-nums">{totals.appointments}</TD>
                    </tr>
                  </tbody>
                </Table>
                <Pagination {...page} />
              </>
            )}
          </Card>
        </>
      )}
    </>
  );
}
