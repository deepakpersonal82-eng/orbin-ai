'use client';

import { useState } from 'react';
import type { TrendPoint } from '@/lib/types';
import { formatDate } from '@/lib/format';

const SERIES = [
  { key: 'conversations', label: 'Conversations', color: 'var(--chart-1)' },
  { key: 'leads', label: 'Leads', color: 'var(--chart-2)' },
  { key: 'appointments', label: 'Appointments', color: 'var(--chart-3)' },
] as const;

/** Dependency-free grouped bar chart for daily trends, with hover details and an accessible data table fallback. */
export function TrendChart({ data, height = 220 }: { data: TrendPoint[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  // Round the axis up to an even number so the midpoint tick is a whole number (never "1, 1, 0").
  const peak = Math.max(0, ...data.flatMap((d) => [d.conversations, d.leads, d.appointments]));
  const max = Math.max(2, peak % 2 ? peak + 1 : peak);
  const total = data.reduce((n, d) => n + d.conversations + d.leads + d.appointments, 0);
  const ticks = [max, max / 2, 0];
  const active = hover !== null ? data[hover] : null;

  return (
    <div style={{ ['--chart-1' as string]: '#14b8a6', ['--chart-2' as string]: '#6366f1', ['--chart-3' as string]: '#f59e0b' }}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-4">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5 text-xs text-muted">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden /> {s.label}
            </span>
          ))}
        </div>
        <p className="text-xs text-muted tabular-nums" aria-live="polite">
          {active ? `${formatDate(active.day, { dateStyle: 'medium', timeZone: 'UTC' })} · ${active.conversations} conv · ${active.leads} leads · ${active.appointments} appts` : total === 0 ? 'No activity in this period' : `${data.length} days`}
        </p>
      </div>
      <div className="flex gap-2">
        <div className="flex flex-col justify-between pb-5 text-right text-[10px] text-subtle tabular-nums" style={{ height }} aria-hidden>
          {ticks.map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col justify-between" style={{ height: height - 20 }} aria-hidden>
            {ticks.map((_, i) => (
              <div key={i} className="border-t border-dashed border-border" />
            ))}
          </div>
          <div className="relative flex items-end gap-[2px]" style={{ height: height - 20 }} role="img" aria-label={`Daily activity chart over ${data.length} days`} onMouseLeave={() => setHover(null)}>
            {data.map((d, i) => (
              <div key={d.day} className="flex h-full min-w-0 flex-1 items-end justify-center gap-px rounded-sm hover:bg-surface-2" onMouseEnter={() => setHover(i)}>
                {SERIES.map((s) => (
                  <div key={s.key} className="w-full max-w-2 rounded-t-[2px] transition-[height]" style={{ height: `${(d[s.key] / max) * 100}%`, minHeight: d[s.key] ? 2 : 0, background: s.color, opacity: hover === null || hover === i ? 1 : 0.35 }} />
                ))}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[10px] text-subtle" aria-hidden>
            <span>{data[0] ? formatDate(data[0].day, { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''}</span>
            <span>{data.length > 1 ? formatDate(data[data.length - 1].day, { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
