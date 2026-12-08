'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { api, errorMessage, tokens, type TokenPair } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation } from '@/lib/queries';
import { formatDateTime, relativeTime, shortId } from '@/lib/format';
import type { Session } from '@/lib/types';
import { strongPassword } from '@/components/auth-forms';
import { useTheme, type ThemePreference } from '@/components/theme';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Tabs } from '@/components/ui/tabs';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';

type Tab = 'profile' | 'security' | 'sessions' | 'appearance' | 'workspace';
const TABS: Tab[] = ['profile', 'security', 'sessions', 'appearance', 'workspace'];

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const params = useSearchParams();
  const router = useRouter();
  const initial = params.get('tab') as Tab | null;
  const [tab, setTab] = useState<Tab>(initial && TABS.includes(initial) ? initial : 'profile');
  const change = (t: Tab) => {
    setTab(t);
    router.replace(`/settings?tab=${t}`, { scroll: false });
  };
  return (
    <>
      <PageHeader title="Account settings" description="Manage your profile, password, active sessions and appearance." />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={change}
        tabs={[
          { value: 'profile', label: 'Profile' },
          { value: 'security', label: 'Password' },
          { value: 'sessions', label: 'Sessions' },
          { value: 'appearance', label: 'Appearance' },
          { value: 'workspace', label: 'Workspace' },
        ]}
      />
      <div className="max-w-3xl">
        {tab === 'profile' && <ProfileSection />}
        {tab === 'security' && <PasswordSection />}
        {tab === 'sessions' && <SessionsSection />}
        {tab === 'appearance' && <AppearanceSection />}
        {tab === 'workspace' && <WorkspaceSection />}
      </div>
    </>
  );
}

/* ---------------- Profile ---------------- */

const profileSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required').max(120, 'At most 120 characters'),
  phone: z.string().trim().max(40, 'At most 40 characters'),
});

