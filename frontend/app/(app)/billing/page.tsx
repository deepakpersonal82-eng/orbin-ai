'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, CreditCard, Receipt, RotateCcw } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation } from '@/lib/queries';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import { humanize } from '@/lib/api';
import type { Invoice, Plan, Subscription, UsageLimit, UsageRow } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, Progress, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Pagination, Table, TD, TH, THead, TR, usePagination } from '@/components/ui/table';
import { cn } from '@/components/ui/cn';

function planPrice(p: Pick<Plan, 'monthly_minor' | 'currency'>) {
  return p.monthly_minor === 0 ? 'Custom' : formatMoney(p.monthly_minor, p.currency);
}

export default function BillingPage() {
  return (
    <RequirePermission perm="billing.read">
      <Billing />
    </RequirePermission>
  );
}

function Billing() {
  const { can } = useAuth();
  const canManage = can('billing.manage');
  const subscription = useQuery({ queryKey: qk.subscription, queryFn: () => api<Subscription>('/subscription') });
  const plans = useQuery({ queryKey: qk.plans, queryFn: () => api<Plan[]>('/plans'), staleTime: 300_000 });
  const limits = useQuery({ queryKey: qk.limits, queryFn: () => api<UsageLimit[]>('/subscription/limits') });
  const usage = useQuery({ queryKey: qk.usage, queryFn: () => api<UsageRow[]>('/usage') });
  const invoices = useQuery({ queryKey: qk.invoices, queryFn: () => api<Invoice[]>('/invoices') });

  const [planTarget, setPlanTarget] = useState<Plan | null>(null);
  const [refundTarget, setRefundTarget] = useState<Invoice | null>(null);

  const changePlan = useApiMutation<string>({
    mutationFn: (planCode) => api('/subscription/plan', { method: 'POST', body: { planCode } }),
    invalidate: [qk.subscription, qk.limits, qk.invoices, qk.usage],
    success: 'Plan updated (simulated — no charge was made)',
    errorTitle: 'Could not change plan',
  });
  const refund = useApiMutation<string>({
    mutationFn: (id) => api(`/invoices/${id}/refund`, { method: 'POST' }),
    invalidate: [qk.invoices],
    success: 'Invoice refunded (simulated)',
    errorTitle: 'Refund failed',
  });

  const sub = subscription.data;
  const invoicePage = usePagination(invoices.data, 10);

  return (
    <>
      <PageHeader title="Billing" description="Your plan, usage against plan limits and invoices." />
      <Notice tone="warning" title="Billing is simulated" className="mb-6">
        The ORBIN backend records plans, subscriptions, invoices and refunds, but no payment provider is connected — nothing is charged or refunded for real.
      </Notice>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Current plan" />
          <CardBody>
            {subscription.isLoading ? (
              <LoadingBlock rows={2} className="p-0" />
            ) : subscription.isError ? (
              <ErrorState error={subscription.error} onRetry={() => subscription.refetch()} />
            ) : !sub ? (
              <EmptyState icon={CreditCard} title="No active plan" description={canManage ? 'Choose a plan below to activate your subscription.' : 'Ask a billing administrator to choose a plan.'} className="py-6" />
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-semibold text-fg">{sub.plan_name}</p>
                    <p className="text-sm text-muted">{planPrice(sub)}{sub.monthly_minor ? ' / month' : ''}</p>
                  </div>
                  <StatusBadge status={sub.status} />
                </div>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted">Plan code</dt>
                    <dd className="font-mono text-xs text-fg">{sub.plan_code}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Renews</dt>
                    <dd className="text-fg">{formatDate(sub.renews_at)}</dd>
                  </div>
                </dl>
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Usage this period" description={limits.data?.[0] ? `Since ${formatDate(limits.data[0].period_start)} (calendar month, UTC)` : 'Usage against your plan limits'} />
          <CardBody>
            {limits.isLoading ? (
              <LoadingBlock rows={2} className="p-0" />
            ) : limits.isError ? (
              <ErrorState error={limits.error} onRetry={() => limits.refetch()} />
            ) : !limits.data?.length ? (
              <EmptyState title="No plan limits" description="Limits appear once a plan is active." className="py-6" />
            ) : (
              <ul className="space-y-5">
                {limits.data.map((l) => {
                  const used = l.used;
                  const pct = l.limit_value ? (used / l.limit_value) * 100 : 0;
                  return (
                    <li key={l.metric}>
                      <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                        <span className="font-medium text-fg">{humanize(l.metric)}</span>
                        <span className="text-muted tabular-nums">
                          {used} / {l.limit_value}
                        </span>
                      </div>
                      <Progress value={pct} label={`${humanize(l.metric)} usage`} className={cn(pct >= 90 && '[&>div]:bg-danger')} />
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Plans" description={canManage ? 'Switch plans at any time. A simulated invoice is created for each change.' : 'You need billing.manage permission to change plans.'} />
        <CardBody>
          {plans.isLoading ? (
            <LoadingBlock rows={2} className="p-0" />
          ) : plans.isError ? (
            <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {plans.data?.map((p) => {
                const current = sub?.plan_code === p.code && sub?.status === 'active';
                return (
                  <div key={p.code} className={cn('flex flex-col rounded-xl border p-4', current ? 'border-primary bg-primary-soft/40' : 'border-border')}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-fg">{p.name}</p>
                      {current && <Badge tone="primary">Current</Badge>}
                    </div>
                    <p className="mt-2 text-2xl font-semibold tracking-tight text-fg tabular-nums">{planPrice(p)}</p>
                    <p className="text-xs text-muted">{p.monthly_minor ? 'per month' : 'contact sales'}</p>
                    <div className="mt-4 flex-1" />
                    {canManage && (
                      <Button variant={current ? 'secondary' : 'primary'} size="sm" disabled={current} onClick={() => setPlanTarget(p)}>
                        {current ? (
                          <>
                            <Check className="size-3.5" /> Active
                          </>
                        ) : sub ? (
                          'Switch to this plan'
                        ) : (
                          'Choose plan'
                        )}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardBody>
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Invoices" />
          {invoices.isLoading ? (
            <LoadingBlock rows={3} />
          ) : invoices.isError ? (
            <ErrorState error={invoices.error} onRetry={() => invoices.refetch()} />
          ) : !invoices.data?.length ? (
            <EmptyState icon={Receipt} title="No invoices yet" description="Invoices are created when a plan is chosen or changed." />
          ) : (
            <>
              <Table>
                <THead>
                  <TH>Date</TH>
                  <TH>Amount</TH>
                  <TH>Status</TH>
                  <TH>Refund</TH>
                  {canManage && <TH className="text-right">Actions</TH>}
                </THead>
                <tbody>
                  {invoicePage.items.map((inv) => (
                    <TR key={inv.id}>
                      <TD className="whitespace-nowrap">{formatDateTime(inv.created_at)}</TD>
                      <TD className="tabular-nums">{formatMoney(inv.amount_minor, inv.currency)}</TD>
                      <TD>
                        <StatusBadge status={inv.status} />
                      </TD>
                      <TD className="text-muted">{inv.refunded_at ? `${formatMoney(inv.refund_amount_minor, inv.currency)} on ${formatDate(inv.refunded_at)}` : '—'}</TD>
                      {canManage && (
                        <TD className="text-right">
                          {inv.status !== 'refunded' && (
                            <Button variant="outline-danger" size="sm" onClick={() => setRefundTarget(inv)}>
                              <RotateCcw className="size-3.5" /> Refund
                            </Button>
                          )}
                        </TD>
                      )}
                    </TR>
                  ))}
                </tbody>
              </Table>
              <Pagination {...invoicePage} />
            </>
          )}
        </Card>

        <Card>
          <CardHeader title="Usage events" description="All-time totals by event type" />
          {usage.isLoading ? (
            <LoadingBlock rows={3} />
          ) : usage.isError ? (
            <ErrorState error={usage.error} onRetry={() => usage.refetch()} />
          ) : !usage.data?.length ? (
            <EmptyState title="No usage recorded" description="AI test runs and other metered actions appear here." />
          ) : (
            <Table>
              <THead>
                <TH>Event</TH>
                <TH className="text-right">Quantity</TH>
                <TH className="text-right">Last</TH>
              </THead>
              <tbody>
                {usage.data.map((u) => (
                  <TR key={u.event_type}>
                    <TD>{humanize(u.event_type)}</TD>
                    <TD className="text-right tabular-nums">{u.quantity}</TD>
                    <TD className="text-right whitespace-nowrap text-muted">{formatDate(u.last_event_at)}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={Boolean(planTarget)}
        onClose={() => setPlanTarget(null)}
        tone="primary"
        title={`Switch to ${planTarget?.name ?? ''}?`}
        confirmLabel="Change plan"
        description={
          <>
            Your subscription will change to <strong className="text-fg">{planTarget?.name}</strong> ({planTarget ? planPrice(planTarget) : ''}
            {planTarget?.monthly_minor ? '/month' : ''}) and renew in 30 days. A simulated invoice will be recorded.
          </>
        }
        onConfirm={() => (planTarget ? changePlan.mutateAsync(planTarget.code) : undefined)}
      />
      <ConfirmDialog
        open={Boolean(refundTarget)}
        onClose={() => setRefundTarget(null)}
        title="Refund this invoice?"
        confirmLabel="Refund"
        description={refundTarget ? `The full amount of ${formatMoney(refundTarget.amount_minor, refundTarget.currency)} will be marked as refunded. This cannot be undone.` : ''}
        onConfirm={() => (refundTarget ? refund.mutateAsync(refundTarget.id) : undefined)}
      />
    </>
  );
}
