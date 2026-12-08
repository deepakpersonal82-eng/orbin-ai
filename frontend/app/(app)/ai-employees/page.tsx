'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Bot, ChevronRight, Globe, Plus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { optionLabel, qk, useAiEmployees, useApiMutation, useOptions } from '@/lib/queries';
import { formatDate } from '@/lib/format';
import type { AiEmployee } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select } from '@/components/ui/form';


const STATUS_HINT: Record<string, string> = {
  not_configured: 'Needs configuration',
  ready_for_testing: 'Published — ready to test',
  active: 'Live and answering customers',
  paused: 'Paused — not answering',
  inactive: 'Inactive',
};

export default function AiEmployeesPage() {
  return (
    <RequirePermission perm="ai.read">
      <AiEmployeesList />
    </RequirePermission>
  );
}

function AiEmployeesList() {
  const { can } = useAuth();
  const list = useAiEmployees();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        title="AI employees"
        description="Configure, test and publish the assistants that answer your customers."
        actions={
          can('ai.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New AI employee
            </Button>
          )
        }
      />

      {list.isLoading ? (
        <Card>
          <LoadingBlock rows={3} />
        </Card>
      ) : list.isError ? (
        <Card>
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        </Card>
      ) : !list.data?.length ? (
        <Card>
          <EmptyState
            icon={Bot}
            title="No AI employees yet"
            description="Create an AI receptionist to start answering customer questions and taking bookings."
            action={can('ai.manage') && <Button onClick={() => setCreating(true)}>Create AI employee</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.data.map((e) => (
            <EmployeeCard key={e.id} employee={e} />
          ))}
        </div>
      )}

      <CreateDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function EmployeeCard({ employee: e }: { employee: AiEmployee }) {
  const { options } = useOptions();
  return (
    <Link href={`/ai-employees/${e.id}`} className="group block rounded-xl focus-visible:outline-offset-4">
      <Card className="h-full p-5 transition-colors group-hover:border-border-strong">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-soft-fg">
              <Bot className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium text-fg">{e.name}</p>
              <p className="text-xs text-muted">{optionLabel(options?.aiEmployeeTypes, e.type)}</p>
            </div>
          </div>
          <ChevronRight className="size-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatusBadge status={e.status} />
          {e.public_chat_enabled && (
            <Badge tone="info">
              <Globe className="size-3" /> Website chat
            </Badge>
          )}
        </div>
        <p className="mt-3 text-xs text-muted">
          {STATUS_HINT[e.status] ?? 'Status unknown'} · Created {formatDate(e.created_at)}
        </p>
      </Card>
    </Link>
  );
}

const createSchema = z.object({ name: z.string().trim().min(1, 'Name is required').max(120, 'At most 120 characters'), type: z.string().min(1) });

function CreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { options } = useOptions();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof createSchema>>({ resolver: zodResolver(createSchema), defaultValues: { name: '', type: 'receptionist' } });
  const create = useApiMutation({
    mutationFn: (v: z.infer<typeof createSchema>) => api<AiEmployee>('/ai-employees', { method: 'POST', body: v }),
    invalidate: [qk.aiEmployees, qk.onboarding],
    success: 'AI employee created',
    onSuccess: (data) => {
      close();
      router.push(`/ai-employees/${data.id}`);
    },
  });
  const close = () => {
    form.reset();
    setError(null);
    create.reset();
    onClose();
  };

  const err = create.error;
  const limitReached = err instanceof ApiError && err.code === 'AI_EMPLOYEE_LIMIT_EXCEEDED';
  const limit = limitReached ? (err.details as { limit?: number } | undefined)?.limit : undefined;

  return (
    <Dialog
      open={open}
      onClose={close}
      title="New AI employee"
      description="It starts unconfigured. You'll set its persona and instructions next."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="create-ai" loading={create.isPending}>
            Create
          </Button>
        </>
      }
    >
      <form
        id="create-ai"
        className="space-y-4"
        noValidate
        onSubmit={form.handleSubmit((v) => {
          setError(null);
          create.mutate(v);
        })}
      >
        {limitReached ? (
          <Notice tone="warning" title="Plan limit reached">
            Your plan allows {limit ?? 'a limited number of'} AI employee{limit === 1 ? '' : 's'}.{' '}
            <Link href="/billing" className="font-medium underline">
              Upgrade your plan
            </Link>{' '}
            to add more.
          </Notice>
        ) : err instanceof ApiError && err.code === 'AI_EMPLOYEE_TYPE_UNAVAILABLE' ? (
          <FormError message="This AI employee type is not available for your workspace." />
        ) : (
          <FormError message={error} />
        )}
        <Field label="Name" error={form.formState.errors.name?.message} required>
          {(p) => <Input {...p} placeholder="e.g. Front desk assistant" {...form.register('name')} />}
        </Field>
        <Field label="Type" >
          {(p) => (
            <Select {...p} {...form.register('type')}>
              {(options?.aiEmployeeTypes ?? []).map((t) => (
                <option key={t.value} value={t.value} title={t.description}>
                  {t.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </form>
    </Dialog>
  );
}