function ProfileSection() {
  const { user } = useAuth();
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: { displayName: user?.display_name ?? '', phone: user?.phone ?? '' },
  });
  useEffect(() => {
    if (user) reset({ displayName: user.display_name ?? '', phone: user.phone ?? '' });
  }, [user, reset]);

  const save = useApiMutation<z.infer<typeof profileSchema>>({
    mutationFn: (values) => api('/auth/profile', { method: 'PATCH', body: values }),
    invalidate: [qk.me],
    success: 'Profile saved',
    errorTitle: 'Could not save profile',
  });

  return (
    <Card>
      <CardHeader title="Profile" description="How you appear to your team." />
      <form onSubmit={handleSubmit((v) => save.mutateAsync(v).catch(() => undefined))} noValidate>
        <CardBody className="space-y-4">
          <Field label="Email" hint="Your sign-in email cannot be changed here.">
            {(p) => <Input {...p} value={user?.email ?? ''} disabled readOnly />}
          </Field>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Email status:</span>
            {user?.email_verified_at ? (
              <Badge tone="success" dot>
                Verified {relativeTime(user.email_verified_at)}
              </Badge>
            ) : (
              <>
                <Badge tone="warning" dot>
                  Not verified
                </Badge>
                <Link href="/verify-email" className="text-[13px] font-medium text-primary hover:underline">
                  Verify now
                </Link>
              </>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Display name" error={formState.errors.displayName?.message} required>
              {(p) => <Input {...p} autoComplete="name" {...register('displayName')} />}
            </Field>
            <Field label="Phone" error={formState.errors.phone?.message}>
              {(p) => <Input {...p} type="tel" autoComplete="tel" {...register('phone')} />}
            </Field>
          </div>
        </CardBody>
        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button type="submit" loading={save.isPending} disabled={!formState.isDirty}>
            Save changes
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ---------------- Password ---------------- */

const passwordSchema = z
  .object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: strongPassword, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'Choose a different password' });

function PasswordSection() {
  const { signOut } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof passwordSchema>>({ resolver: zodResolver(passwordSchema) });

  const onSubmit = handleSubmit(async ({ currentPassword, newPassword }) => {
    setError(null);
    try {
      await api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
      // The backend revokes every refresh token, so the current session cannot be renewed.
      toast.success('Password changed', 'For your security all sessions were signed out. Sign in with your new password.');
      await signOut();
      router.replace('/login');
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <Card>
      <CardHeader title="Change password" description="Changing your password signs you out of every device, including this one." />
      <form onSubmit={onSubmit} noValidate>
        <CardBody className="space-y-4">
          <FormError message={error} />
          <Field label="Current password" error={formState.errors.currentPassword?.message} required>
            {(p) => <Input {...p} type="password" autoComplete="current-password" {...register('currentPassword')} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="New password" error={formState.errors.newPassword?.message} hint="12+ characters with upper-case, lower-case and a digit." required>
              {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('newPassword')} />}
            </Field>
            <Field label="Confirm new password" error={formState.errors.confirm?.message} required>
              {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('confirm')} />}
            </Field>
          </div>
        </CardBody>
        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button type="submit" loading={formState.isSubmitting}>
            Update password
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ---------------- Sessions ---------------- */

function sessionState(s: Session): 'active' | 'revoked' | 'expired' {
  if (s.revoked_at) return 'revoked';
  if (new Date(s.expires_at).getTime() <= Date.now()) return 'expired';
  return 'active';
}

function SessionsSection() {
  const { signOut } = useAuth();
  const router = useRouter();
  const sessions = useQuery({ queryKey: qk.sessions, queryFn: () => api<Session[]>('/auth/sessions') });
  const [target, setTarget] = useState<Session | null>(null);
  const [everywhere, setEverywhere] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const revoke = useApiMutation<string>({
    mutationFn: (id) => api(`/auth/sessions/${id}`, { method: 'DELETE' }),
    invalidate: [qk.sessions],
    success: 'Session revoked',
    errorTitle: 'Could not revoke session',
  });

  const rows = sessions.data ?? [];
  const active = rows.filter((s) => sessionState(s) === 'active');
  const visible = showAll ? rows : active;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Active sessions"
          description="Each row is a refresh token issued to a device or browser. Revoking one prevents it from renewing its access."
          actions={
            <Button variant="outline-danger" size="sm" onClick={() => setEverywhere(true)}>
              <LogOut className="size-3.5" /> Sign out everywhere
            </Button>
          }
        />
        {sessions.isLoading ? (
          <LoadingBlock rows={3} />
        ) : sessions.isError ? (
          <ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />
        ) : visible.length === 0 ? (
          <EmptyState title={showAll ? 'No sessions' : 'No active sessions'} />
        ) : (
          <Table>
            <THead>
              <TH>Session</TH>
              <TH>Started</TH>
              <TH>Expires</TH>
              <TH>Status</TH>
              <TH className="text-right">Actions</TH>
            </THead>
            <tbody>
              {visible.map((s) => {
                const state = sessionState(s);
                return (
                  <TR key={s.id}>
                    <TD className="font-mono text-xs text-muted">
                      {shortId(s.family_id)}
                      <span className="text-subtle"> · {shortId(s.id)}</span>
                    </TD>
                    <TD className="whitespace-nowrap" title={formatDateTime(s.created_at)}>
                      {relativeTime(s.created_at)}
                    </TD>
                    <TD className="whitespace-nowrap text-muted">{formatDateTime(s.expires_at)}</TD>
                    <TD>
                      <StatusBadge status={state} />
                    </TD>
                    <TD className="text-right">
                      {state === 'active' && (
                        <Button variant="ghost" size="sm" className="text-danger" onClick={() => setTarget(s)}>
                          Revoke
                        </Button>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        )}
        {rows.length > active.length && (
          <div className="border-t border-border px-5 py-3">
            <Button variant="link" size="sm" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show active only' : `Show revoked and expired (${rows.length - active.length})`}
            </Button>
          </div>
        )}
      </Card>
      <Notice>Refresh tokens rotate every time your access is renewed, so a single browser can create several entries over time. Older rotated tokens appear as revoked.</Notice>

      <ConfirmDialog
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title="Revoke this session?"
        confirmLabel="Revoke"
        description="The device using this session will be signed out when its current access token expires (within 15 minutes). If it is this browser, you will need to sign in again."
        onConfirm={() => (target ? revoke.mutateAsync(target.id) : undefined)}
      />
      <ConfirmDialog
        open={everywhere}
        onClose={() => setEverywhere(false)}
        title="Sign out everywhere?"
        confirmLabel="Sign out everywhere"
        description="All sessions on every device, including this one, will be revoked."
        onConfirm={async () => {
          await signOut({ everywhere: true });
          router.replace('/login');
        }}
      />
    </div>
  );
}

/* ---------------- Appearance ---------------- */

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const options: { value: ThemePreference; label: string; description: string; icon: typeof Sun }[] = [
    { value: 'light', label: 'Light', description: 'Bright surfaces', icon: Sun },
    { value: 'dark', label: 'Dark', description: 'Easy on the eyes at night', icon: Moon },
    { value: 'system', label: 'System', description: 'Follow your device setting', icon: Monitor },
  ];
  return (
    <Card>
      <CardHeader title="Appearance" description="Saved in this browser." />
      <CardBody>
        <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={theme === o.value}
              onClick={() => setTheme(o.value)}
              className={cn(
                'flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition-colors',
                theme === o.value ? 'border-primary bg-primary-soft/40 ring-1 ring-primary' : 'border-border hover:bg-surface-2',
              )}
            >
              <o.icon className="size-5 text-muted" />
              <span className="text-sm font-medium text-fg">{o.label}</span>
              <span className="text-xs text-muted">{o.description}</span>
            </button>
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

/* ---------------- Workspace ---------------- */

const switchSchema = z.object({ tenantId: z.string().trim().uuid('Enter a valid workspace ID') });

function WorkspaceSection() {
  const { user, role, signIn } = useAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof switchSchema>>({ resolver: zodResolver(switchSchema) });

  const onSubmit = handleSubmit(async ({ tenantId }) => {
    setError(null);
    if (tenantId === user?.tenantId) {
      setError('You are already in this workspace.');
      return;
    }
    try {
      const previousRefresh = tokens.refresh();
      const pair = await api<TokenPair>('/auth/switch-tenant', { method: 'POST', body: { tenantId } });
      signIn(pair);
      // The switch issues a new session; revoke the previous workspace's session so its refresh token stops working.
      if (previousRefresh) void api('/auth/logout', { method: 'POST', body: { refreshToken: previousRefresh }, auth: false }).catch(() => undefined);
      await queryClient.invalidateQueries();
      toast.success('Switched workspace');
      router.replace('/');
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Current workspace" />
        <CardBody className="space-y-3 text-sm">
          <div>
            <p className="text-xs text-muted">Workspace ID</p>
            <p className="mt-0.5 font-mono text-xs break-all text-fg">{user?.tenantId ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Your role</p>
            <p className="mt-0.5 text-fg capitalize">{role?.replace(/_/g, ' ') ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Permissions</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {(user?.permissions ?? []).map((p) => (
                <Badge key={p}>{p}</Badge>
              ))}
            </div>
          </div>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Switch workspace" description="If you belong to more than one business, enter the ID of the workspace you want to open." />
        <form onSubmit={onSubmit} noValidate>
          <CardBody className="space-y-4">
            <Notice>The API does not list the workspaces you belong to, so you need the workspace ID (shared by its administrator, or shown on this page when signed in there).</Notice>
            <FormError message={error} />
            <Field label="Workspace ID" error={formState.errors.tenantId?.message}>
              {(p) => <Input {...p} placeholder="00000000-0000-0000-0000-000000000000" className="font-mono" {...register('tenantId')} />}
            </Field>
          </CardBody>
          <div className="flex justify-end border-t border-border px-5 py-3">
            <Button type="submit" variant="secondary" loading={formState.isSubmitting}>
              Switch workspace
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
