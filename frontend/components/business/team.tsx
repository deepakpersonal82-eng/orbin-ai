'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { CalendarClock, Copy, Mail, Plus, UserPlus, UsersRound } from 'lucide-react';
import { api, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation, useOptions, useStaff } from '@/lib/queries';
import { formatDateTime, fromLocalInput, hhmm, initials, WEEKDAYS } from '@/lib/format';
import type { Invitation, StaffAvailability, StaffMember, StaffTimeOff } from '@/lib/types';
import { Badge, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader } from '@/components/ui/display';
import { Field, FormError, Input, Select, Switch } from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Pagination, SearchInput, Table, TD, TH, THead, TR, Toolbar, usePagination } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';

export function TeamView() {
  const { can } = useAuth();
  const staff = useStaff();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [selected, setSelected] = useState<StaffMember | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (staff.data ?? []).filter((s) => !q || [s.display_name, s.email, s.designation].some((v) => (v ?? '').toLowerCase().includes(q)));
  }, [staff.data, search]);
  const pager = usePagination(filtered, 10);

  return (
    <>
      <PageHeader
        title="Team"
        description="Staff who deliver services and the people who can sign in to this workspace."
        actions={
          <>
            {can('staff.invite') && (
              <Button variant="secondary" onClick={() => setInviting(true)}>
                <Mail className="size-4" /> Invite member
              </Button>
            )}
            {can('staff.manage') && (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" /> Add staff profile
              </Button>
            )}
          </>
        }
      />
      <Card>
        <CardHeader title="Staff" description="Select a staff member to manage their weekly availability and time off." />
        {staff.isLoading ? (
          <LoadingBlock />
        ) : staff.isError ? (
          <ErrorState error={staff.error} onRetry={() => staff.refetch()} />
        ) : (staff.data ?? []).length === 0 ? (
          <EmptyState icon={UsersRound} title="No staff yet" description="Add staff profiles for people who deliver services, or invite teammates to sign in." />
        ) : (
          <>
            <Toolbar>
              <SearchInput value={search} onChange={setSearch} placeholder="Search by name, email or role…" className="w-full sm:w-80" />
            </Toolbar>
            {filtered.length === 0 ? (
              <EmptyState title="No matching staff" />
            ) : (
              <Table>
                <THead>
                  <TH>Name</TH>
                  <TH>Designation</TH>
                  <TH>Sign-in account</TH>
                  <TH className="text-right">Schedule</TH>
                </THead>
                <tbody>
                  {pager.items.map((s) => (
                    <TR key={s.id} onClick={() => setSelected(s)}>
                      <TD>
                        <div className="flex items-center gap-3">
                          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-soft-fg">{initials(s.display_name)}</span>
                          <span className="font-medium">{s.display_name}</span>
                        </div>
                      </TD>
                      <TD className="text-muted">{s.designation ? humanize(s.designation) : '—'}</TD>
                      <TD>{s.email ? <span className="text-[13px]">{s.email}</span> : <Badge>No login</Badge>}</TD>
                      <TD className="text-right">
                        <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); setSelected(s); }}>
                          <CalendarClock className="size-4" /> Manage
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            )}
            <Pagination {...pager} />
          </>
        )}
      </Card>
      <Notice className="mt-4">
        Staff profiles cannot be renamed or deactivated from the dashboard — the backend has no update or delete endpoint for staff.
      </Notice>

      <CreateStaffDialog open={creating} onClose={() => setCreating(false)} />
      <InviteDialog open={inviting} onClose={() => setInviting(false)} />
      <StaffDrawer staff={selected} onClose={() => setSelected(null)} />
    </>
  );
}

/* ---------------- Create staff profile ---------------- */

const staffSchema = z.object({
  displayName: z.string().trim().min(1, 'Name is required').max(120),
  designation: z.string().trim().max(80),
});

function CreateStaffDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const form = useForm<z.infer<typeof staffSchema>>({ resolver: zodResolver(staffSchema), defaultValues: { displayName: '', designation: '' } });
  const create = useApiMutation<z.infer<typeof staffSchema>, StaffMember>({
    mutationFn: (v) => api<StaffMember>('/staff', { method: 'POST', body: { displayName: v.displayName, ...(v.designation ? { designation: v.designation } : {}) } }),
    invalidate: [qk.staff],
    success: 'Staff profile created',
    onSuccess: () => {
      form.reset();
      onClose();
    },
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add staff profile"
      description="A bookable person (e.g. a stylist or doctor). They do not get a sign-in account — use Invite for that."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="staff-form" loading={create.isPending}>Create profile</Button>
        </>
      }
    >
      <form id="staff-form" onSubmit={form.handleSubmit((v) => create.mutate(v))} className="space-y-4" noValidate>
        <Field label="Display name" error={form.formState.errors.displayName?.message} required>
          {(p) => <Input {...p} {...form.register('displayName')} />}
        </Field>
        <Field label="Designation" error={form.formState.errors.designation?.message} hint="Defaults to “staff”.">
          {(p) => <Input {...p} placeholder="Dentist, Stylist, Therapist…" {...form.register('designation')} />}
        </Field>
      </form>
    </Dialog>
  );
}

/* ---------------- Invite ---------------- */

const inviteSchema = z.object({ email: z.string().trim().email('Enter a valid email'), role: z.string().min(1, 'Choose a role') });

function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { can } = useAuth();
  const { options } = useOptions();
  const toast = useToast();
  const [result, setResult] = useState<Invitation | null>(null);
  const form = useForm<z.infer<typeof inviteSchema>>({ resolver: zodResolver(inviteSchema), defaultValues: { email: '', role: '' } });
  const invite = useApiMutation<z.infer<typeof inviteSchema>, Invitation>({
    mutationFn: (v) => api<Invitation>('/staff/invitations', { method: 'POST', body: v }),
    invalidate: [qk.staff],
    success: (r) => `Invitation sent to ${r.email}`,
    onSuccess: (r) => setResult(r),
  });
  const close = () => {
    setResult(null);
    form.reset({ email: '', role: 'staff' });
    onClose();
  };
  const link = result?.invitationToken && typeof window !== 'undefined' ? `${window.location.origin}/accept-invitation?token=${encodeURIComponent(result.invitationToken)}` : null;

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Invite a team member"
      description="They receive an email with a link to join this workspace. Invitations expire after 7 days."
      footer={
        result ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>Cancel</Button>
            <Button type="submit" form="invite-form" loading={invite.isPending}>
              <UserPlus className="size-4" /> Send invitation
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <Notice tone="success" title="Invitation created">
            {result.email} was invited as {humanize(result.role_code)}. Expires {formatDateTime(result.expires_at)}.
          </Notice>
          {link && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted">Development mode: the backend returned the invitation link directly.</p>
              <div className="flex gap-2">
                <Input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.currentTarget.select()} />
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Copy invitation link"
                  onClick={async () => {
                    await navigator.clipboard.writeText(link);
                    toast.success('Link copied');
                  }}
                >
                  <Copy className="size-4" />
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <form id="invite-form" onSubmit={form.handleSubmit((v) => invite.mutate(v))} className="space-y-4" noValidate>
          <Field label="Email" error={form.formState.errors.email?.message} required>
            {(p) => <Input {...p} type="email" {...form.register('email')} />}
          </Field>
          <Field label="Role" error={form.formState.errors.role?.message} hint={!can('tenant.manage') ? 'Only workspace administrators can invite administrators.' : undefined}>
            {(p) => (
              <Select {...p} {...form.register('role')}>
                <option value="">Choose a role…</option>
                {(options?.inviteRoles ?? [])
                  .filter((r) => !r.adminOnly || can('tenant.manage'))
                  .map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                      {r.description ? ` — ${r.description}` : ''}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        </form>
      )}
    </Dialog>
  );
}

