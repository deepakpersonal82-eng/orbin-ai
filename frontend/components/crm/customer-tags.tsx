'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Tag } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation } from '@/lib/queries';
import type { CustomerTag } from '@/lib/types';
import { ChipsInput } from '@/components/ai/inputs';
import { Badge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';

/** A customer's tags: shown as badges, editable with customers.manage. Existing workspace tags are suggested. */
export function CustomerTags({ customerId, tags }: { customerId: string; tags: string[] }) {
  const { can } = useAuth();
  const canManage = can('customers.manage');
  const [draft, setDraft] = useState<string[] | null>(null);
  const all = useQuery({ queryKey: qk.customerTags, queryFn: () => api<CustomerTag[]>('/customer-tags'), enabled: canManage && draft !== null });
  const save = useApiMutation<string[], { tags: string[] }>({
    mutationFn: (next) => api(`/customers/${customerId}/tags`, { method: 'PUT', body: { tags: next } }),
    invalidate: [qk.customer(customerId), qk.customers, qk.customerTags],
    success: 'Tags saved',
    onSuccess: () => setDraft(null),
  });

  if (draft === null)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Tag className="size-3.5 text-subtle" aria-hidden />
        {tags.length ? tags.map((t) => <Badge key={t}>{t}</Badge>) : <span className="text-[13px] text-subtle">No tags</span>}
        {canManage && (
          <Button variant="link" size="sm" className="text-xs" onClick={() => setDraft(tags)}>
            {tags.length ? 'Edit tags' : 'Add tags'}
          </Button>
        )}
      </div>
    );

  const suggestions = (all.data ?? []).map((t) => t.name).filter((n) => !draft.some((d) => d.toLowerCase() === n.toLowerCase()));
  return (
    <div className="space-y-2">
      <ChipsInput value={draft} onChange={setDraft} placeholder="Type a tag and press Enter" validate={(v) => (v.length > 80 ? 'At most 80 characters' : draft.length >= 20 ? 'At most 20 tags' : null)} />
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted">Existing:</span>
          {suggestions.slice(0, 12).map((n) => (
            <button key={n} type="button" className="rounded-full border border-border px-2 py-0.5 text-xs text-muted hover:border-border-strong hover:text-fg" onClick={() => setDraft([...draft, n])}>
              + {n}
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => save.mutate(draft)} loading={save.isPending}>
          Save tags
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
