'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { cn } from './cn';
import { Input } from './form';
import { Button } from './button';

export function Table({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('w-full overflow-x-auto scrollbar-thin', className)}>
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  );
}

export function THead({ children }: { children: React.ReactNode }) {
  return (
    <thead>
      <tr className="border-b border-border bg-surface-2/60">{children}</tr>
    </thead>
  );
}

export function TH({ className, children, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th scope="col" className={cn('h-10 px-4 text-xs font-medium whitespace-nowrap text-muted first:pl-5 last:pr-5', className)} {...props}>
      {children}
    </th>
  );
}

export function TR({ className, onClick, children }: { className?: string; onClick?: () => void; children: React.ReactNode }) {
  return (
    <tr
      onClick={onClick}
      onKeyDown={onClick ? (e) => (e.key === 'Enter' ? onClick() : undefined) : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={cn('border-b border-border last:border-0 transition-colors', onClick && 'cursor-pointer hover:bg-surface-2/70 focus-visible:bg-surface-2', className)}
    >
      {children}
    </tr>
  );
}

export function TD({ className, children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={cn('px-4 py-3 align-middle text-fg first:pl-5 last:pr-5', className)} {...props}>
      {children}
    </td>
  );
}

/** Client-side pagination over an already-loaded list (backend list endpoints return bounded arrays). */
export function usePagination<T>(items: T[] | undefined, pageSize = 10) {
  const [page, setPage] = useState(1);
  const total = items?.length ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const slice = useMemo(() => (items ?? []).slice((current - 1) * pageSize, current * pageSize), [items, current, pageSize]);
  return { page: current, pages, total, pageSize, items: slice, setPage };
}

export function Pagination({ page, pages, total, pageSize, setPage, className }: { page: number; pages: number; total: number; pageSize: number; setPage: (p: number) => void; className?: string }) {
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <nav className={cn('flex items-center justify-between gap-3 border-t border-border px-5 py-3', className)} aria-label="Pagination">
      <p className="text-xs text-muted tabular-nums">
        {from}–{to} of {total}
      </p>
      <div className="flex items-center gap-1">
        <Button variant="secondary" size="icon-sm" onClick={() => setPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="px-2 text-xs text-muted tabular-nums">
          {page} / {pages}
        </span>
        <Button variant="secondary" size="icon-sm" onClick={() => setPage(page + 1)} disabled={page >= pages} aria-label="Next page">
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </nav>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className, label = 'Search' }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; label?: string }) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
      <Input type="search" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-8" />
    </div>
  );
}

/** Toolbar row above a table (search + filters + actions). */
export function Toolbar({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap items-center gap-2 border-b border-border px-5 py-3 [&_select]:w-auto [&_select]:min-w-36', className)}>{children}</div>;
}