/* ---------------- Staff drawer: availability + time off ---------------- */

type AvailRow = { weekday: number; on: boolean; start: string; end: string };

function StaffDrawer({ staff, onClose }: { staff: StaffMember | null; onClose: () => void }) {
  return (
    <Dialog side open={Boolean(staff)} onClose={onClose} title={staff?.display_name ?? ''} description={staff ? [staff.designation && humanize(staff.designation), staff.email].filter(Boolean).join(' · ') || 'Staff profile' : undefined}>
      {staff && (
        <div className="space-y-8">
          <AvailabilityEditor staffId={staff.id} />
          <TimeOffSection staffId={staff.id} />
        </div>
      )}
    </Dialog>
  );
}

function AvailabilityEditor({ staffId }: { staffId: string }) {
  const { can } = useAuth();
  const canManage = can('staff.manage');
  const availability = useQuery({ queryKey: qk.staffAvailability(staffId), queryFn: () => api<StaffAvailability[]>(`/staff/${staffId}/availability`) });
  const [rows, setRows] = useState<AvailRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!availability.data) return;
    setRows(
      WEEKDAYS.map((_, i) => {
        const a = availability.data.find((x) => Number(x.weekday) === i);
        return a ? { weekday: i, on: true, start: hhmm(a.start_time), end: hhmm(a.end_time) } : { weekday: i, on: false, start: '09:00', end: '17:00' };
      }),
    );
  }, [availability.data]);

  const save = useApiMutation<AvailRow[]>({
    mutationFn: (r) => api(`/staff/${staffId}/availability`, { method: 'PUT', body: { hours: r.filter((d) => d.on).map((d) => ({ weekday: d.weekday, startTime: d.start, endTime: d.end })) } }),
    invalidate: [qk.staffAvailability(staffId)],
    success: 'Availability saved',
  });
  const update = (i: number, patch: Partial<AvailRow>) => setRows((all) => all.map((r) => (r.weekday === i ? { ...r, ...patch } : r)));
  const submit = () => {
    const bad = rows.find((r) => r.on && (!r.start || !r.end || r.end <= r.start));
    if (bad) return setError(`${WEEKDAYS[bad.weekday]}: end time must be after start time.`);
    setError(null);
    save.mutate(rows);
  };

  return (
    <section>
      <h3 className="text-sm font-semibold">Weekly availability</h3>
      <p className="mt-0.5 mb-3 text-xs text-muted">
        With no days selected this person follows your business hours. Once any day is set, they are only bookable on the days listed (within business hours).
      </p>
      {availability.isLoading ? (
        <LoadingBlock rows={4} className="p-0" />
      ) : availability.isError ? (
        <ErrorState error={availability.error} onRetry={() => availability.refetch()} />
      ) : (
        <div className="space-y-3">
          {availability.data?.length === 0 && <Notice>No custom schedule — currently follows business hours.</Notice>}
          <FormError message={error} />
          <ul className="divide-y divide-border rounded-lg border border-border">
            {rows.map((r) => (
              <li key={r.weekday} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <Switch checked={r.on} onChange={(v) => update(r.weekday, { on: v })} disabled={!canManage} id={`avail-${staffId}-${r.weekday}`} />
                <label htmlFor={`avail-${staffId}-${r.weekday}`} className="w-24 text-sm">{WEEKDAYS[r.weekday]}</label>
                {r.on ? (
                  <div className="flex items-center gap-2">
                    <Input type="time" className="w-28" aria-label={`${WEEKDAYS[r.weekday]} start`} value={r.start} disabled={!canManage} onChange={(e) => update(r.weekday, { start: e.target.value })} />
                    <span className="text-muted">–</span>
                    <Input type="time" className="w-28" aria-label={`${WEEKDAYS[r.weekday]} end`} value={r.end} disabled={!canManage} onChange={(e) => update(r.weekday, { end: e.target.value })} />
                  </div>
                ) : (
                  <span className="text-xs text-muted">Unavailable</span>
                )}
              </li>
            ))}
          </ul>
          {canManage && (
            <Button onClick={submit} loading={save.isPending} size="sm">
              Save availability
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

const timeOffSchema = z
  .object({ startsAt: z.string().min(1, 'Start is required'), endsAt: z.string().min(1, 'End is required'), reason: z.string().trim().max(500) })
  .refine((v) => !v.startsAt || !v.endsAt || new Date(v.endsAt) > new Date(v.startsAt), { path: ['endsAt'], message: 'End must be after start' });

function TimeOffSection({ staffId }: { staffId: string }) {
  const { can } = useAuth();
  const timeOff = useQuery({ queryKey: qk.staffTimeOff(staffId), queryFn: () => api<StaffTimeOff[]>(`/staff/${staffId}/time-off`) });
  const form = useForm<z.infer<typeof timeOffSchema>>({ resolver: zodResolver(timeOffSchema), defaultValues: { startsAt: '', endsAt: '', reason: '' } });
  const add = useApiMutation<z.infer<typeof timeOffSchema>, StaffTimeOff>({
    mutationFn: (v) => api<StaffTimeOff>(`/staff/${staffId}/time-off`, { method: 'POST', body: { startsAt: fromLocalInput(v.startsAt), endsAt: fromLocalInput(v.endsAt), ...(v.reason ? { reason: v.reason } : {}) } }),
    invalidate: [qk.staffTimeOff(staffId)],
    success: 'Time off added',
    onSuccess: () => form.reset({ startsAt: '', endsAt: '', reason: '' }),
  });
  const now = Date.now();

  return (
    <section>
      <h3 className="text-sm font-semibold">Time off</h3>
      <p className="mt-0.5 mb-3 text-xs text-muted">No slots are offered for this person during time off. Entries cannot be removed (no backend endpoint).</p>
      {can('staff.manage') && (
        <form onSubmit={form.handleSubmit((v) => add.mutate(v))} className="mb-4 grid gap-3 rounded-lg border border-border bg-surface-2/40 p-3 sm:grid-cols-2" noValidate>
          <Field label="Starts" error={form.formState.errors.startsAt?.message}>
            {(p) => <Input {...p} type="datetime-local" {...form.register('startsAt')} />}
          </Field>
          <Field label="Ends" error={form.formState.errors.endsAt?.message}>
            {(p) => <Input {...p} type="datetime-local" {...form.register('endsAt')} />}
          </Field>
          <Field label="Reason" error={form.formState.errors.reason?.message} className="sm:col-span-2">
            {(p) => <Input {...p} placeholder="Vacation, training…" {...form.register('reason')} />}
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" loading={add.isPending}>
              <Plus className="size-4" /> Add time off
            </Button>
          </div>
        </form>
      )}
      {timeOff.isLoading ? (
        <LoadingBlock rows={2} className="p-0" />
      ) : timeOff.isError ? (
        <ErrorState error={timeOff.error} onRetry={() => timeOff.refetch()} />
      ) : (timeOff.data ?? []).length === 0 ? (
        <p className="text-[13px] text-muted">No time off scheduled.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {(timeOff.data ?? []).map((t) => (
            <li key={t.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-[13px] font-medium">
                  {formatDateTime(t.starts_at)} → {formatDateTime(t.ends_at)}
                </p>
                {t.reason && <p className="truncate text-xs text-muted">{t.reason}</p>}
              </div>
              {new Date(t.ends_at).getTime() < now ? <Badge>Past</Badge> : new Date(t.starts_at).getTime() <= now ? <Badge tone="warning">Now</Badge> : <Badge tone="primary">Upcoming</Badge>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
