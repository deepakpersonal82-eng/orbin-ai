'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { customerLabel, qk, useApiMutation, useCustomers, useLookups } from '@/lib/queries';
import { formatDate, initials, relativeTime } from '@/lib/format';
import type { Customer } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui/display';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Pagination, SearchInput, Table, TD, TH, THead, Toolbar, TR, usePagination } from '@/components/ui/table';

/** `tag:<name>` filters by a tag. */
type Filter = 'all' | 'assigned' | 'unassigned' | 'email' | 'phone' | `tag:${string}`;
type Sort = 'newest' | 'oldest' | 'name';

export default function CustomersPage() {
  return (
    <RequirePermission perm="customers.read.all">
      <CustomersList />
    </RequirePermission>
  );
}

function CustomersList() {
  const router = useRouter();
  const { can } = useAuth();
  const customers = useCustomers();
  const { userName } = useLookups();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [creating, setCreating] = useState(false);

  // Tags in use, taken from the loaded customers.
  const tagNames = useMemo(() => [...new Set((customers.data ?? []).flatMap((c) => c.tags ?? []))].sort((a, b) => a.localeCompare(b)), [customers.data]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (customers.data ?? []).filter((c) => {
      if (q && ![c.name, c.email, c.phone].some((v) => v?.toLowerCase().includes(q))) return false;
      if (filter === 'assigned') return Boolean(c.assigned_to);
      if (filter === 'unassigned') return !c.assigned_to;
      if (filter === 'email') return Boolean(c.email);
      if (filter === 'phone') return Boolean(c.phone);
      if (filter.startsWith('tag:')) return (c.tags ?? []).includes(filter.slice(4));
      return true;
    });
    return [...list].sort((a, b) => {
      if (sort === 'name') return customerLabel(a).localeCompare(customerLabel(b));
      const d = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      return sort === 'oldest' ? d : -d;
    });
  }, [customers.data, search, filter, sort]);
  const pager = usePagination(rows, 15);

  return (
    <>
      <PageHeader
        title="Customers"
        description="Everyone who has contacted your business or been added by your team."
        actions={
          can('customers.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Add customer
            </Button>
          )
        }
      />
      <Card>
        <Toolbar>
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              pager.setPage(1);
            }}
            placeholder="Search name, email or phone"
            className="w-full sm:w-72"
          />
          <Select aria-label="Filter customers" className="w-auto" value={filter} onChange={(e) => { setFilter(e.target.value as Filter); pager.setPage(1); }}>
            <option value="all">All customers</option>
            <option value="assigned">Assigned</option>
            <option value="unassigned">Unassigned</option>
            <option value="email">Has email</option>
            <option value="phone">Has phone</option>
            {tagNames.length > 0 && (
              <optgroup label="Tags">
                {tagNames.map((t) => (
                  <option key={t} value={`tag:${t}`}>
                    Tagged “{t}”
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
          <Select aria-label="Sort customers" className="w-auto" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="name">Name A–Z</option>
          </Select>
          <span className="ml-auto text-xs text-muted tabular-nums">{rows.length} customers</span>
        </Toolbar>
        {customers.isLoading ? (
          <LoadingBlock rows={6} />
        ) : customers.isError ? (
          <ErrorState error={customers.error} onRetry={() => customers.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Users}
            title={customers.data?.length ? 'No customers match your filters' : 'No customers yet'}
            description={customers.data?.length ? 'Try a different search or filter.' : 'Customers appear when your AI receptionist talks to them, or add one manually.'}
            action={
              !customers.data?.length && can('customers.manage') ? (
                <Button onClick={() => setCreating(true)}>
                  <Plus className="size-4" /> Add customer
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table>
              <THead>
                <TH>Name</TH>
                <TH>Email</TH>
                <TH>Phone</TH>
                <TH>Tags</TH>
                <TH>Assigned to</TH>
                <TH>Added</TH>
              </THead>
              <tbody>
                {pager.items.map((c) => (
                  <TR key={c.id} onClick={() => router.push(`/customers/${c.id}`)}>
                    <TD>
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary-soft-fg">{initials(customerLabel(c))}</span>
                        <span className="font-medium">{c.name || <span className="text-muted italic">Unnamed</span>}</span>
                      </div>
                    </TD>
                    <TD className="text-muted">{c.email || '—'}</TD>
                    <TD className="text-muted tabular-nums">{c.phone || '—'}</TD>
                    <TD>
                      <div className="flex max-w-48 flex-wrap gap-1">
                        {(c.tags ?? []).length ? (c.tags ?? []).map((t) => <Badge key={t}>{t}</Badge>) : <span className="text-subtle">—</span>}
                      </div>
                    </TD>
                    <TD className="text-muted">{userName(c.assigned_to)}</TD>
                    <TD className="text-muted" title={formatDate(c.created_at)}>
                      {relativeTime(c.created_at)}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination {...pager} />
          </>
        )}
      </Card>
      <CreateCustomerDialog open={creating} onClose={() => setCreating(false)} onCreated={(c) => router.push(`/customers/${c.id}`)} />
    </>
  );
}

const schema = z
  .object({
    name: z.string().trim().max(200),
    email: z.union([z.literal(''), z.string().trim().email('Enter a valid email')]),
    phone: z.string().trim().max(40),
  })
  .refine((v) => v.name || v.email || v.phone, { path: ['name'], message: 'Provide at least a name, email or phone' });

function CreateCustomerDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: Customer) => void }) {
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { name: '', email: '', phone: '' } });
  const create = useApiMutation({
    mutationFn: (v: z.infer<typeof schema>) =>
      api<Customer>('/customers', { method: 'POST', body: { name: v.name || undefined, email: v.email || undefined, phone: v.phone || undefined } }),
    invalidate: [qk.customers],
    success: 'Customer added',
    onSuccess: (c) => {
      reset();
      onClose();
      onCreated(c);
    },
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add customer"
      description="At least one of name, email or phone is required."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="create-customer" loading={create.isPending}>
            Add customer
          </Button>
        </>
      }
    >
      <form id="create-customer" className="space-y-4" noValidate onSubmit={handleSubmit((v) => create.mutate(v))}>
        <Field label="Full name" error={formState.errors.name?.message}>
          {(p) => <Input {...p} autoFocus {...register('name')} />}
        </Field>
        <Field label="Email" error={formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" {...register('email')} />}
        </Field>
        <Field label="Phone" error={formState.errors.phone?.message}>
          {(p) => <Input {...p} type="tel" placeholder="+91…" {...register('phone')} />}
        </Field>
      </form>
    </Dialog>
  );
}
