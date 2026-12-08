'use client';

import { useId, useRef } from 'react';
import { cn } from './cn';

export type TabItem<T extends string> = { value: T; label: React.ReactNode; count?: number; hidden?: boolean };

/** Accessible tab list (arrow-key navigation). Render the active panel yourself based on `value`. */
export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: TabItem<T>[]; value: T; onChange: (v: T) => void; className?: string }) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const visible = tabs.filter((t) => !t.hidden);
  return (
    <div role="tablist" aria-orientation="horizontal" className={cn('flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border scrollbar-thin', className)}>
      {visible.map((tab, i) => {
        const active = tab.value === value;
        return (
          <button
            key={tab.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={`${id}-${tab.value}`}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.value)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + visible.length) % visible.length;
              refs.current[next]?.focus();
              onChange(visible[next].value);
            }}
            className={cn(
              '-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
              active ? 'border-primary text-fg' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {tab.label}
            {tab.count !== undefined && <span className="rounded-full bg-surface-2 px-1.5 text-[11px] text-muted tabular-nums">{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Compact segmented control for filters. */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: React.ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap',
            o.value === value ? 'bg-surface text-fg shadow-card' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
