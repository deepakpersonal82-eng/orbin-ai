'use client';

import { useState } from 'react';
import { Check, Copy, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';

/** Free-text chips (e.g. language codes, domains). `validate` returns an error message or null. */
export function ChipsInput({
  value,
  onChange,
  placeholder,
  validate,
  id,
  invalid,
  disabled,
  describedBy,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  validate?: (v: string) => string | null;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  describedBy?: string;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    const err = validate?.(v) ?? null;
    if (err) return setError(err);
    if (!value.includes(v)) onChange([...value, v]);
    setDraft('');
    setError(null);
  };
  return (
    <div>
      <div
        className={cn(
          'flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border bg-surface px-2 py-1.5 shadow-card focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20',
          invalid || error ? 'border-danger' : 'border-border',
          disabled && 'opacity-60',
        )}
      >
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-xs font-medium text-fg">
            {v}
            {!disabled && (
              <button type="button" onClick={() => onChange(value.filter((x) => x !== v))} className="text-subtle hover:text-fg" aria-label={`Remove ${v}`}>
                <X className="size-3" />
              </button>
            )}
          </span>
        ))}
        <input
          id={id}
          value={draft}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add();
            } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={add}
          placeholder={value.length ? '' : placeholder}
          className="min-w-24 flex-1 bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
        />
      </div>
      {error && (
        <p className="mt-1 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export type KeyValue = { key: string; value: string };

/** Editable list of key/value rows (credentials, provider config). */
export function KeyValueEditor({ rows, onChange, secret, keyPlaceholder = 'Key', valuePlaceholder = 'Value', addLabel = 'Add field' }: { rows: KeyValue[]; onChange: (r: KeyValue[]) => void; secret?: boolean; keyPlaceholder?: string; valuePlaceholder?: string; addLabel?: string }) {
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex gap-2">
          <Input aria-label={`${keyPlaceholder} ${i + 1}`} placeholder={keyPlaceholder} value={row.key} onChange={(e) => onChange(rows.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)))} className="w-2/5" />
          <Input
            aria-label={`${valuePlaceholder} ${i + 1}`}
            placeholder={valuePlaceholder}
            type={secret ? 'password' : 'text'}
            autoComplete="off"
            value={row.value}
            onChange={(e) => onChange(rows.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)))}
          />
          <Button variant="ghost" size="icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove row ${i + 1}`}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...rows, { key: '', value: '' }])}>
        <Plus className="size-3.5" /> {addLabel}
      </Button>
    </div>
  );
}

export function rowsToObject(rows: KeyValue[]) {
  return Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
}

export function objectToRows(obj: Record<string, unknown> | null | undefined): KeyValue[] {
  return Object.entries(obj ?? {}).map(([key, value]) => ({ key, value: typeof value === 'string' ? value : JSON.stringify(value) }));
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? 'Copied' : label}
    </Button>
  );
}
