'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import { qk, useApiMutation } from '@/lib/queries';
import type { TenantStarterKit } from '@/lib/types';
import { Card, CardBody, CardHeader, ErrorState, LoadingBlock } from '@/components/ui/display';
import { Checkbox } from '@/components/ui/form';
import { Button } from '@/components/ui/button';

type Picked = { services: Set<string>; faqs: Set<string>; policies: Set<string> };
type Group = keyof Picked;

const STARTER_KIT_KEY = ['tenant', 'starter-kit'] as const;

/**
 * Suggested services, FAQs and policies for the business's category (set by the ORBIN team per business type).
 * Items the business already has are shown as added; the rest can be added in one step.
 */
export function StarterKitCard() {
  const { can } = useAuth();
  const kit = useQuery({ queryKey: STARTER_KIT_KEY, queryFn: () => api<TenantStarterKit>('/tenant/starter-kit'), enabled: can('tenant.read') });
  const canServices = can('tenant.manage', 'services.manage');
  const canKnowledge = can('tenant.manage', 'knowledge.manage');
  // null = "not touched yet": everything not yet added (and allowed) is selected by default.
  const [picked, setPicked] = useState<Picked | null>(null);

  const defaults = useMemo<Picked>(() => {
    const d = kit.data;
    return {
      services: new Set(canServices ? (d?.services ?? []).filter((s) => !s.added).map((s) => s.name) : []),
      faqs: new Set(canKnowledge ? (d?.faqs ?? []).filter((f) => !f.added).map((f) => f.question) : []),
      policies: new Set(canKnowledge ? (d?.policies ?? []).filter((p) => !p.added).map((p) => p.type) : []),
    };
  }, [kit.data, canServices, canKnowledge]);
  const sel = picked ?? defaults;
  const count = sel.services.size + sel.faqs.size + sel.policies.size;

  const apply = useApiMutation<void, { added: { services: number; faqs: number; policies: number } }>({
    mutationFn: () =>
      api('/tenant/starter-kit/apply', { method: 'POST', body: { services: [...sel.services], faqs: [...sel.faqs], policies: [...sel.policies] } }),
    invalidate: [STARTER_KIT_KEY, qk.services, qk.faqs, qk.policies, qk.onboarding],
    success: (r) => `Added ${r.added.services} services, ${r.added.faqs} FAQs and ${r.added.policies} policies`,
    errorTitle: 'Could not add suggestions',
    onSuccess: () => setPicked(null),
  });

  if (!can('tenant.read')) return null;
  if (kit.isLoading) return <Card><LoadingBlock rows={4} /></Card>;
  if (kit.isError) return <Card><ErrorState error={kit.error} onRetry={() => kit.refetch()} /></Card>;
  const d = kit.data!;
  const total = d.services.length + d.faqs.length + d.policies.length;
  if (!total) return null;
  const remaining = d.services.filter((s) => !s.added).length + d.faqs.filter((f) => !f.added).length + d.policies.filter((p) => !p.added).length;

  const toggle = (group: Group, key: string, on: boolean) => {
    const next: Picked = { services: new Set(sel.services), faqs: new Set(sel.faqs), policies: new Set(sel.policies) };
    if (on) next[group].add(key);
    else next[group].delete(key);
    setPicked(next);
  };
  const row = (group: Group, key: string, added: boolean, allowed: boolean, label: React.ReactNode) =>
    added ? (
      <li key={key} className="flex items-start gap-2 py-1.5 text-sm text-muted">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
        <span className="min-w-0">{label} <span className="text-xs text-subtle">· added</span></span>
      </li>
    ) : (
      <li key={key} className="py-1.5">
        <Checkbox label={label} checked={sel[group].has(key)} disabled={!allowed || apply.isPending} onChange={(e) => toggle(group, key, e.target.checked)} />
      </li>
    );

  return (
    <Card className="self-start">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" /> Suggested for {d.categoryLabel ?? 'your business'}
          </span>
        }
        description={remaining ? 'Common services, FAQs and policies for businesses like yours. Add them, then adjust prices and text to match yours.' : 'You have added every suggestion for your business type.'}
      />
      <CardBody className="space-y-4">
        {d.services.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-subtle">Services</p>
            <ul>
              {d.services.map((s) =>
                row('services', s.name, s.added, canServices, (
                  <>
                    <span className="font-medium text-fg">{s.name}</span>{' '}
                    <span className="text-xs text-muted">
                      · {s.durationMin} min · {s.priceMinor ? formatMoney(s.priceMinor, s.currency) : 'Free'}
                    </span>
                  </>
                )),
              )}
            </ul>
          </div>
        )}
        {d.faqs.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-subtle">FAQs</p>
            <ul>{d.faqs.map((f) => row('faqs', f.question, f.added, canKnowledge, <span className="text-fg">{f.question}</span>))}</ul>
          </div>
        )}
        {d.policies.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-subtle">Policies</p>
            <ul>{d.policies.map((p) => row('policies', p.type, p.added, canKnowledge, <span className="text-fg">{p.type.replace(/_/g, ' ')}</span>))}</ul>
          </div>
        )}
        {remaining > 0 && (
          <div className="flex items-center gap-3 border-t border-border pt-4">
            <Button onClick={() => apply.mutate()} loading={apply.isPending} disabled={count === 0}>
              Add {count} selected
            </Button>
            {!canServices && !canKnowledge && <span className="text-xs text-muted">You need permission to manage services or knowledge.</span>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
